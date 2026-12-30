"""Windows 正式包的完整性核对：由 exe 自己做，不靠包里的 node。

打包时把包里会被执行的每个文件（exe、dll、node、内核、服务脚本……）的大小和 SHA-256 写进
package-files.json 并签名；启动时用编进 exe 的公钥验签，再核对。多出来的可执行文件也算改动。

  python app/package_integrity.py write PACKAGE_DIR --commit SHA   （build-win.ps1 用）
  python app/package_integrity.py check PACKAGE_DIR [--commit SHA] （打包后、验收用，全部哈希一遍）
"""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import time

PUBLIC_KEY = "MCowBQYDK2VwAyEAcejSsqLWnO2o0lFTrm+Lh22s8Qi5XSfTGX4GnQTgnOs="
KIND = "pinkie-package-files"
MANIFEST, SIGNATURE = "_internal/package-files.json", "_internal/package-files.sig"
LOADABLE = {".exe", ".dll", ".pyd", ".node", ".js", ".mjs", ".cjs", ".json", ".py", ".pyc", ".pyw", ".ps1", ".psm1",
            ".psd1", ".bat", ".cmd", ".vbs", ".wasm", ".zip", ".html"}
# 签名清单自己；其余是安装和卸载时另外写的。
IGNORED = {MANIFEST, SIGNATURE, "_internal/guard-manifest.json", "_internal/guard-manifest.sig"}
KERNEL = "_internal/runtime/node_modules/openclaw/"
# 人设不是代码，但换掉它正是要防的事，和代码一样核对。
CONTENT = ("_internal/personas/", "_internal/prompts/", "_internal/bundled-skills/")
FIRST = ("_internal/runtime/bin/", "_internal/installer/", "_internal/personas/", "_internal/prompts/", "_internal/services/",
         "_internal/proxy/", "_internal/patch/", "_internal/scripts/", KERNEL + "openclaw.mjs", KERNEL + "package.json")
SECOND = (KERNEL + "dist/",)


# ---------------------------------------------------------------- Ed25519（RFC 8032，只验签）
_P = 2 ** 255 - 19
_L = 2 ** 252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_I = pow(2, (_P - 1) // 4, _P)


def _add(p, q):
    a, b = (p[1] - p[0]) * (q[1] - q[0]) % _P, (p[1] + p[0]) * (q[1] + q[0]) % _P
    c, d = 2 * p[3] * q[3] * _D % _P, 2 * p[2] * q[2] % _P
    e, f, g, h = b - a, d - c, d + c, b + a
    return e * f % _P, g * h % _P, f * g % _P, e * h % _P


def _mul(s, p):
    q = (0, 1, 1, 0)
    while s:
        if s & 1:
            q = _add(q, p)
        p, s = _add(p, p), s >> 1
    return q


def _point(data):
    y = int.from_bytes(data, "little")
    sign, y = y >> 255, y & ((1 << 255) - 1)
    if y >= _P:
        raise ValueError("point")
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P) % _P
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P:
        x = x * _I % _P
    if (x * x - x2) % _P or (not x and sign):
        raise ValueError("point")
    x = _P - x if x & 1 != sign else x
    return x, y, 1, x * y % _P


_B = _point((4 * pow(5, _P - 2, _P) % _P).to_bytes(32, "little"))


def verify_signature(message, signature, key=PUBLIC_KEY):
    try:
        raw, public = base64.b64decode(signature, validate=True), base64.b64decode(key)[-32:]
        if len(raw) != 64:
            return False
        r, a, s = _point(raw[:32]), _point(public), int.from_bytes(raw[32:], "little")
        if s >= _L:
            return False
        h = int.from_bytes(hashlib.sha512(raw[:32] + public + message).digest(), "little") % _L
        left, right = _mul(s, _B), _add(r, _mul(h, a))
        return not ((left[0] * right[2] - right[0] * left[2]) % _P or (left[1] * right[2] - right[1] * left[2]) % _P)
    except (ValueError, TypeError):
        return False


# ---------------------------------------------------------------- 文件
def _long(path):
    path = os.path.abspath(path)
    return "\\\\?\\" + path if os.name == "nt" and not path.startswith("\\\\") else path


def _loadable(rel):
    """rel 是小写、斜杠分隔。exe 旁边只管 exe 会自动加载的 dll；用户自己放的别的文件不算。"""
    name = rel.rsplit("/", 1)[-1]
    if rel in IGNORED or "/__pycache__/" in rel or name.startswith(".git"):  # __pycache__ 由 redirect_bytecode 停用，不会被加载
        return False
    if "/" not in rel:
        return name.endswith((".dll", ".local", ".manifest", ".config", ".pth", "._pth"))
    return os.path.splitext(name)[1] in LOADABLE or name.startswith(".env") or rel.startswith(CONTENT)


