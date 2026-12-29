"""One user-requested download per tab. No shell execution, no overwrite."""
import os
from pathlib import Path
import re
import time
import uuid


RISK = {".exe", ".com", ".cmd", ".bat", ".scr", ".msi", ".js", ".vbs", ".ps1", ".lnk", ".url", ".dmg", ".pkg", ".sh", ".hta"}


def safe_name(raw):
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]', "_", Path(raw).name).strip(" .")
    if not name or len(name) > 200 or re.match(r'^(con|nul|aux|prn|com\d|lpt\d)(\.|$)', name, re.I):
        raise ValueError("文件名不能安全保存。")
    return name


def finish(stage, name):
    for n in range(1000):
        dest = stage.with_name(name if not n else f"{Path(name).stem} ({n}){Path(name).suffix}")
        try:
            if os.name == "nt":
                os.rename(stage, dest)  # Windows rename fails if the destination already exists.
            else:
                os.link(stage, dest)
                stage.unlink()
            return dest
        except FileExistsError:
            pass
    raise ValueError("重名文件太多，请更换目录。")


def wire(tab, core):
    def starting(_, args):
        if tab.desk and tab.desk.manual:
            return
        current = getattr(tab, "download", None)
        if not current or current["state"] != "waiting" or time.monotonic() > current["until"]:
            if tab.desk:
                args.Cancel = True
            return
        try:
            name = safe_name(str(args.ResultFilePath))
            folder = Path.home() / "Downloads"
            folder.mkdir(exist_ok=True)
            stage = folder / (".pinkie-" + uuid.uuid4().hex + ".partial")
            op = args.DownloadOperation
            args.ResultFilePath = str(stage)
            args.Handled = True
            current.update(state="downloading", name=name, op=op, size=0,
                           executable=Path(name).suffix.lower() in RISK)

            def changed(*_):
                if current.get("op") is None:
                    return
                state = str(op.State).split(".")[-1]
                current["size"] = int(op.BytesReceived)
                if state in ("Completed", "Interrupted"):
                    try:
                        if state == "Completed" and not current.get("cancel"):
                            dest = finish(stage, name)
                            current.update(state="complete", name=dest.name, size=dest.stat().st_size,
                                           executable=dest.suffix.lower() in RISK)
                        else:
                            current.update(state="cancelled" if current.get("cancel") else "failed")
                    except (ValueError, OSError):
                        current["state"] = "failed"
                    finally:
                        current.pop("op", None)
                        current.pop("poll", None)
                        try:
                            stage.unlink(missing_ok=True)
                        except OSError:
                            pass
            current["poll"] = changed
            op.StateChanged += changed
            op.BytesReceivedChanged += changed
        except Exception:
            args.Cancel = True
            current["state"] = "failed"
    def security_check(_, args):
        if tab.desk and tab.desk.manual:
            return
        current = getattr(tab, "download", None)
        if not current:
            return
        if (current["state"] == "waiting" and time.monotonic() <= current["until"]) or current["state"] == "downloading":
            args.SuppressDefaultPolicy = True

    core.DownloadStarting += starting
    if hasattr(core, "SaveFileSecurityCheckStarting"):
        core.SaveFileSecurityCheckStarting += security_check


def download(host, tab, body, deadline):
    current = getattr(tab, "download", None)
    if current and current["state"] == "waiting" and time.monotonic() >= current["until"]:
        current["state"] = "failed"
    start = any(body.get(k) for k in ("selector", "name", "ref"))
    if body.get("cancelDownload") and current:
        def cancel():
            if current.get("op"):
                current["cancel"] = True
                current["op"].Cancel()
            elif current["state"] == "waiting":
                current["state"] = "cancelled"
        host._on_ui(cancel)
    elif start:
        if current and current["state"] in ("waiting", "downloading"):
            raise RuntimeError("上次下载尚未结束，请先查询状态。")
        current = tab.download = dict(state="waiting", until=time.monotonic()+8)
        try:
            host._pointer(tab, "click", {k: body[k] for k in ("ref", "selector", "name") if k in body}, deadline)
        except Exception:
            if current["state"] == "waiting":
                current["state"] = "failed"
                raise
    if not current:
        return {"state": "none"}
    until = min(deadline-.2, time.monotonic()+(3 if start else .25))
    while current["state"] in ("waiting", "downloading") and time.monotonic() < until:
        time.sleep(.08)
    if current.get("poll"):
        # Read the operation on its owning thread too. A hidden surface may
        # defer events, and size alone cannot certify a completed download.
        host._on_ui(lambda: current.get("poll", lambda: None)())
    if current["state"] == "waiting" and time.monotonic() >= current["until"]:
        current["state"] = "failed"
    result = {k: current[k] for k in ("name", "state", "size", "executable") if k in current}
    if current.get("executable"):
        result["notice"] = ("可执行文件仅保存到下载目录，未运行。" if current["state"] == "complete"
                            else "可执行文件未运行。下载未完成，请检查浏览器安全提示。")
    return result
