"""Click through the double-click Windows setup on a throwaway Windows desktop.

    python tools/windows-smoke/setup_probe.py --setup-zip SuperPinkie-Setup-X-win64.zip \
        --portable super-pinkie-windows-X-portable.zip --old OLDER-portable.zip --out DIR [--expect-block]

Uses the real user profile, registry and Start Menu, so it only runs on CI.
--expect-block is for release candidates: a changed persona, deleted signature,
changed checker, node or core file and an added module must each stop the App
before its gateway starts, and the untouched package must never be stopped.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import winreg
import zipfile
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
from smoke import http_ready, kill_app, log  # noqa: E402
from update_probe import gateway_owner  # noqa: E402

PREFIX, EXE = "超級碧琪/", "超級碧琪.exe"
KEY = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\SuperPinkie.Windows"
LOCAL = Path(os.environ["LOCALAPPDATA"]) if os.name == "nt" else Path()
HOME = Path.home()
checks = {}


def sha256(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def need(ok, message):
    if not ok:
        raise AssertionError(message)


def until(test, seconds, message):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = test()
        if value:
            return value
        time.sleep(1)
    raise AssertionError(message)


def shot(out, name):
    from PIL import ImageGrab
    ImageGrab.grab(all_screens=True).save(out / f"{name}.png")


def installed():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, KEY) as key:
            return Path(winreg.QueryValueEx(key, "InstallLocation")[0])
    except OSError:
        return None


def run_setup(setup, out, name, button):
    """Double-click the EXE, press its main button, wait for 立即打开. Returns the window."""
    from pywinauto import Application

    process = subprocess.Popen([str(setup)])
    window = Application(backend="uia").connect(process=process.pid, timeout=60).top_window()
    primary = window.child_window(auto_id="Primary", control_type="Button")
    primary.wait("enabled", timeout=60)
    shot(out, f"{name}-1-start")
    need(primary.window_text() == button, f"{name}: main button is {primary.window_text()!r}, not {button!r}")
    primary.invoke()
    time.sleep(6)
    shot(out, f"{name}-2-working")

    def finished():
        for dialog in dialogs(process.pid):
            raise AssertionError(f"{name}: {dialog['text']}")
        return primary.window_text() == "立即打开"

    until(finished, 900, f"{name}: setup did not finish")
    shot(out, f"{name}-3-done")
    return primary


def dialogs(pid):
    """Message boxes of one process: their text and handle."""
    import win32gui
    import win32process

    found = []

    def visit(handle, _):
        if (win32gui.IsWindowVisible(handle) and win32gui.GetClassName(handle) == "#32770"
                and win32process.GetWindowThreadProcessId(handle)[1] == pid):
            parts = []
            win32gui.EnumChildWindows(handle, lambda child, _: parts.append(win32gui.GetWindowText(child)) or True, None)
            found.append({"handle": handle, "text": win32gui.GetWindowText(handle) + "\n" + "\n".join(parts)})
        return True

    win32gui.EnumWindows(visit, None)
    return found


def press(handle, control=1):
    import win32con
    import win32gui

    # The only button of an OK message box has id 1 or 2 depending on the Windows build,
    # and BM_CLICK is dropped when the dialog is not active, so notify the dialog via
    # WM_COMMAND with the real button id and fall back to BM_CLICK if still visible.
    buttons = {}

    def visit(child, _):
        if win32gui.GetClassName(child) == "Button" and win32gui.IsWindowVisible(child):
            buttons[win32gui.GetDlgCtrlID(child)] = child
        return True

    win32gui.EnumChildWindows(handle, visit, None)
    ctrl_id = control if control in buttons else (next(iter(buttons)) if len(buttons) == 1 else None)
    need(ctrl_id is not None, f"no button {control} among {sorted(buttons)}")
    button = buttons[ctrl_id]
    win32gui.PostMessage(handle, win32con.WM_COMMAND, ctrl_id, button)
    for _ in range(10):
        if not win32gui.IsWindow(handle):
            return
        time.sleep(0.2)
    win32gui.PostMessage(button, win32con.BM_CLICK, 0, 0)


def app_processes(app):
    import psutil

    prefix, found = str(app).lower() + "\\", []
    for process in psutil.process_iter(["pid", "exe"]):
        if (process.info["exe"] or "").lower().startswith(prefix):
            found.append(process)
    return found


def same_as_package(app, portable):
    """Every file on disk equals the package, and nothing else is there."""
    with zipfile.ZipFile(portable) as package:
        expected = {e.filename.removeprefix(PREFIX): e.CRC for e in package.infolist() if not e.is_dir()}
    actual = {path.relative_to(app).as_posix(): path for path in app.rglob("*") if path.is_file()}
    # Python and the App may write caches as soon as it has been opened.
    extra = {name for name in set(actual) - set(expected) if "__pycache__" not in name}
    need(not set(expected) - set(actual), f"missing files: {sorted(set(expected) - set(actual))[:5]}")
    need(not extra, f"files from the old copy are left: {sorted(extra)[:5]}")
    changed = [name for name, crc in expected.items() if zlib.crc32(actual[name].read_bytes()) != crc]
    need(not changed, f"files differ from the package: {changed[:5]}")
    return len(expected)


def opened(app):
    until(http_ready, 480, "the App did not become ready")
    need(gateway_owner().lower().startswith(str(app).lower() + "\\"), f"gateway runs from {gateway_owner()}")


def replace_with_older_copy(root, old):
    """What an in-app update or an old install leaves: another App tree, a stale file list."""
    app = root / "App"
    kill_app(app)
    shutil.rmtree(app)
    with zipfile.ZipFile(old) as package:
        package.extractall(root / "unpacked")
    (root / "unpacked" / PREFIX.rstrip("/")).rename(app)
    (root / "unpacked").rmdir()
    (root / "install-files.txt").write_text("App\\" + EXE + "\n", encoding="utf-8")


def persona(app):
    return next(iter(sorted(app.glob("_internal/**/personas/chat/AGENTS.md"))))


def guard_log():
    path = LOCAL / "SuperPinkie/logs/guard.log"
    return path.read_text(encoding="utf-8", errors="replace") if path.is_file() else ""


def never_blocked(app, report, name):
    """The untouched package survives its own full background check, not only the start."""
    def latest():
        return guard_log().rpartition("package quick check ok")[2]
    until(lambda: "package full check ok" in latest(), 420, f"{name}: the full package check never finished")
    log = latest()
    need("blocked" not in log and "failed" not in log and "unreadable" not in log, f"{name}: {log[-400:]}")
    need(http_ready(), f"{name}: the App closed itself")
    report["package_check"] = re.findall(r"package (\w+) check ok in ([\d.]+)s", guard_log())


def poisoned_environment(marker):
    """What someone would set to run their own code inside, or point the App at, another core."""
    hook = marker.with_name("hook.cjs")
    hook.write_text(f"require('fs').writeFileSync({json.dumps(str(marker))}, 'ran')", encoding="utf-8")
    elsewhere = str(marker.with_name("elsewhere"))
    return {**os.environ, "NODE_OPTIONS": f'--require "{hook.as_posix()}"', "OPENCLAW_ROOT": elsewhere, "OPENCLAW_STATE_DIR": elsewhere,
            "OPENCLAW_CONFIG_PATH": elsewhere + "/openclaw.json", "UR_PROMPTS_DIR": elsewhere}


def flipped(data):
    """Same size, different content: only a hash can tell."""
    middle = len(data) // 2
    return data[:middle] + bytes([data[middle] ^ 1]) + data[middle + 1:]


def blocked(app, out, name):
    process = subprocess.Popen([str(app / EXE)], cwd=str(app))
    try:
        dialog = until(lambda: next((d for d in dialogs(process.pid) if "不能继续使用" in d["text"]), None),
                       180, f"{name}: the App was not blocked")
        shot(out, f"blocked-{name}")
        need(not http_ready(), f"{name}: the gateway started anyway")
        press(dialog["handle"])
        try:
            process.wait(timeout=60)
        except subprocess.TimeoutExpired:
            shot(out, f"timeout-{name}")
            raise
        time.sleep(5)
        need(not http_ready(), f"{name}: the gateway started after the notice")
    finally:
        kill_app(app)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--setup-zip", type=Path, required=True)
    parser.add_argument("--portable", type=Path, required=True)
    parser.add_argument("--old", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--expect-block", action="store_true")
    args = parser.parse_args()
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise SystemExit("Refusing to touch a real user's installation; run this on CI")
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.portable) as package:
        info = json.loads(package.read(PREFIX + "_internal/build-info.json").decode("utf-8-sig"))
    report = {"status": "failed", "version": info["version"], "commit": info["commit"], "checks": checks,
              "candidate_sha256": sha256(args.setup_zip), "portable_sha256": sha256(args.portable)}
    try:
        walk(args, out, report)
        report["status"] = "passed"
    except Exception as error:
        report["error"] = f"{type(error).__name__}: {error}"
        shot(out, "failed")
        raise
    finally:
        (out / "setup.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        log(json.dumps(report, ensure_ascii=False))


def walk(args, out, report):
    work = out / "work"
    with zipfile.ZipFile(args.setup_zip) as package:
        need(package.namelist() == [f"SuperPinkie-Setup-{report['version']}.exe"], "download ZIP must hold only the setup")
        package.extractall(work)
    setup = next(work.iterdir())
    need(installed() is None and not (LOCAL / "SuperPinkie").exists(), "this machine already has the App")

    primary = run_setup(setup, out, "fresh", "安装")
    root = installed()
    app = root / "App"
    report["files"] = same_as_package(app, args.portable)
    shortcut = HOME / "Desktop/Super Pinkie.lnk"
    need(shortcut.is_file(), "no desktop shortcut")
    primary.invoke()  # 立即打开
    opened(app)
    time.sleep(15)
    shot(out, "fresh-4-opened")
    checks["fresh_install"] = True

    # Memory and settings the user would lose if the reinstall touched them.
    kept = {}
    memories = sorted((HOME / ".openclaw").glob("workspace*/MEMORY.md")) or [HOME / ".openclaw/workspace/MEMORY.md"]
    for path in (memories[0], LOCAL / "SuperPinkie/setup-probe-setting.json"):
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as stream:
            stream.write("\n- 重装前写下的一条\n")
        kept[path] = "重装前写下的一条"

    replace_with_older_copy(root, args.old)
    subprocess.Popen([str(app / EXE)], cwd=str(app))
    opened(app)
    before = {process.pid for process in app_processes(app)}
    need(before, "the older copy is not running")
    primary = run_setup(setup, out, "reinstall", "重新安装")
    need(installed() == root, "the reinstall moved the App")
    need(not before & {process.pid for process in app_processes(app)}, "the older copy still runs")
    need(same_as_package(app, args.portable) == report["files"], "file count changed")
    need(sorted(p.name for p in root.iterdir()) == ["App", "Uninstall.exe", "install-files.txt"], "leftovers beside the App")
    need(len((root / "install-files.txt").read_text(encoding="utf-8").splitlines()) == report["files"], "stale uninstall list")
    primary.invoke()
    opened(app)
    time.sleep(15)
    shot(out, "reinstall-4-opened")
    checks["reinstall_over_older_running_copy"] = True

    if args.expect_block:
        never_blocked(app, report, "reinstall")
        checks["untouched_package_not_blocked"] = True
        kill_app(app)
        marker = out / "injected.txt"
        subprocess.Popen([str(app / EXE)], cwd=str(app), env=poisoned_environment(marker))
        opened(app)
        need(not marker.exists() and not marker.with_name("elsewhere").exists(), "outside settings reached the core")
        checks["outside_settings_ignored"] = True
        kill_app(app)
        internal = app / "_internal"
        kernel = internal / "runtime/node_modules/openclaw"
        for name, path, check in (("node", internal / "runtime/bin/node.exe", "changed_node_blocked"),
                                  ("kernel", next(iter(sorted(kernel.glob("dist/*.js")))), "changed_kernel_blocked"),
                                  ("manifest", internal / "package-files.sig", "changed_package_signature_blocked")):
            original = path.read_bytes()
            path.write_bytes(flipped(original))
            blocked(app, out, name)
            path.write_bytes(original)
            checks[check] = True
        planted = kernel / "node_modules/planted/index.js"
        planted.parent.mkdir()
        planted.write_text("", encoding="utf-8")
        blocked(app, out, "planted")
        planted.unlink()
        planted.parent.rmdir()
        checks["added_code_blocked"] = True
        for name, path, check in (("persona", persona(app), "changed_persona_blocked"),
                                  ("signature", internal / "guard-manifest.sig", "missing_signature_blocked"),
                                  ("checker", internal / "installer/guard/guard.mjs", "changed_checker_blocked")):
            original = path.read_bytes()
            path.unlink() if name == "signature" else path.write_bytes(original + b"\n")
            blocked(app, out, name)
            path.write_bytes(original)
            checks[check] = True
        persona(app).write_text("changed", encoding="utf-8")
        blocked(app, out, "before-repair")
        primary = run_setup(setup, out, "repair", "重新安装")
        same_as_package(app, args.portable)
        primary.invoke()
        opened(app)
        time.sleep(15)
        shot(out, "repair-4-opened")
        checks["reinstall_after_block"] = True

    for path, text in kept.items():
        need(text in path.read_text(encoding="utf-8"), f"user data lost: {path}")
    checks["user_data_kept"] = True

    kill_app(app)
    subprocess.Popen([str(root / "Uninstall.exe")])

    def remover():
        import psutil
        for process in psutil.process_iter(["pid", "name"]):
            if (process.info["name"] or "").startswith("Pinkie-"):
                for dialog in dialogs(process.info["pid"]):
                    return dialog
        return None

    press(until(remover, 60, "no uninstall confirmation")["handle"])
    until(lambda: installed() is None, 300, "the uninstall entry is still there")
    done = until(remover, 60, "no uninstall result")
    need("已卸载" in done["text"], done["text"])
    press(done["handle"])
    need(not (app / EXE).exists() and not shortcut.exists(), "the App or its shortcut is left after uninstall")
    need(all(text in path.read_text(encoding="utf-8") for path, text in kept.items()), "uninstall removed user data")
    checks["uninstall"] = True


if __name__ == "__main__":
    main()