def scan(package):
    """{小写相对路径: (真实相对路径, 大小)}；目录联接指到包外，记成大小 -1，一定对不上。"""
    found, stack = {}, [(_long(package), "")]
    while stack:
        folder, prefix = stack.pop()
        with os.scandir(folder) as entries:
            for entry in entries:
                rel = prefix + entry.name
                if entry.is_symlink() or getattr(entry, "is_junction", lambda: False)():
                    found[(rel + "/index.js").lower()] = (rel, -1)
                elif entry.is_dir(follow_symlinks=False):
                    stack.append((entry.path, rel + "/"))
                else:
                    found[rel.lower()] = (rel, entry.stat(follow_symlinks=False).st_size)
    return found


def _sha(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while chunk := handle.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def write_manifest(package, commit):
    files = {}
    for key, (rel, size) in sorted(scan(package).items()):
        if _loadable(key) or ("/" not in key and key.endswith(".exe")):
            if size < 0:
                raise SystemExit(f"包里有目录联接：{rel}")
            files[rel] = [size, _sha(os.path.join(_long(package), *rel.split("/")))]
    target = Path(package, *MANIFEST.split("/"))
    target.write_text(json.dumps({"kind": KIND, "commit": commit, "files": files}, ensure_ascii=False,
                                 separators=(",", ":")), encoding="utf-8", newline="\n")
    return target


class PackageChanged(Exception):
    """文件和官方版本不一样：重装才能用。"""


class PackageUnreadable(Exception):
    """没能读完（被占用、磁盘出错）：不能当成改过，重开再试。"""


class PackageCheck:
    def __init__(self, package, commit=None, key=PUBLIC_KEY, retry_wait=0.5):
        self.package, self.commit, self.key, self.retry_wait = Path(package), commit, key, retry_wait
        self.files = {}

    def _retry(self, action, what):
        for attempt in range(4):
            try:
                return action()
            except FileNotFoundError as error:
                raise PackageChanged(f"缺少 {what}") from error
            except OSError as error:
                if attempt == 3:
                    raise PackageUnreadable(f"{what}: {type(error).__name__}") from error
                time.sleep(self.retry_wait * 2 ** attempt)

    def load(self):
        body = self._retry(self.package.joinpath(*MANIFEST.split("/")).read_bytes, MANIFEST)
        sig = self._retry(self.package.joinpath(*SIGNATURE.split("/")).read_bytes, SIGNATURE)
        if not verify_signature(body, sig.strip(), self.key):
            raise PackageChanged("清单的签名不对")
        manifest = json.loads(body)
        if manifest.get("kind") != KIND or (self.commit and manifest.get("commit") != self.commit):
            raise PackageChanged("清单不是这一版的")
        self.files = {rel.lower(): (rel, size, sha) for rel, (size, sha) in manifest["files"].items()}

    def quick(self):
        """启动前：验签、文件一个不多一个不少、大小都对，再核对马上要执行的那些。"""
        self.load()
        found = self._retry(lambda: scan(self.package), "安装目录")
        for key, (rel, size, _) in self.files.items():
            if key not in found:
                raise PackageChanged(f"缺少 {rel}")
            if found[key][1] != size:
                raise PackageChanged(rel)
        extra = [rel for key, (rel, _) in found.items() if key not in self.files and _loadable(key)]
        if extra:
            raise PackageChanged(f"多出 {extra[0]}")
        self.hash(self._group(0))

    def _group(self, wanted):
        def group(key):
            if key.startswith(KERNEL + "dist/control-ui/"):
                return 2
            if key.startswith(FIRST) or key.count("/") < 2 or key.endswith((".pyd", ".dll")) and not key.startswith(KERNEL):
                return 0
            return 1 if key.startswith(SECOND) else 2
        return [key for key in self.files if group(key) == wanted]

    def hash(self, keys, workers=8, stop=None):
        base = _long(self.package)

        def one(key):
            if stop is not None and stop.is_set():
                return
            rel, _, sha = self.files[key]
            if self._retry(lambda: _sha(os.path.join(base, *rel.split("/"))), rel) != sha:
                raise PackageChanged(rel)
        if workers == 1:
            for key in keys:
                one(key)
            return
        with ThreadPoolExecutor(workers) as pool:
            try:
                for _ in pool.map(one, keys):
                    pass
            except BaseException:
                pool.shutdown(wait=False, cancel_futures=True)
                raise

    def kernel(self, stop=None):
        self.hash(self._group(1), stop=stop)

    def rest(self, stop=None):
        with _background_priority():
            self.hash(self._group(2), workers=1, stop=stop)


class _background_priority:
    """后台线程：系统把它的磁盘和 CPU 都排到最后，不拖慢正在用的人。"""
    def _set(self, mode):
        if os.name == "nt":
            import ctypes
            kernel32 = ctypes.WinDLL("kernel32")
            kernel32.GetCurrentThread.restype = ctypes.c_void_p
            kernel32.SetThreadPriority(ctypes.c_void_p(kernel32.GetCurrentThread()), mode)

    def __enter__(self):
        self._set(0x10000)

    def __exit__(self, *_):
        self._set(0x20000)


# ---------------------------------------------------------------- 正式版启动
UNTRUSTED_ENV = ("NODE_", "OPENCLAW_", "CLE_", "UR_PROMPTS_DIR", "PINKIE_OPENCLAW_ENTRY", "PINKIE_NODE_BIN",
                 "PINKIE_MANAGED_SKILLS_DIR", "PINKIE_MIHOMO_PATH")
KEPT_ENV = {"NODE_EXTRA_CA_CERTS", "OPENCLAW_PROXY_URL"}


def clean_environment(environment=os.environ, runtime=None):
    """正式版不接受从外面指到别处的内核、资料目录，也不接受塞进 node 的代码。
    runtime：浏览器子进程靠父进程传内核位置，换成自己包里的。"""
    for name in list(environment):
        if name.upper().startswith(UNTRUSTED_ENV) and name.upper() not in KEPT_ENV:
            del environment[name]
    if runtime:
        environment["PINKIE_NODE_BIN"] = str(Path(runtime, "bin/node.exe"))
        environment["PINKIE_OPENCLAW_ENTRY"] = str(Path(runtime, "node_modules/openclaw/openclaw.mjs"))


def redirect_bytecode():
    """服务脚本旁边的 __pycache__ 可以被换成别的代码：正式版既不读也不写。"""
    sys.dont_write_bytecode = True
    sys.pycache_prefix = os.path.join(os.path.dirname(sys.executable), "_internal", "no-bytecode")


class StartupCheck:
    """run_desktop 用：before() 过了才准备和起网关；on_fail 在之后任何一步对不上时调用一次。"""
    kernel_wait = 20

    def __init__(self, check, on_fail, log=lambda _message: None, rest_delay=90, repeat=3600):
        self.check, self.on_fail, self.log = check, on_fail, log
        self.rest_delay, self.repeat = rest_delay, repeat
        self.kernel_done, self.failed = threading.Event(), None
        self._quick = self._kernel = None

    def begin(self):
        """进程一开就核对，和开窗口同时做；before()、start() 照旧等结果，过不了一样不开。"""
        worker = ThreadPoolExecutor(1, thread_name_prefix="pinkie-package-early")
        self._quick = worker.submit(self._timed, "quick", self.check.quick)
        self._kernel = worker.submit(self._early_kernel)
        worker.shutdown(wait=False)
        return self

    def _early_kernel(self):
        self._quick.result()  # quick 没过就不再往下哈希，也不记“通过”
        self._timed("kernel", self.check.kernel)

    def _timed(self, name, step):
        started = time.monotonic()
        step()
        self.log(f"package {name} check ok in {time.monotonic() - started:.1f}s")

    def before(self):
        self._quick.result() if self._quick else self._timed("quick", self.check.quick)

    def start(self, stop):
        threading.Thread(target=self._run, args=(stop,), name="pinkie-package-check", daemon=True).start()

    def wait_kernel(self):
        """慢电脑最多多等 20 秒，等不到就先起，核对照样继续，对不上再退出。"""
        self.kernel_done.wait(self.kernel_wait)
        return self.failed is None

    def _run(self, stop):
        try:
            self._kernel.result() if self._kernel else self._timed("kernel", lambda: self.check.kernel(stop))
            self.kernel_done.set()
            delay = self.rest_delay
            while not stop.wait(delay):
                started = time.monotonic()
                self.check.rest(stop)
                self.log(f"package full check ok in {time.monotonic() - started:.1f}s")
                delay = self.repeat
                if stop.wait(delay):
                    return
                self.check.quick()
                self.check.kernel(stop)
                delay = 0
        except PackageUnreadable as error:  # 已经在用了，读不到不赶人；下次启动会再核对
            self.log(f"package check unreadable: {error}")
            self.kernel_done.set()
        except Exception as error:
            self.failed = error
            self.kernel_done.set()
            self.log(f"package check failed: {error}")
            self.on_fail(error)


def release_check():
    """只有编进了正式版标记的目录版 exe 才核对；单文件版每次从 exe 里现解压，没有可改的文件。"""
    try:
        import pinkie_release_build as release
    except ImportError:
        return None
    if os.name != "nt" or not getattr(release, "ONEDIR", False):
        return None
    return PackageCheck(Path(sys.executable).parent, commit=release.COMMIT)


def startup_check(on_fail, log):
    check = release_check()
    return StartupCheck(check, on_fail, log).begin() if check else None


def require_package():
    check = release_check()
    if check:
        try:
            check.quick()
        except Exception as error:
            from release_guard import blocked_payload
            from windows_update_guard import format_guard_alert, show_guard_dialog
            title, body, is_critical, _ = format_guard_alert(blocked_payload(error))
            show_guard_dialog(title, body, is_critical)
            sys.exit(3)


def main(arguments):
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("write", "check"))
    parser.add_argument("package")
    parser.add_argument("--commit", default="")
    options = parser.parse_args(arguments)
    if options.action == "write":
        print(write_manifest(options.package, options.commit))
        return
    check, started = PackageCheck(options.package, commit=options.commit or None), time.monotonic()
    check.quick()
    check.hash(list(check.files))
    print(f"{len(check.files)} files ok in {time.monotonic() - started:.1f}s")


if __name__ == "__main__":
    main(sys.argv[1:])
