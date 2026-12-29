"""正式版 exe 里编进的标记和校验器指纹（build-win.ps1 生成 pinkie_release_build）；源码和开发包里没有。"""
import hashlib
import json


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
