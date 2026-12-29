"""Mac 正式版整包更新：真签名清单 + 本机 HTTP + 真的替换脚本。macOS 上用真 ditto / codesign。

全程只在临时目录里：网关检查整段切掉，open / osascript / launchctl 只做记录。
"""
import contextlib
import functools
import hashlib
import http.server
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock
import zipfile

ROOT = Path(__file__).resolve().parents[1]
GUARD = ROOT / "installer/guard/guard.mjs"
NODE = shutil.which("node")
MAC = sys.platform == "darwin"
APP = "超級碧琪.app"
COMMIT = "c" * 40
KEYGEN = """
import crypto from 'node:crypto';
const {privateKey, publicKey} = crypto.generateKeyPairSync('ed25519');
process.stdout.write(JSON.stringify({pem: privateKey.export({type: 'pkcs8', format: 'pem'}), pub: publicKey.export({type: 'spki', format: 'der'}).toString('base64')}));
"""


class Files(http.server.SimpleHTTPRequestHandler):
    """静态文件，支持从中间续传；记下每次请求的 Range。"""
    ranges = []
    honour_range = True

    def do_GET(self):
        wanted = self.headers.get("Range")
        if self.path.endswith(".zip"):
            type(self).ranges.append(wanted)
        file = Path(self.translate_path(self.path))
        if not wanted or not self.honour_range or not file.is_file():
            return super().do_GET()
        data = file.read_bytes()[int(wanted.removeprefix("bytes=").rstrip("-")):]
        self.send_response(206)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


