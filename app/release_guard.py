"""正式版 exe 里编进的标记和校验器指纹（build-win.ps1 生成 pinkie_release_build）；源码和开发包里没有。"""
import hashlib
import json
import uuid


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


def block_changed_guard(guard, release, state_root):
    """校验器自己被删或被换：没法再信它的结论，直接留下「不给用」的提示。"""
    try:
        if hashlib.sha256(guard.read_bytes()).hexdigest() == release.GUARD_SHA256:
            return False
    except OSError:
        pass
    alert = state_root / "guard" / "pending-alert.json"
    alert.parent.mkdir(parents=True, exist_ok=True)
    alert.write_text(json.dumps({"id": uuid.uuid4().hex, "source": "startup", "blocked": True, "nonOfficial": True}), encoding="utf-8")
    return True
