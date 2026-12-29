"""Exercise the signed Windows startup window on a disposable Actions desktop.

The checks inspect the real HWND, not a screenshot of a browser tab. Only a
drag on the running fixture's own video is allowed. No real desktop is used.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import time

import windows_onefile as native
from windows_onefile_migration import configure_webview, stop_target


def check_center(work, rect):
    left, top, right, bottom = work
    x, y, end_x, end_y = rect
    if not (left <= x < end_x <= right and top <= y < end_y <= bottom):
        raise RuntimeError("Startup window extends outside the launch monitor's work area")
    if abs(x + end_x - left - right) > 2 or abs(y + end_y - top - bottom) > 2:
        raise RuntimeError("Startup window is not centered on the launch monitor")


def check_drag(before, after, handoff, dx, dy):
    moved = tuple(b + d for b, d in zip(before, (dx, dy, dx, dy)))
    if len(after) != 4 or any(abs(x - y) > 3 for x, y in zip(after, moved)):
        raise RuntimeError("The startup gesture did not move the whole window with the pointer")
    if tuple(handoff) != tuple(after):
        raise RuntimeError("The main page moved the window back after the drag")


def find_movie(playwright, endpoint, process, result):
    """Pump Playwright events even when WebView2 connects on about:blank."""
    browser = None
    deadline = time.monotonic() + 100
    seen = result["pages"] = []
    while process.poll() is None and time.monotonic() < deadline:
        try:
            if browser is None or not browser.is_connected():
                browser = playwright.chromium.connect_over_cdp(endpoint, timeout=2500)
                result["cdp_connected"] = True
            # page.url and context.pages are cached. time.sleep alone does
            # not dispatch a pending navigation on Playwright's sync loop.
            pages = [page for context in browser.contexts for page in context.pages]
            if not pages:
                browser = None
            for page in pages:
                state = page.evaluate("""() => {
                    if (location.protocol === 'file:' &&
                        location.pathname.toLowerCase().endsWith('/launcher-loading.html'))
                        return document.querySelector('video.scene') ? 'movie' : 'loading';
                    if (location.protocol === 'about:') return 'blank';
                    if (location.hostname === '127.0.0.1') return 'loopback';
                    return 'other';
                }""")
                if state not in seen:
                    seen.append(state)
                if state == "movie":
                    return page
        except Exception as error:
            result["last_cdp_error"] = type(error).__name__
            browser = None
        time.sleep(.15)
    result["exit"] = process.poll()
    raise RuntimeError("The packaged window did not present the local loading movie")


MOVIE_READY = """() => {
    const v = document.querySelector("video.scene");
    if (!window.pywebview?._jsApiCallback || !v || !(v.currentTime > 0)) return false;
    if (!v.paused && !v.ended) return true;
    return v.readyState >= 2 && Number.isFinite(v.duration) && v.duration > 0.1
        && v.currentTime >= v.duration - 0.15;
}"""

MOVIE_DRAG_TARGET = """() => {
    const target = document.elementFromPoint(innerWidth/2, innerHeight/2);
    if (!target || !target.matches("video.scene[data-pinkie-startup-drag]")) return false;
    if (!target.paused) return true;
    return target.readyState >= 2 && Number.isFinite(target.duration) && target.duration > 0.1
        && target.currentTime >= target.duration - 0.15;
}"""

MOVIE_DIAGNOSTIC = """() => {
    const v = document.querySelector("video.scene");
    return {
        page: location.protocol + "//" + location.host + "/" + location.pathname.split("/").slice(-2).join("/"),
        hasJsApi: Boolean(window.pywebview?._jsApiCallback),
        hasVideo: Boolean(v),
        paused: v ? v.paused : null,
        ended: v ? v.ended : null,
        currentTime: v ? v.currentTime : null,
        duration: v && Number.isFinite(v.duration) ? v.duration : null,
        readyState: v ? v.readyState : null,
    };
}"""


def observe(exe, env, endpoint, result):
    import ctypes
    from playwright.sync_api import sync_playwright
    import win32api as api
    import win32con as con
    import win32gui as gui
    import win32process

    ctypes.windll.user32.SetProcessDPIAware()
    with sync_playwright() as playwright:
        pointer = api.GetCursorPos()
        work = api.GetMonitorInfo(api.MonitorFromPoint(pointer, 2))["Work"]
        result["work"] = work
        process = subprocess.Popen([str(exe)], cwd=exe.parent, env=env,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        page = find_movie(playwright, endpoint, process, result)
        try:
            page.wait_for_function(MOVIE_READY, timeout=12000)
        except Exception:
            try:
                result["video_state"] = page.evaluate(MOVIE_DIAGNOSTIC)
            except Exception as diag_error:
                result["video_state_error"] = type(diag_error).__name__
            raise
        result["playing"] = True
        handles = []
        def inspect(handle, unused):
            if gui.IsWindowVisible(handle) and win32process.GetWindowThreadProcessId(handle)[1] == process.pid:
                x, y, right, bottom = gui.GetWindowRect(handle)
                if right - x > 300 and bottom - y > 200:
                    handles.append(handle)
            return True
        gui.EnumWindows(inspect, None)
        if len(handles) != 1:
            raise RuntimeError("Expected exactly one visible application window")
        handle = handles[0]
        before = gui.GetWindowRect(handle)
        result["before"] = before
        check_center(work, before)
        x, y = (before[0] + before[2]) // 2, (before[1] + before[3]) // 2
        dx, dy = 48, 28
        if gui.GetAncestor(gui.WindowFromPoint((x, y)), 2) != handle:
            raise RuntimeError("The movie is not the top window at the drag point")
        if not page.evaluate(MOVIE_DRAG_TARGET):
            try:
                result["video_state"] = page.evaluate(MOVIE_DIAGNOSTIC)
            except Exception as diag_error:
                result["video_state_error"] = type(diag_error).__name__
            raise RuntimeError("The active drag target is not the playing movie")
        # No JS positioning or Win32 window moves: only a real mouse gesture.
        try:
            api.SetCursorPos((x, y))
            time.sleep(.08)
            if gui.GetAncestor(gui.WindowFromPoint((x, y)), 2) != handle:
                raise RuntimeError("The foreground window changed before the gesture")
            api.mouse_event(con.MOUSEEVENTF_LEFTDOWN, 0, 0)
            try:
                time.sleep(.08)
                for step in range(1, 5):
                    api.SetCursorPos((x + step * dx // 4, y + step * dy // 4))
                    time.sleep(.10)
            finally:
                api.mouse_event(con.MOUSEEVENTF_LEFTUP, 0, 0)
            time.sleep(.3)
            after = gui.GetWindowRect(handle)
            result["after"] = after
            check_drag(before, after, after, dx, dy)
        finally:
            api.SetCursorPos(pointer)
        page.wait_for_url(f"http://127.0.0.1:{native.PORT}/**", wait_until="domcontentloaded", timeout=300000)
        page.wait_for_function("""() => Boolean(window.__laolaoSidebar?.gwRequest)
                               && !document.getElementById("laolao-splash")""", timeout=90000)
        result["handoff"] = gui.GetWindowRect(handle)
        check_drag(before, after, result["handoff"], dx, dy)
        result["handoff_process_exit"] = process.poll()
        result["handoff_health"] = native.health_sample()
        if result["handoff_process_exit"] is not None or not result["handoff_health"]["ready"]:
            result["after_failure"] = [native.health_sample() for _ in range(3)]
            raise RuntimeError("The application did not remain healthy after the handoff")


def validate_candidate_identity(info):
    native.validate_package_identity(
        info,
        "cle",
        core_version=native.fixture.NEW_CORE_VERSION,
        core_sha256=native.fixture.NEW_CORE,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--install", type=Path, required=True)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    args = parser.parse_args()
    root = native.isolated_root(args.root)
    install = args.install.resolve(strict=True)
    runner = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    exe = (install / "超級碧琪.exe").resolve(strict=True)
    if install == runner or not install.is_relative_to(runner) or exe.parent != install:
        raise ValueError("Expected a dedicated disposable extraction")
    info = json.loads((install / "_internal/build-info.json").read_text(encoding="utf-8-sig"))
    validate_candidate_identity(info)
    if info.get("commit") != args.commit or args.commit != os.environ["GITHUB_SHA"]:
        raise ValueError("Startup test must use this run's signed portable package")
    native.ensure_empty_port()
    profile = native.prepare_profile(root / "profile")
    endpoint = configure_webview(profile.env)
    result = {"commit": args.commit, "passed": False,
              "candidate_sha256": os.environ["PINKIE_EXPECTED_CANDIDATE_SHA"]}
    try:
        observe(exe, profile.env, endpoint, result)
        result["passed"] = True
    finally:
        log = profile.state / "logs/launcher.log"
        if log.is_file():
            body = log.read_text(encoding="utf-8", errors="replace")
            result["markers"] = [marker for marker in (
                "window create", "gateway already warm", "is MISSING", "gateway answered",
                "page loaded #1", "page loaded #2", "native startup placement failed",
                "startup setup failed", "gateway spawn") if marker in body]
        stop_target(exe)
        print(json.dumps(result), flush=True)
        (root / "startup.json").write_text(json.dumps(result, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