@unittest.skipIf(sys.platform == "win32", "macOS updater (fcntl, POSIX shell)")
@unittest.skipUnless(NODE, "node is required")
class PackageUpdateTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="pinkie-package-update-")
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.home, self.state = self.base / "home", self.base / "state"
        self.installed = self.make_app(self.base / "Applications", "2.0.0", "a" * 40)
        self.bundle = self.installed / "Contents/Resources/SuperPinkie"
        keys = json.loads(subprocess.run([NODE, "--input-type=module", "-e", KEYGEN], capture_output=True, text=True, check=True).stdout)
        self.pem = self.base / "key.pem"
        self.pem.write_text(keys["pem"], encoding="utf-8")
        # 包里的验签入口：同一个 guard.mjs，只把公钥换成测试钥匙。
        shim = f"process.argv.push('--public-key', {json.dumps(keys['pub'])}); process.argv[1] = {json.dumps(str(GUARD))}; await import({json.dumps(GUARD.as_uri())});\n"
        (self.bundle / "installer/guard").mkdir(parents=True)
        (self.bundle / "installer/guard/guard.mjs").write_text(shim, encoding="utf-8")
        (self.bundle / "runtime/bin").mkdir(parents=True)
        (self.bundle / "runtime/bin/node").symlink_to(NODE)
        (self.bundle / "installer/macos").mkdir()
        self.worker = self.bundle / "installer/macos/stage-git-update.py"
        self.worker.write_text((ROOT / "installer/macos/stage-git-update.py").read_text(encoding="utf-8"), encoding="utf-8")
        (self.bundle / "app").mkdir()
        shutil.copy(ROOT / "app/release_notes.py", self.bundle / "app")

        self.site = self.base / "site"
        Files.ranges, Files.honour_range = [], True
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Files, directory=str(self.site)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.releases = f"http://127.0.0.1:{server.server_port}"
        self.publish("2.1.0")
        # 脚本里另起的进程也要用测试地址；正式代码里地址写死，没有环境变量入口。
        text = self.worker.read_text(encoding="utf-8")
        real = "RELEASES = 'https://github.com/Cle0726/super-pinkie/releases'"
        self.assertEqual(text.count(real), 1)
        self.worker.write_text(text.replace(real, f"RELEASES = {self.releases!r}"), encoding="utf-8")
        env = mock.patch.dict(os.environ, {"PINKIE_STATE_ROOT": str(self.state), "PINKIE_CONFIG_ROOT": str(self.base / "config"), "HOME": str(self.home)})
        env.start()
        self.addCleanup(env.stop)
        self.stage = self.load()

    def load(self):
        spec = importlib.util.spec_from_file_location("stage_package", self.worker)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        if not MAC:
            module.unpack_package = lambda archive, folder: zipfile.ZipFile(archive).extractall(folder)
            module.sealed = lambda app: not (Path(app) / "broken").exists()
        return module

    def make_app(self, folder, version, commit, guard=True, identity="com.cle0726.super-pinkie"):
        app = Path(folder) / APP
        root = app / "Contents/Resources/SuperPinkie"
        root.mkdir(parents=True)
        (app / "Contents/MacOS").mkdir()
        binary = app / "Contents/MacOS/Pinkie"
        shutil.copy("/usr/bin/true", binary)
        with (app / "Contents/Info.plist").open("wb") as out:
            plistlib.dump({"CFBundleIdentifier": identity, "CFBundleExecutable": "Pinkie", "CFBundlePackageType": "APPL"}, out)
        (root / "build-info.json").write_text(json.dumps({"guard": guard, "version": version, "commit": commit}, indent=1), encoding="utf-8")
        (root / "VERSION").write_text(version + "\n", encoding="utf-8")
        return app

    def publish(self, version, *, package=True, commit=COMMIT, **app):
        shutil.rmtree(self.site, ignore_errors=True)
        source = self.base / f"build-{version}-{len(list(self.base.glob('build-*')))}"
        built = self.make_app(source, version, commit, **app)
        name = f"super-pinkie-macos-{version}.zip"
        folder = self.site / f"download/v{version}"
        folder.mkdir(parents=True)
        archive = folder / name
        if MAC:
            subprocess.run(["codesign", "--force", "--deep", "--sign", "-", str(built)], check=True, capture_output=True)
            subprocess.run(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", str(built), str(archive)], check=True)
        else:
            shutil.make_archive(str(archive.with_suffix("")), "zip", source, APP)
        assets = {f"super-pinkie-windows-{version}.exe": {"sha256": "1" * 64, "size": 1}}
        if package:
            assets[name] = {"sha256": hashlib.sha256(archive.read_bytes()).hexdigest(), "size": archive.stat().st_size}
        latest = self.site / "latest/download/latest.json"
        latest.parent.mkdir(parents=True)
        latest.write_text(json.dumps({"version": version, "commit": commit, "assets": assets,
                                      "notes": f"## {version}\n\n换整包更新。\n\n- 第一项\n- 第二项\n"}, ensure_ascii=False), encoding="utf-8")
        subprocess.run([NODE, str(GUARD), "sign-latest", str(latest), str(self.pem)], check=True, capture_output=True)
        self.archive, self.latest = archive, latest

    def prepare(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            result = self.stage.prepare()
        self.events = [json.loads(line)["event"] for line in out.getvalue().splitlines()]
        return result

    def version_at(self, app):
        return json.loads((app / "Contents/Resources/SuperPinkie/build-info.json").read_text(encoding="utf-8"))["version"]

    def install(self, *arguments):
        """跑完整的 detached-update.sh，只切掉网关检查，外部命令换成记录。"""
        source = (ROOT / "installer/macos/detached-update.sh").read_text(encoding="utf-8")
        start = source.index("# The gateway is intentionally detached")
        end = source.index("# The plain menu entry on a release build")
        script = source[:start] + source[end:]
        for command in ("/usr/bin/open", "/usr/bin/osascript", "/bin/launchctl"):
            self.assertIn(command, script)
            script = script.replace(command, "record")
        if not MAC:
            script = script.replace("/usr/bin/codesign --verify --deep --strict", "seal")
        prefix = 'record() { printf "%s\\n" "$*" >> "$HOME/calls.log"; }\nseal() { [[ ! -e "$1/broken" ]]; }\n'
        shell = "/bin/zsh" if MAC else "/bin/bash"  # App 用 zsh 起它
        self.home.mkdir(exist_ok=True)
        helper = self.base / "helper.sh"
        helper.write_text(prefix + script, encoding="utf-8")
        python = self.base / "python"
        if MAC:
            python = Path(sys.executable)
        else:  # Linux 上没有 ditto / codesign，进程里同样换掉
            python.write_text(f"""#!{sys.executable}
import sys, zipfile, runpy, pathlib, subprocess
real = subprocess.run
def run(command, **options):
    if command[0] == '/usr/bin/ditto':
        zipfile.ZipFile(command[3]).extractall(command[4]); return real(['true'])
    if command[0] == '/usr/bin/codesign':
        return real(['test', '!', '-e', command[-1] + '/broken'])
    return real(command, **options)
if sys.argv[1] == '-c':
    code, sys.argv = sys.argv[2], ['-c']; exec(code)
else:
    subprocess.run = run; sys.argv = sys.argv[1:]; runpy.run_path(sys.argv[0], run_name='__main__')
""", encoding="utf-8")
            python.chmod(0o755)
        environment = {**os.environ, "PINKIE_PYTHON_BIN": str(python), "PINKIE_UPDATE_PROGRESS_FILE": str(self.base / "progress.json")}
        result = subprocess.run([shell, str(helper), "0", str(self.installed), *map(str, arguments)], env=environment,
                                capture_output=True, text=True, timeout=60)
        log = self.state / "logs/updater.log"
        self.log = log.read_text(encoding="utf-8") if log.exists() else ""
        self.progress = json.loads((self.base / "progress.json").read_text(encoding="utf-8"))
        calls = self.home / "calls.log"
        self.calls = calls.read_text(encoding="utf-8") if calls.exists() else ""
        self.assertEqual([p.name for p in self.installed.parent.iterdir() if p.name.startswith(".pinkie")], [])
        return result

    # ---------- 检查 ----------

    def test_offers_a_newer_signed_release_without_touching_git(self):
        with mock.patch.object(self.stage, "git", side_effect=AssertionError("release builds must not use Git")):
            info = self.stage.check()
        self.assertTrue(info["available"])
        self.assertEqual((info["version"], info["currentVersion"]), ("2.1.0", "2.0.0"))
        self.assertIn("第一项", info["notes"])

    def test_still_says_what_changed_without_the_notes_parser(self):
        self.stage.release_notes = None
        self.assertEqual(self.stage.check()["notes"], "第一项\n第二项")

    def test_no_offer_for_same_version_or_a_windows_only_release(self):
        for version, package in (("2.0.0", True), ("2.1.0", False)):
            self.publish(version, package=package)
            self.assertFalse(self.stage.check()["available"])
            self.assertFalse(self.prepare()["ready"])
            self.assertFalse(self.stage.MANIFEST.exists())

    def test_unreachable_release_page_is_a_readable_error(self):
        shutil.rmtree(self.site)
        with self.assertRaisesRegex(RuntimeError, "检查网络"):
            self.stage.check()
        self.stage.ROUTE = "mirror"
        self.stage.MIRRORS = [self.releases + "/none/"]
        with self.assertRaisesRegex(RuntimeError, "国内线路"):
            self.stage.check()

    # ---------- 下载 ----------

    def test_progress_has_a_real_total(self):
        self.assertTrue(self.prepare()["ready"])
        size = self.archive.stat().st_size
        downloads = [event for event in self.events if event["stage"] == "download"]
        self.assertEqual((downloads[-1]["downloaded"], downloads[-1]["total"]), (size, size))
        self.assertEqual([event["stage"] for event in self.events][-2:], ["verify", "metadata"])
        self.assertEqual(list(self.stage.UPDATES.glob("*.part")), [])

    def test_resumes_an_interrupted_download_and_survives_a_server_without_ranges(self):
        sha256 = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        for honoured in (True, False):
            with self.subTest(honoured=honoured):
                Files.honour_range, Files.ranges = honoured, []
                self.stage.UPDATES.mkdir(parents=True, exist_ok=True)
                (self.stage.UPDATES / f"package-{sha256[:16]}.part").write_bytes(self.archive.read_bytes()[:100])
                self.assertTrue(self.prepare()["ready"])
                self.assertEqual(Files.ranges, ["bytes=100-"])

    def test_refuses_changed_package_index_or_signature(self):
        good_zip, good_index = self.archive.read_bytes(), self.latest.read_text(encoding="utf-8")
        flipped = bytes([good_zip[0] ^ 1]) + good_zip[1:]

        def edited(change):
            index = json.loads(good_index)
            change(index)
            return json.dumps(index)
        name = self.archive.name
        cases = {
            "same size, other bytes": (flipped, good_index, "更新包不对"),
            "longer file": (good_zip + b"x", good_index, "更新包不对"),
            "short file": (good_zip[:-5], good_index, "没有完成"),
            "hash swapped to match": (flipped, edited(lambda i: i["assets"][name].update(sha256=hashlib.sha256(flipped).hexdigest())), "签名不对"),
            "version raised": (good_zip, edited(lambda i: (i.update(version="2.2.0"), i["assets"].update({"super-pinkie-macos-2.2.0.zip": i["assets"][name]}))), "签名不对"),
            "unsigned": (good_zip, edited(lambda i: i.pop("signature")), "签名不对"),
        }
        for label, (package, index, message) in cases.items():
            with self.subTest(label):
                self.archive.write_bytes(package)
                self.latest.write_text(index, encoding="utf-8")
                with self.assertRaisesRegex(RuntimeError, message):
                    self.prepare()
                self.assertFalse(self.stage.MANIFEST.exists())
                self.assertEqual(list(self.stage.UPDATES.glob("pinkie-package-*")), [])
                for part in self.stage.UPDATES.glob("*.part"):
                    part.unlink()

    def test_refuses_a_signed_package_with_the_wrong_app_inside(self):
        for label, options in {"dev build": {"guard": False}, "other app": {"identity": "com.example.other"}}.items():
            with self.subTest(label):
                self.publish("2.1.0", **options)
                with self.assertRaisesRegex(RuntimeError, "不完整"):
                    self.prepare()
                self.assertFalse(self.stage.MANIFEST.exists())

    def test_says_so_when_the_disk_is_full(self):
        with mock.patch.object(self.stage.shutil, "disk_usage", return_value=mock.Mock(free=1000)):
            with self.assertRaisesRegex(RuntimeError, "磁盘空间"):
                self.prepare()

    # ---------- 替换 ----------

    def test_swaps_the_whole_app_and_retires_only_old_checkout_jobs(self):
        self.assertTrue(self.prepare()["ready"])
        agents = self.home / "Library/LaunchAgents"
        agents.mkdir(parents=True)
        (agents / "com.super-pinkie.reapply.plist").write_text("<string>/x/installer/macos/apply-theme.sh</string>")
        (agents / "com.super-pinkie.tts.plist").write_text("<string>/x/services/tts/edge_tts_server.py</string>")
        (agents / "com.openclaw.urproxy.plist").write_text("keep")
        (self.installed / "old-file").write_text("old")
        result = self.install("--prepared", self.worker)
        self.assertEqual(result.returncode, 0, self.log + result.stderr)
        self.assertEqual(self.version_at(self.installed), "2.1.0")
        self.assertFalse((self.installed / "old-file").exists())
        self.assertEqual(self.progress["state"], "done")
        self.assertIn(str(self.installed), self.calls)
        self.assertEqual([p.name for p in agents.iterdir()], ["com.openclaw.urproxy.plist"])
        self.assertEqual(len(list(self.state.glob("backups/checkout-launchagents-*/*.plist"))), 2)
        self.assertEqual(list((self.state / "updates").glob("pinkie-package-*")), [])
        self.assertFalse((self.state / "updates/prepared-git.json").exists())

    def test_damaged_staged_app_keeps_the_old_one(self):
        self.assertTrue(self.prepare()["ready"])
        staged = Path(json.loads(self.stage.MANIFEST.read_text(encoding="utf-8"))["app"])
        (staged / "broken").write_text("x")
        result = self.install("--prepared", self.worker)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(self.version_at(self.installed), "2.0.0")
        self.assertEqual(self.progress["state"], "failed")
        self.assertIn(str(self.installed), self.calls)

    def test_failure_after_the_old_app_moved_away_puts_it_back(self):
        self.assertTrue(self.prepare()["ready"])
        # 新包挪到位之后的那次封装检查失败：旧版必须原样回来。
        real = ROOT / "installer/macos/detached-update.sh"
        text = real.read_text(encoding="utf-8")
        last = '! /usr/bin/codesign --verify --deep --strict "$APP_PATH"'
        self.assertEqual(text.count(last), 1)
        with mock.patch.object(Path, "read_text", autospec=True, side_effect=lambda path, *a, _read=Path.read_text, **k:
                               text.replace(last, "! false") if path == real else _read(path, *a, **k)):
            result = self.install("--prepared", self.worker)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(self.version_at(self.installed), "2.0.0")
        self.assertEqual(self.progress["state"], "failed")

    def test_plain_menu_entry_uses_the_package_too(self):
        result = self.install()
        self.assertEqual(result.returncode, 0, self.log + result.stderr)
        self.assertEqual(self.version_at(self.installed), "2.1.0")
        self.assertFalse((self.state / "repository").exists())

    def test_plain_menu_entry_on_the_latest_version_just_reopens(self):
        self.publish("2.0.0")
        result = self.install()
        self.assertEqual(result.returncode, 0, self.log + result.stderr)
        self.assertIn("已经是最新版", self.calls)
        self.assertEqual(self.version_at(self.installed), "2.0.0")

    def test_apply_refuses_a_path_outside_the_staging_folder(self):
        self.assertTrue(self.prepare()["ready"])
        manifest = json.loads(self.stage.MANIFEST.read_text(encoding="utf-8"))
        manifest["app"] = str(self.installed)
        self.stage.MANIFEST.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "不完整"):
            self.stage.apply()


if __name__ == "__main__":
    unittest.main()
