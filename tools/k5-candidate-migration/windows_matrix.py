"""Bounded differential probe for the exact signed Windows RC, disposable CI only."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

if os.name != "nt" or os.environ.get("GITHUB_ACTIONS") != "true":
    raise SystemExit("Only run on a disposable Windows GitHub Actions runner")

repo = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(repo), str(repo / "tools/windows-smoke")]
import smoke  # noqa: E402

root = Path(os.environ["RUNNER_TEMP"]).resolve() / "pinkie-k5-matrix"
app = Path(os.environ["K5_VERIFIED_APP"]).resolve(strict=True)
if not app.is_relative_to((root / "candidate").resolve(strict=True)):
    raise SystemExit("Signed candidate is outside the isolated directory")
out = root / "out"
out.mkdir(parents=True)
temp_tools = root / "matrix-tools"
for rel in ("ui-parity", "windows-smoke"):
    (temp_tools / rel).mkdir(parents=True)
original = (repo / "tools/ui-parity/capture.mjs").read_text(encoding="utf-8")
needle = "      console.log(execFileSync(args['desktop-python'],command,{encoding:'utf8',timeout:30000}));"
assert original.count(needle) == 1
changed = original.replace(needle, "      if(process.env.K5_SKIP_NORMAL_CAPTURE!=='1') {\n" + needle + "\n      }")
console_hook = "    page.on('console',message=>{if(['error','warning'].includes(message.type()))errors.push({view,kind:message.type(),message:message.text()});});"
assert changed.count(console_hook) == 1
console_probe = r"""    page.on('console',message=>{if(['error','warning'].includes(message.type())){
      const text=message.text(), socket=/\bwss?:\/\/(?:127\.0\.0\.1|localhost):(\d+)/i.exec(text);
      const socket_scope=socket?(socket[1]===new URL(origin).port?'current-fixture':'other-loopback'):'not-in-message';
      errors.push({view,kind:message.type(),message:text,socket_scope,page_at_current_fixture:page.url().startsWith(origin)});
    }});"""
changed = changed.replace(console_hook, console_probe)
capture = temp_tools / "ui-parity/capture.mjs"
capture.write_text(changed, encoding="utf-8", newline="\n")
helper = (repo / "tools/windows-smoke/desktop_shot.py").read_text(encoding="utf-8")
hook = "    finally:\n        if background:"
assert helper.count(hook) == 1
probe = '''
        if maximize:
            # Observation only: original two frames, sampling box, threshold,
            # and maximize sequence remain unchanged. Snapshot while maximized.
            user32 = ctypes.windll.user32
            user32.IsZoomed.argtypes = [ctypes.c_void_p]
            user32.IsZoomed.restype = ctypes.c_int
            state = {"zoomed": bool(user32.IsZoomed(app)),
                     "window": list(win32gui.GetWindowRect(app)),
                     "client": list(win32gui.GetClientRect(app)),
                     "foreground_is_app": win32gui.GetForegroundWindow() == app}
            # If the original measurement failed, leave that result untouched
            # and sample the same window/backboard again after a bounded delay.
            try:
                def observed_medians(observed_frames):
                    observed_values = []
                    for observed_box in [(.30, .20, .43, .36), (.43, .39, .56, .53)]:
                        observed_rect = tuple(int((left if i % 2 == 0 else top) + v * (width if i % 2 == 0 else height))
                                              for i, v in enumerate(observed_box))
                        observed_diff = ImageChops.difference(*(f.crop(observed_rect).convert('RGB') for f in observed_frames))
                        observed_values.append(round(sum(ImageStat.Stat(observed_diff).median) / 3, 2))
                    return observed_values
                initial_medians = observed_medians(frames)
                if max(initial_medians) < 12:
                    def observe_again(phase):
                        observed_frames = []
                        for observed_name, observed_rgb in [('blue', (18, 60, 105)), ('amber', (235, 182, 110))]:
                            observed_dc = win32gui.GetDC(background)
                            observed_brush = win32gui.CreateSolidBrush(win32api.RGB(*observed_rgb))
                            try:
                                win32gui.FillRect(observed_dc, (0, 0, *screen), observed_brush)
                                win32gui.SetTextColor(observed_dc, win32api.RGB(255, 255, 255))
                                win32gui.SetBkMode(observed_dc, win32con.TRANSPARENT)
                                win32gui.DrawText(observed_dc, 'Desktop transparency verification / separate window behind Pinkie', -1,
                                                  (20, 10, screen[0] - 20, 40), win32con.DT_LEFT)
                            finally:
                                win32gui.DeleteObject(observed_brush)
                                win32gui.ReleaseDC(background, observed_dc)
                            time.sleep(.3)
                            observed_frame = ImageGrab.grab(all_screens=True)
                            observed_frame.save(str(prefix) + '-desktop-' + phase + '-' + observed_name + '.png')
                            observed_frames.append(observed_frame)
                        return observed_medians(observed_frames)
                    time.sleep(5)
                    state['late_median_pixel_changes'] = observe_again('late')
                    state['late_window'] = list(win32gui.GetWindowRect(app))
                    state['late_foreground_is_app'] = win32gui.GetForegroundWindow() == app

            except Exception as e:
                state['late_error_type'] = type(e).__name__
            try:
                region_handle = win32gui.CreateRectRgnIndirect((0, 0, 1, 1))
                try:
                    # The pywin32 wrapper raises when no region is set. The
                    # raw result distinguishes 0 from a real region type.
                    get_region = user32.GetWindowRgn
                    get_region.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
                    get_region.restype = ctypes.c_int
                    kind = get_region(app, int(region_handle))
                    state["region_kind"] = int(kind)
                    if kind:
                        state["region_box"] = list(win32gui.GetRgnBox(region_handle))
                finally:
                    win32gui.DeleteObject(region_handle)
            except Exception as e:
                state["region_error_type"] = type(e).__name__
            # Only class names and geometry of this signed App's own process
            # family; never enumerate or record other windows or their text.
            owned = []
            def record(hwnd, parent):
                try:
                    owner = win32process.GetWindowThreadProcessId(hwnd)[1]
                    if owner in family and win32gui.IsWindowVisible(hwnd) and len(owned) < 48:
                        owned.append({"class": win32gui.GetClassName(hwnd)[:100],
                                      "rect": list(win32gui.GetWindowRect(hwnd)),
                                      "root": hwnd == app, "enumerated_from_root": parent == app})
                except Exception:
                    pass
                return True
            def enumerate_top(hwnd, _):
                owner = win32process.GetWindowThreadProcessId(hwnd)[1]
                if owner in family:
                    record(hwnd, 0)
                    win32gui.EnumChildWindows(hwnd, record, hwnd)
                return True
            win32gui.EnumWindows(enumerate_top, None)
            state["owned_windows"] = owned
            Path(str(prefix) + "-region.json").write_text(json.dumps(state), encoding="utf-8")
'''
clear_hook = "    win32gui.ShowWindow(app, win32con.SW_MAXIMIZE if maximize else win32con.SW_RESTORE)"
assert helper.count(clear_hook) == 1
clear_probe = '''
    import os
    if maximize and os.environ.get("K5_CLEAR_NORMAL_REGION") == "1":
        # Diagnostic-only intervention on the isolated fixture, immediately
        # before maximize. The original signed binary remains unchanged.
        region_api = ctypes.windll.user32.SetWindowRgn
        region_api.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int]
        region_api.restype = ctypes.c_int
        clear_result = int(region_api(app, None, 1))
        Path(str(prefix) + "-clear-region.json").write_text(json.dumps({"ok": clear_result == 1}), encoding="utf-8")
        if clear_result != 1:
            raise RuntimeError("Could not clear the isolated normal-window region")
'''
helper = helper.replace(clear_hook, clear_probe + clear_hook)
helper = helper.replace(hook, probe + hook)
(temp_tools / "windows-smoke/desktop_shot.py").write_text(helper, encoding="utf-8", newline="\n")
results = {}
trial_results = {}

def capture_modes(release_path_only):
    # A single stock capture in a fresh App matches the release smoke path.
    # The other modes are additional differential experiments, not that gate.
    return ("normal_then_max",) if release_path_only else ("normal_then_max", "max_only", "clear_region_then_max")

def classify_console_error(entry):
    """Categorize synthetic fixture errors without storing messages or URLs."""
    message = str(entry.get("message", "")).lower()
    groups = []
    for label, needles in (
        ("websocket", ("websocket", "web socket")),
        ("network", ("failed to fetch", "failed to load resource", "net::err", "networkerror")),
        ("aborted", ("aborterror", "aborted", "canceled", "cancelled")),
        ("auth", ("unauthorized", "forbidden", "status of 401", "status of 403")),
        ("not_found", ("not found", "status of 404")),
        ("type_error", ("typeerror",)),
        ("reference_error", ("referenceerror",)),
        ("rpc", ("rpc",)),
    ):
        if any(needle in message for needle in needles):
            groups.append(label)
    return groups or ["other"]

def matrix(exe, env, output, label, pid):
    runtime = smoke.runtime_dir(exe)
    for mode in capture_modes(os.environ.get("K5_RELEASE_PATH_ONLY") == "1"):
        trial_env = dict(env)
        if mode != "normal_then_max":
            trial_env["K5_SKIP_NORMAL_CAPTURE"] = "1"
        else:
            trial_env.pop("K5_SKIP_NORMAL_CAPTURE", None)
        if mode == "clear_region_then_max":
            trial_env["K5_CLEAR_NORMAL_REGION"] = "1"
        else:
            trial_env.pop("K5_CLEAR_NORMAL_REGION", None)
        args = [runtime/"bin/node.exe", capture, "--control-ui", runtime/"node_modules/openclaw/dist/control-ui",
                "--cdp", env["PINKIE_SMOKE_WEBVIEW_CDP"], "--browser", "webview2",
                "--native-platform", "windows", "--label", mode,
                "--desktop-python", sys.executable, "--app-pid", str(pid), "--out", output, "--strict"]
        # First run uses the full original home/chat/cards/sidebar/learning/power
        # set exactly like the release gate; subsequent controls isolate home.
        if mode != "normal_then_max":
            args += ["--views", "home"]
        rec = output/(mode+"-home-large-desktop.json")
        evidence = output/(mode+"-evidence.json")
        # A previous phase used the same output filenames. Never interpret its
        # receipt as proof if this phase exits before writing its own.
        rec.unlink(missing_ok=True)
        evidence.unlink(missing_ok=True)
        clear_rec = output/(mode+"-home-large-clear-region.json")
        clear_rec.unlink(missing_ok=True)
        r = subprocess.run([str(a) for a in args], env=trial_env, text=True, capture_output=True,
                           encoding="utf-8", errors="replace", timeout=480)
        data = json.loads(rec.read_text(encoding="utf-8")) if rec.is_file() else {}
        detail = json.loads(evidence.read_text(encoding="utf-8")) if evidence.is_file() else {}
        failure = detail.get("failure") or {}
        region = output/(mode+"-home-large-region.json")
        region_data = json.loads(region.read_text(encoding="utf-8")) if region.is_file() else None
        results[mode] = {"capture_exit": r.returncode, "verified": data.get("verified"),
                         "median_pixel_changes": data.get("median_pixel_changes"),
                         "window": data.get("window"), "small_capture_skipped": mode != "normal_then_max",
                         "clear_region": json.loads(clear_rec.read_text(encoding="utf-8")) if clear_rec.is_file() else None,
                         "failed_view": failure.get("view") if failure.get("view") in
                             ("home", "chat", "cards", "sidebar", "learning", "power") else None,
                         "error_kinds": sorted({e.get("kind", "unknown") for e in detail.get("errors", [])
                                                if e.get("kind") in ("page", "error", "warning")}),
                         "error_groups": sorted({group for e in detail.get("errors", [])
                                                 if e.get("kind") in ("page", "error")
                                                 for group in classify_console_error(e)}),
                         "error_socket_scopes": sorted({e.get("socket_scope") for e in detail.get("errors", [])
                                                        if e.get("kind") in ("page", "error")
                                                        and e.get("socket_scope") in ("current-fixture", "other-loopback", "not-in-message")}),
                         "error_page_current_fixture": sorted({e.get("page_at_current_fixture") for e in detail.get("errors", [])
                                                               if e.get("kind") in ("page", "error")
                                                               and isinstance(e.get("page_at_current_fixture"), bool)}),
                         "http_error_count": sum(1 for req in detail.get("requests", []) if req.get("status")),
                         "region": region_data}
        # A fresh result JSON is mandatory above; screenshots are synthetic
        # runner fixtures, stored only if the original transparency check fails.
        if data.get("verified") is False:
            for color in ("blue", "amber", "late-blue", "late-amber"):
                image = output/(mode+"-home-large-desktop-"+color+".png")
                if image.is_file() and image.stat().st_size < 16_000_000:
                    target = root/(label+"-"+mode+"-"+color+".png")
                    shutil.copyfile(image, target)
        region.unlink(missing_ok=True)
    trial_results[label] = dict(results)
    (root/"receipt.json").write_text(json.dumps(trial_results, indent=2)+"\n", encoding="utf-8")
    all_pass = all(v["capture_exit"] == 0 and v["verified"] is True for v in results.values())
    if "clear_region_then_max" in results:
        all_pass = all_pass and results["clear_region_then_max"].get("clear_region") == {"ok": True}
    return {"passed": all_pass}

if smoke.http_ready():
    raise SystemExit("Fixture port already occupied: refuse to touch existing gateway")
subprocess.run([sys.executable, str(repo/"tools/windows-smoke/desktop_shot.py"), "--prepare"], check=True)
smoke.capture_native_ui = matrix
all_passed = True
for group, count in (("after-preflight", 3),):
    if group == "after-preflight":
        control = smoke.runtime_dir(app/"超級碧琪.exe")/"node_modules/openclaw/dist/control-ui"
        check = subprocess.run([shutil.which("node"),str(repo/"tools/ui-parity/capture.mjs"),
                                "--control-ui",str(control),"--browser","msedge","--native-platform","windows",
                                "--views","compact-composer,ambient-resize","--label","compact-windows",
                                "--out",str(root/"preflight"),"--strict"],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=480)
        trial_results["preflight"] = {"exit_code": check.returncode}
        (root/"receipt.json").write_text(json.dumps(trial_results, indent=2)+"\n", encoding="utf-8")
        if check.returncode != 0:
            raise SystemExit("Original compact-page preflight failed; no after comparison")
    for index in range(count):
        label = f"{group}-{index + 1}"
        results.clear()
        result = smoke.scenario(label, app/"超級碧琪.exe", root/("profile-"+label), out)
        all_passed = all_passed and bool(result["passed"])
        print(json.dumps({"label": label, "matrix": results, "scenario_passed": result["passed"]}, ensure_ascii=False))
        if set(results) != set(capture_modes(os.environ.get("K5_RELEASE_PATH_ONLY") == "1")):
            raise SystemExit("All requested observations required in each isolated fresh profile; no conclusion")
if not all_passed:
    raise SystemExit("At least one strict scenario failed; see numerical receipt")
