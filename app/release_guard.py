"""正式版 exe 里编进的标记和校验器指纹（build-win.ps1 生成 pinkie_release_build）；源码和开发包里没有。"""
import hashlib
import json
import subprocess


class GuardBlocked(Exception):
    """正式版这次不给用；payload 交给 format_guard_alert。"""
    def __init__(self, **payload):
        super().__init__(str(payload.get("reason") or "blocked"))
        self.payload = {"blocked": True, **payload}


def blocked_payload(error):
    if isinstance(error, GuardBlocked):
        return error.payload
    # PackageUnreadable：没读完，不能说成被改过。
    return {"blocked": True, "incomplete": True} if type(error).__name__ == "PackageUnreadable" else {"blocked": True, "package": True}


def compiled_release():
    try:
        import pinkie_release_build
    except ImportError:
        return None
    return pinkie_release_build


def guarded_bundle(root):
    # 带签名清单的就是正式包；build-info.json 的开关可能被人改过，交给校验器去认。
    if compiled_release() or (root / "guard-manifest.sig").is_file():
        return True
    try:
        return json.loads((root / "build-info.json").read_text(encoding="utf-8-sig")).get("guard") is True
    except (OSError, ValueError, AttributeError):
        return False


def guard_changed(guard, release):
    """校验器自己被删或被换：没法再信它的结论。"""
    try:
        return hashlib.sha256(guard.read_bytes()).hexdigest() != release.GUARD_SHA256
    except OSError:
        return True


def run_guard(command, release, log, **options):
    """跑一次设定校验。正式版没跑成就再给 3 分钟，还不行就不给开；其它包只记日志。"""
    summary = None
    for timeout in (60, 180) if release else (60,):
        try:
            result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", errors="replace",
                                    timeout=timeout, **options)
            summary = json.loads((result.stdout or "").strip().splitlines()[-1])
            if summary.get("guard") is True:
                break
            log("⚠️ 设定校验没有结果")
        except Exception as error:
            log(f"⚠️ 设定校验没有完成：{type(error).__name__}")
    if release and not (summary and summary.get("guard") is True):
        raise GuardBlocked(incomplete=True, reason="guard did not finish")
    if release and summary.get("blocked"):
        raise GuardBlocked(nonOfficial=True, reason="guard blocked")
    return summary
