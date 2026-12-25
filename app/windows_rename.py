"""超級碧琪 → Super Pinkie：老用户更新后的一次性收尾（快捷方式、旧更新小窗）。

包内文件夹和 exe 仍叫 超級碧琪：v2.5.57 的更新程序只认这个布局。"""

from __future__ import annotations

import json
import os
from pathlib import Path
import time

NEW_NAME = "Super Pinkie"
OLD_NAMES = ("超級碧琪", "超级碧琪")
EXE_NAMES = ("超級碧琪.exe", "Super Pinkie.exe")
# v2.5.57 及更早的进度小窗靠这个窗口标题判断新版开了没有。
OLD_TITLE_CHECK = "$_.MainWindowTitle -eq '超級碧琪'"


def _read_link(path):
    import pythoncom
    from win32com.shell import shell

    link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
    link.QueryInterface(pythoncom.IID_IPersistFile).Load(str(path))
    return link.GetPath(shell.SLGP_RAWPATH)[0], link.GetArguments()


def _user_folders():
    from win32com.shell import shell, shellcon

    folders = []
    for csidl in (shellcon.CSIDL_DESKTOPDIRECTORY, shellcon.CSIDL_PROGRAMS):
        try:
            folders.append(Path(shell.SHGetFolderPath(0, csidl, None, 0)))
        except Exception:  # noqa: BLE001 -- a missing folder must not skip the other one
            continue
    return folders


def _key(path):
    return os.path.normcase(os.path.normpath(str(path)))


def rename_shortcuts(exe, folders=None, read_link=None, log=lambda message: None):
    """Rename this install's old-named shortcuts, leaving one per folder.

    Only links that carry an old product name, have no arguments and point at
    this install are touched. Returns how many old links were renamed or removed.
    """
    if folders is None:
        import pythoncom

        pythoncom.CoInitialize()
        folders = _user_folders()
    read_link = read_link or _read_link
    wanted = {_key(Path(exe).parent / name) for name in (*EXE_NAMES, Path(exe).name)}
    changed = 0
    for folder in folders:
        new = Path(folder) / f"{NEW_NAME}.lnk"
        for link in sorted(Path(folder).glob("*.lnk")):
            if not any(old in link.stem for old in OLD_NAMES):
                continue
            try:
                target, arguments = read_link(link)
                if arguments or _key(target) not in wanted:
                    continue
                if not new.exists():
                    os.replace(link, new)
                elif _key(read_link(new)[0]) in wanted:
                    link.unlink()
                else:
                    continue  # another install already owns the new name
                changed += 1
            except Exception as error:  # noqa: BLE001 -- a locked link must not stop the App
                log(f"shortcut {link.name} left as is: {type(error).__name__}")
    return changed


def dismiss_old_progress_card(token, update_root, wait=900.0, poll=.5, settle=2.0, sleep=time.sleep):
    """Close the old release's progress card once its replacer says done.

    That card looks for a window titled 超級碧琪; without this it would stay on
    top of the new App for 90 more seconds. ``problem`` is the one status that
    makes it close at once.
    """
    update_root = Path(update_root)
    status = update_root / f"progress-{token}.json"
    try:
        if OLD_TITLE_CHECK not in (update_root / f"progress-{token}.ps1").read_text(encoding="utf-8-sig"):
            return False
        deadline = time.monotonic() + wait
        while time.monotonic() < deadline:
            try:
                state = json.loads(status.read_text(encoding="utf-8-sig"))["state"]
            except FileNotFoundError:
                return False  # the card already closed and removed it
            except (OSError, ValueError, KeyError, TypeError):
                state = None  # caught mid-write
            if state == "done":
                sleep(settle)
                if not status.exists():
                    return False
                status.write_text(json.dumps({"step": 5, "total": 5, "text": "新版已经打开", "state": "problem"},
                                             ensure_ascii=False), encoding="utf-8")
                return True
            if state == "failed":
                return False
            sleep(poll)
    except (OSError, UnicodeError):
        return False
    return False
