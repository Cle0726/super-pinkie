"""Hosted Windows acceptance verification for window capture and PiP card.

Runs ONLY on GitHub-hosted Windows runners for feat/pc-window-card.
Never runs on a local workstation.
"""
import base64
import ctypes as c
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
import threading
import time

if not (os.name == "nt" and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted"
        and os.getenv("GITHUB_ACTIONS") == "true"
        and os.getenv("GITHUB_REF") == "refs/heads/feat/pc-window-card"):
    raise SystemExit("Hosted Windows feat/pc-window-card branch only")

import win32api as api
import win32con as con
import win32gui as gui
import win32process as proc
from PIL import Image, ImageChops, ImageGrab

u = c.windll.user32
k32 = c.windll.kernel32
psapi = c.windll.psapi
u.SetProcessDPIAware()

PROOF = Path("proof")
PROOF.mkdir(parents=True, exist_ok=True)
SHOTS = PROOF / "shots"
SHOTS.mkdir(parents=True, exist_ok=True)


class PROCESS_MEMORY_COUNTERS_EX(c.Structure):
    _fields_ = [
        ("cb", wt.DWORD),
        ("PageFaultCount", wt.DWORD),
        ("PeakWorkingSetSize", c.c_size_t),
        ("WorkingSetSize", c.c_size_t),
        ("QuotaPeakPagedPoolUsage", c.c_size_t),
        ("QuotaPagedPoolUsage", c.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", c.c_size_t),
        ("QuotaNonPagedPoolUsage", c.c_size_t),
        ("PagefileUsage", c.c_size_t),
        ("PeakPagefileUsage", c.c_size_t),
        ("PrivateUsage", c.c_size_t),
    ]


class FILETIME(c.Structure):
    _fields_ = [("dwLowDateTime", wt.DWORD), ("dwHighDateTime", wt.DWORD)]


def filetime_sec(ft):
    return ((ft.dwHighDateTime << 32) | ft.dwLowDateTime) / 1e7


def proc_stats(pid):
    handle = k32.OpenProcess(0x0400 | 0x0010, False, int(pid))
    if not handle:
        return None
    try:
        ct, et, kt, ut = FILETIME(), FILETIME(), FILETIME(), FILETIME()
        k32.GetProcessTimes(handle, c.byref(ct), c.byref(et), c.byref(kt), c.byref(ut))
        mc = PROCESS_MEMORY_COUNTERS_EX()
        mc.cb = c.sizeof(mc)
        psapi.GetProcessMemoryInfo(handle, c.byref(mc), mc.cb)
        return dict(
            cpu_sec=filetime_sec(kt) + filetime_sec(ut),
            working_set_mb=round(mc.WorkingSetSize / (1024 * 1024), 2),
            private_mb=round(mc.PrivateUsage / (1024 * 1024), 2),
            peak_ws_mb=round(mc.PeakWorkingSetSize / (1024 * 1024), 2),
        )
    finally:
        k32.CloseHandle(handle)


def all_windows():
    found = []
    gui.EnumWindows(lambda h, _: found.append(h) if gui.IsWindowVisible(h) else None, None)
    return found


def launch(command, name, pos=(60, 65, 520, 410)):
    old = set(all_windows())
    p = subprocess.Popen(command)
    for attempt in range(120):
        if name == "Notepad" and attempt in (25, 60) and p.poll() is not None:
            p = subprocess.Popen(command)
        time.sleep(0.12)
        for h in all_windows():
            if h not in old and (gui.GetClassName(h) == name or gui.GetWindowText(h) == name):
                gui.ShowWindow(h, 9)
                gui.MoveWindow(h, *pos, True)
                return h, p
    raise RuntimeError(f"failed to launch {name}: poll={p.poll()}")


def edit_hwnd(h):
    child = gui.FindWindowEx(h, 0, "Edit", None)
    assert child, f"no Edit child in {h}"
    return child


def edit_text(h):
    buf = c.create_unicode_buffer(65536)
    u.SendMessageW(edit_hwnd(h), 13, len(buf), buf)
    return buf.value


def activate(h):
    if gui.GetForegroundWindow() != h:
        api.keybd_event(18, 0, 0, 0)
        api.keybd_event(18, 0, 2, 0)
        gui.SetForegroundWindow(h)
        time.sleep(0.04)
    assert gui.GetForegroundWindow() == h


def find_halo_windows(pid):
    card = None
    button = None
    def cb(h, _):
        nonlocal card, button
        _, owner = proc.GetWindowThreadProcessId(h)
        if owner != pid or not gui.IsWindowVisible(h):
            return
        title = gui.GetWindowText(h)
        if title == "Pinkie • 窗口":
            card = h
        elif title == "Pinkie • 操作提示":
            ex = gui.GetWindowLong(h, con.GWL_EXSTYLE)
            # Pause button is the clickable (non-WS_EX_TRANSPARENT) prompt surface
            if not (ex & con.WS_EX_TRANSPARENT):
                button = h
    gui.EnumWindows(cb, None)
    return card, button


def display_affinity(h):
    val = wt.DWORD(0)
    ok = u.GetWindowDisplayAffinity(wt.HWND(h), c.byref(val))
    return bool(ok), int(val.value)


def monitor_work_area(h):
    mon = api.MonitorFromWindow(h, con.MONITOR_DEFAULTTONEAREST)
    info = api.GetMonitorInfo(mon)
    return info["Work"], info["Monitor"]


def card_button_point(card_hwnd, index):
    # Buttons in DIPs: x = 12 + 93*i, w = 86, y = 199..232; CardWidth = 296
    l, t, r, b = gui.GetWindowRect(card_hwnd)
    scale = (r - l) / 296.0
    cx = l + int(round((12 + 93 * index + 43) * scale))
    cy = t + int(round(215.5 * scale))
    return cx, cy


def wait_for(predicate, timeout=8.0, step=0.05):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        val = predicate()
        if val:
            return val
        time.sleep(step)
    return None


class Pipe:
    def __init__(self, mode="prod"):
        self.proc = subprocess.Popen(
            ["node", "tools/pc-window-card/pipe.mjs", mode],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8",
        )

    def req(self, payload):
        self.proc.stdin.write(json.dumps(payload) + "\n")
        self.proc.stdin.flush()
        while True:
            line = self.proc.stdout.readline()
            if not line:
                err = self.proc.stderr.read()
                raise RuntimeError(f"pipe closed unexpectedly: {err}")
            text = line.strip()
            if text.startswith("{"):
                return json.loads(text)
            if text:
                print(f"[pipe-diag] {text}", flush=True)

    def close(self):
        try:
            self.req({"cmd": "quit"})
        except Exception:
            pass
        try:
            self.proc.terminate()
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()


class ForegroundHuman:
    """Continuous foreground typist & mouse mover with queued no-activate clicks."""
    def __init__(self):
        self.pads = []
        self.procs = []
        for _ in range(2):
            h, p = launch(["notepad.exe"], "Notepad")
            self.pads.append(h)
            self.procs.append(p)
        for h in self.pads:
            gui.ShowWindow(h, 3)  # maximized
        time.sleep(0.45)
        activate(self.pads[0])
        self.expected = ["", ""]
        self.clicks = queue.Queue()
        self.stop_ev = threading.Event()
        self.ready_ev = threading.Event()
        self.events = []
        self.faults = []
        self.switches = []
        self.cursor_samples = 0
        self.click_results = []
        self.worker = None

    def start(self):
        start = time.monotonic()
        def ms():
            return round((time.monotonic() - start) * 1000)

        def run():
            cb_type = c.WINFUNCTYPE(None, c.c_void_p, c.c_uint, c.c_void_p, c.c_long, c.c_long, c.c_uint, c.c_uint)
            @cb_type
            def changed(_, event, h, obj, child, tid, tick):
                self.events.append([ms(), int(h or 0)])
                if h not in self.pads:
                    self.faults.append(["activation", ms(), int(h or 0), gui.GetWindowText(h) if h else ""])
            u.SetWinEventHook.restype = c.c_void_p
            hook = u.SetWinEventHook(3, 3, 0, changed, 0, 0, 0)
            try:
                assert hook
                j, last = 0, None
                while not self.stop_ev.is_set() or j < 320:
                    gui.PumpWaitingMessages()
                    if last and api.GetCursorPos() != last:
                        self.faults.append(["pointer", ms(), last, api.GetCursorPos()])
                    idx = (j // 80) % 2
                    h = self.pads[idx]
                    if j % 80 == 0:
                        activate(h)
                        self.switches.append([ms(), h])
                    if gui.GetForegroundWindow() != h:
                        self.faults.append(["foreground_lost", ms(), gui.GetForegroundWindow(), h])
                        break

                    # Process any requested real mouse click on the card/ribbon button
                    try:
                        tag, bx, by, done_ev = self.clicks.get_nowait()
                        api.SetCursorPos((bx, by))
                        time.sleep(0.015)
                        api.mouse_event(2, 0, 0, 0)
                        time.sleep(0.015)
                        api.mouse_event(4, 0, 0, 0)
                        time.sleep(0.03)
                        gui.PumpWaitingMessages()
                        fg_after = gui.GetForegroundWindow()
                        self.click_results.append({
                            "tag": tag, "at_ms": ms(), "point": [bx, by],
                            "fg_preserved": fg_after == h, "fg_after": int(fg_after), "expected_fg": int(h),
                        })
                        if fg_after != h:
                            self.faults.append(["click_stole_focus", tag, int(fg_after), int(h)])
                        done_ev.set()
                        last = None  # cursor intentionally moved by human
                    except queue.Empty:
                        pass

                    last = (130 + (j * 43) % 450, 225 + (j * 23) % 180)
                    api.SetCursorPos(last)
                    if j % 80 == 0:
                        api.mouse_event(2, 0, 0, 0)
                        api.mouse_event(4, 0, 0, 0)
                        time.sleep(0.025)
                        api.keybd_event(17, 0, 0, 0)
                        api.keybd_event(35, 0, 1, 0)
                        api.keybd_event(35, 0, 3, 0)
                        api.keybd_event(17, 0, 2, 0)
                        time.sleep(0.02)
                    ch = "abcdefghijklmnopqrstuvwx"[j % 24]
                    api.keybd_event(ord(ch.upper()), 0, 0, 0)
                    api.keybd_event(ord(ch.upper()), 0, 2, 0)
                    self.expected[idx] += ch
                    self.cursor_samples += 1
                    if api.GetCursorPos() != last:
                        self.faults.append(["pointer_after", j, last, api.GetCursorPos()])
                    j += 1
                    self.ready_ev.set()
                    time.sleep(0.018)
                time.sleep(0.15)
                gui.PumpWaitingMessages()
            except BaseException as e:
                self.faults.append(["exception", repr(e)])
            finally:
                self.ready_ev.set()
                u.UnhookWinEvent(c.c_void_p(hook))

        self.worker = threading.Thread(target=run, daemon=True)
        self.worker.start()
        assert self.ready_ev.wait(8), "human thread failed to start"

    def click_point(self, tag, x, y, timeout=5.0):
        ev = threading.Event()
        self.clicks.put((tag, int(x), int(y), ev))
        assert ev.wait(timeout), f"click {tag} timed out"
        return self.click_results[-1]

    def stop(self):
        self.stop_ev.set()
        self.worker.join(15)
        actual = [edit_text(h) for h in self.pads]
        lost = sum(
            abs(len(e) - len(a)) + sum(1 for x, y in zip(e, a) if x != y)
            for e, a in zip(self.expected, actual)
        )
        return {
            "ok": (not self.faults and not self.worker.is_alive() and actual == self.expected
                   and sum(map(len, self.expected)) >= 320 and len(self.events) >= 2),
            "typed_chars": sum(map(len, self.expected)),
            "exact_match": actual == self.expected,
            "lost_or_mismatched_chars": lost,
            "focus_events": len(self.events),
            "unexpected_focus_changes": sum(1 for f in self.faults if f[0] in ("activation", "click_stole_focus", "foreground_lost")),
            "cursor_samples": self.cursor_samples,
            "faults": self.faults[:20],
            "clicks": self.click_results,
        }

    def cleanup(self):
        for p in self.procs:
            try:
                p.terminate()
            except Exception:
                pass


def launch_protected_window():
    ps = (
        "Add-Type -AssemblyName System.Windows.Forms;"
        "Add-Type 'using System;using System.Runtime.InteropServices;"
        "public static class Prot{[DllImport(\"user32.dll\")]public static extern bool SetWindowDisplayAffinity(IntPtr h,uint f);}';"
        "$f=New-Object System.Windows.Forms.Form;"
        "$f.Text='ProtectedWindowFixture';$f.Width=360;$f.Height=240;"
        "$f.StartPosition='Manual';$f.Location=New-Object System.Drawing.Point(100,100);"
        "$f.Add_Shown({[Prot]::SetWindowDisplayAffinity($f.Handle,0x11)|Out-Null});"
        "[void]$f.ShowDialog()"
    )
    return launch(["powershell.exe", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", ps],
                  "ProtectedWindowFixture", pos=(100, 100, 360, 240))


def is_covered(target_hwnd, pads):
    l, t, r, b = gui.GetWindowRect(target_hwnd)
    pts = [(l + 8, t + 8), (r - 8, t + 8), (l + 8, b - 8), (r - 8, b - 8)]
    return all(u.GetAncestor(gui.WindowFromPoint(pt), 2) in pads for pt in pts)


def point_wp(x, y):
    return dict(x=x, y=y, ms=140, pause=30)


def measure_cold_start():
    """Measure real PowerShell Add-Type cold start of PinkieHalo.cs."""
    pipe = Pipe("cold")
    try:
        res = pipe.req({"cmd": "acquire", "owner": "cold-measure", "timeoutMs": 30000})
        return {"ok": bool(res.get("ok")), "cold_start_ms": res.get("ms"), "pid": res.get("state", {}).get("pid")}
    finally:
        pipe.close()


def run_pass1_production():
    """Pass 1: 100% unmodified production PinkieHalo.cs + WindowCapture.cs + Node stack."""
    print("=== Pass 1: Unmodified production acceptance ===", flush=True)
    report = {"ok": False, "steps": {}}
    bg_procs = []
    human = None
    pipe = None
    try:
        # Background target windows (placed under maximized foreground notepads)
        bg_pad, p1 = launch(["notepad.exe"], "Notepad", pos=(80, 90, 500, 380))
        bg_procs.append(p1)
        gui.SendMessage(edit_hwnd(bg_pad), 0x0C, 0, "InitialBg ")
        gui.SendMessage(edit_hwnd(bg_pad), 0xB1, 10, 10)
        bg_pid = proc.GetWindowThreadProcessId(bg_pad)[1]
        bg_target = {"pid": bg_pid, "window_id": bg_pad}

        board, p2 = launch(
            ["powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-File", "tools/pc-parallel/fixture.ps1"],
            "Drawing pad", pos=(120, 110, 520, 420),
        )
        bg_procs.append(p2)
        time.sleep(0.5)
        board_pid = proc.GetWindowThreadProcessId(board)[1]
        board_target = {"pid": board_pid, "window_id": board}

        prot_hwnd, p3 = launch_protected_window()
        bg_procs.append(p3)
        prot_pid = proc.GetWindowThreadProcessId(prot_hwnd)[1]
        prot_target = {"pid": prot_pid, "window_id": prot_hwnd}

        # Foreground simulated human owns two maximized notepads above all targets
        human = ForegroundHuman()
        human.start()
        time.sleep(0.3)

        assert is_covered(bg_pad, human.pads), "bg_pad not occluded"
        assert is_covered(board, human.pads), "board not occluded"

        pipe = Pipe("prod")
        acq = pipe.req({"cmd": "acquire", "owner": "cloud-wc", "timeoutMs": 30000})
        assert acq["ok"], f"acquire failed: {acq}"
        halo_pid = acq["state"]["pid"]
        assert halo_pid > 0 and acq["state"]["barrier"], f"missing pid/barrier: {acq}"

        # Step A: window_capture on occluded Notepad
        g = pipe.req({"cmd": "gate", "params": {"action": "window_capture", "arguments": bg_target}})
        assert g["ok"], f"gate window_capture failed: {g}"
        t_cap0 = time.monotonic()
        cap1 = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})
        cap1_ms = round((time.monotonic() - t_cap0) * 1000)
        assert cap1["ok"] and cap1["details"]["status"] in ("wgc", "print"), f"cap1 failed: {cap1}"
        assert cap1["contentTypes"] == ["text"], f"image leaked in tool content: {cap1}"

        card_hwnd = wait_for(lambda: find_halo_windows(halo_pid)[0], timeout=6.0)
        assert card_hwnd, "card window not created"
        card_rect = gui.GetWindowRect(card_hwnd)
        work_rect, mon_rect = monitor_work_area(card_hwnd)
        in_work = (card_rect[0] >= work_rect[0] and card_rect[1] >= work_rect[1]
                   and card_rect[2] <= work_rect[2] and card_rect[3] <= work_rect[3])
        ex_style = gui.GetWindowLong(card_hwnd, con.GWL_EXSTYLE)
        no_activate = bool(ex_style & 0x08000000)
        aff_ok, aff_val = display_affinity(card_hwnd)

        # Verify card is excluded from desktop capture (WDA_EXCLUDEFROMCAPTURE = 0x11)
        # Take desktop grab at card_rect: since foreground Notepad is maximized white client area
        # under the card, desktop grab must NOT contain Pinkie plum (51,34,57) pixels!
        desk_shot = ImageGrab.grab(bbox=card_rect)
        desk_rgb = desk_shot.convert("RGB")
        plum_hits = sum(
            1 for px in desk_rgb.getdata()
            if abs(px[0] - 51) <= 6 and abs(px[1] - 34) <= 6 and abs(px[2] - 57) <= 6
        )
        assert aff_ok and aff_val == 0x11, f"expected WDA_EXCLUDEFROMCAPTURE 0x11, got ok={aff_ok} val={aff_val}"
        assert plum_hits == 0, f"card leaked into desktop capture: {plum_hits} plum pixels"
        assert in_work and no_activate, f"card geometry/style invalid: rect={card_rect} work={work_rect} ex={hex(ex_style)}"

        report["steps"]["appear"] = {
            "ok": True, "capture_status": cap1["details"]["status"], "first_capture_ms": cap1_ms,
            "card_rect": list(card_rect), "work_rect": list(work_rect), "monitor_rect": list(mon_rect),
            "within_work_area": in_work, "no_activate": no_activate,
            "display_affinity_hex": hex(aff_val), "desktop_capture_plum_leak_px": plum_hits,
            "occluded": is_covered(bg_pad, human.pads),
        }

        # Step B: Real background typing + receipt + resize on occluded Notepad
        secret_text = "PrivateSecret987"
        view1 = pipe.req({"cmd": "tool", "params": {
            "action": "window_path_view",
            "arguments": {**bg_target, "window_title": gui.GetWindowText(bg_pad)},
        }})
        assert view1["ok"], f"view1 failed: {view1}"
        wpath1 = pipe.req({"cmd": "tool", "params": {
            "action": "window_path",
            "arguments": {
                "capture_id": view1["details"]["capture_id"],
                "path": [point_wp(30, 50)],
                "input": {"kind": "text", "text": secret_text},
            },
        }})
        assert wpath1["ok"] and secret_text in edit_text(bg_pad), f"wpath1 failed: {wpath1}"

        # Also exercise Ctrl+W receipt code on card
        pipe.req({"cmd": "receipt", "target": bg_target, "tool": "hotkey", "result": {"text": "Pressed Ctrl+W"}})

        # Resize occluded Notepad to verify WGC/PrintWindow survives resize
        x0, y0, r0, b0 = gui.GetWindowRect(bg_pad)
        view_r = pipe.req({"cmd": "tool", "params": {
            "action": "window_path_view",
            "arguments": {**bg_target, "window_title": gui.GetWindowText(bg_pad)},
        }})
        assert view_r["ok"], f"view_r failed: {view_r}"
        resize_res = pipe.req({"cmd": "tool", "params": {
            "action": "window_path",
            "arguments": {
                "capture_id": view_r["details"]["capture_id"],
                "path": [point_wp(40, 40), point_wp(60, 60)],
                "control": {"window": True, "pattern": "resize", "value": (r0 - x0) + 24, "second": (b0 - y0) + 24},
            },
        }})
        assert resize_res["ok"], f"resize failed: {resize_res}"
        cap_after_resize = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})
        assert cap_after_resize["ok"], f"capture after resize failed: {cap_after_resize}"

        # Verify secret text NEVER crossed the halo pipe!
        s_log = pipe.req({"cmd": "stdinLog"})
        leaked_secret = any(secret_text in line for line in s_log["lines"])
        has_typing = any(line.endswith(" typing") for line in s_log["lines"])
        has_ctrlw = any(line.endswith(" ctrlw") for line in s_log["lines"])
        assert not leaked_secret and has_typing and has_ctrlw, f"pipe check failed: {s_log['lines']}"

        report["steps"]["receipt_and_resize"] = {
            "ok": True, "secret_leaked_to_pipe": leaked_secret,
            "typing_receipt_sent": has_typing, "ctrlw_receipt_sent": has_ctrlw,
            "capture_after_resize": cap_after_resize["details"]["status"],
        }

        # Step C: Switch to occluded WinForms canvas, update repeatedly & measure CPU/memory
        cap_board = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": board_target}})
        assert cap_board["ok"] and cap_board["details"]["status"] in ("wgc", "print"), f"cap_board failed: {cap_board}"
        card_hwnd = wait_for(lambda: find_halo_windows(halo_pid)[0], timeout=6.0)
        assert card_hwnd, "card window missing after retarget to Drawing pad"

        stats_before = proc_stats(halo_pid)
        t_perf0 = time.monotonic()
        for step_i in range(4):
            vb = pipe.req({"cmd": "tool", "params": {
                "action": "window_path_view",
                "arguments": {**board_target, "window_title": "Drawing pad"},
            }})
            assert vb["ok"], f"vb {step_i} failed: {vb}"
            yy = 95 + step_i * 34
            rb = pipe.req({"cmd": "tool", "params": {
                "action": "window_path",
                "arguments": {
                    "capture_id": vb["details"]["capture_id"],
                    "path": [point_wp(60, yy)],
                    "input": {"kind": "click"},
                    "expect": {"x": 60, "y": yy, "color": "#008000", "tolerance": 0},
                },
            }})
            assert rb["ok"], f"canvas click {step_i} failed: {rb}"
        time.sleep(1.5)
        perf_wall = time.monotonic() - t_perf0
        stats_after = proc_stats(halo_pid)
        cpu_cores = os.cpu_count() or 1
        cpu_one_core_pct = round(100.0 * (stats_after["cpu_sec"] - stats_before["cpu_sec"]) / max(perf_wall, 0.1), 2)
        cpu_total_pct = round(cpu_one_core_pct / cpu_cores, 2)
        report["steps"]["perf_prod"] = {
            "ok": True,
            "capture_status": cap_board["details"]["status"],
            "window_sec": round(perf_wall, 2),
            "cpu_one_core_pct": cpu_one_core_pct,
            "cpu_total_pct": cpu_total_pct,
            "cpu_cores": cpu_cores,
            "working_set_mb": stats_after["working_set_mb"],
            "private_mb": stats_after["private_mb"],
            "peak_ws_mb": stats_after["peak_ws_mb"],
        }

        # Step D: Real human click on "暂停" + ZERO input emitted after pause
        # First prepare valid pre-pause views so we can prove BOTH Node gate
        # AND the OS kernel EventWaitHandle barrier reject post-pause execution!
        view_pre = pipe.req({"cmd": "tool", "params": {
            "action": "window_path_view",
            "arguments": {**bg_target, "window_title": gui.GetWindowText(bg_pad)},
        }})
        assert view_pre["ok"], f"view_pre failed: {view_pre}"
        direct_view_run = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-File", "services/mode-architecture/path-drag.ps1"],
            input=json.dumps({"view": True, "source": {**bg_target, "window_title": gui.GetWindowText(bg_pad)}}),
            capture_output=True, text=True, check=True, timeout=20,
        )
        direct_view = json.loads(direct_view_run.stdout.strip().splitlines()[-1])
        text_before_pause = edit_text(bg_pad)
        old_barrier = pipe.req({"cmd": "state"})["state"]["barrier"]

        pause_pt = card_button_point(card_hwnd, 0)
        click_pause = human.click_point("pause", *pause_pt)
        assert click_pause["fg_preserved"], f"pause click stole focus: {click_pause}"
        assert wait_for(lambda: pipe.req({"cmd": "state"})["state"]["paused"], timeout=4.0), "did not pause"

        # Try 3 ways to emit input after pause — ALL must be blocked!
        gate_paused = pipe.req({"cmd": "gate", "params": {"action": "click", "arguments": bg_target}})
        assert not gate_paused["ok"] and "暂停" in (gate_paused.get("reason") or ""), f"gate allowed after pause: {gate_paused}"
        wpath_paused = pipe.req({"cmd": "tool", "params": {
            "action": "window_path",
            "arguments": {
                "capture_id": view_pre["details"]["capture_id"],
                "path": [point_wp(30, 50)],
                "input": {"kind": "text", "text": "MUST_NOT_TYPE_1"},
            },
        }})
        assert wpath_paused["isError"], f"window_path ran after pause: {wpath_paused}"

        # Also invoke path-drag.ps1 directly with the signaled kernel EventWaitHandle barrier!
        direct_q = {
            "source": {**bg_target, "window_title": gui.GetWindowText(bg_pad),
                       "digest": direct_view["digest"],
                       "width": direct_view["width"], "height": direct_view["height"],
                       "left": direct_view["left"], "top": direct_view["top"]},
            "path": [point_wp(30, 50)],
            "operation": "text", "content": "MUST_NOT_TYPE_2",
            "keys": [], "deadline": int(time.time() * 1000) + 10000,
            "barrier": old_barrier,
        }
        direct_run = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-File", "services/mode-architecture/path-drag.ps1"],
            input=json.dumps(direct_q), capture_output=True, text=True, timeout=20,
        )
        direct_out = json.loads(direct_run.stdout.strip().splitlines()[-1])
        assert not direct_out.get("sent") and direct_out.get("reason") == "cancelled", f"kernel barrier failed: {direct_out}"
        assert edit_text(bg_pad) == text_before_pause, "background text mutated after pause!"

        report["steps"]["pause"] = {
            "ok": True, "click": click_pause,
            "gate_blocked": not gate_paused["ok"],
            "tool_blocked": wpath_paused["isError"],
            "kernel_barrier_blocked": (not direct_out.get("sent") and direct_out.get("reason") == "cancelled"),
            "post_pause_text_unchanged": edit_text(bg_pad) == text_before_pause,
        }

        # Step E: Real human click on "接管" -> phone take blocked & ribbon resume blocked -> click "放回"
        take_pt = card_button_point(card_hwnd, 1)
        click_take = human.click_point("take", *take_pt)
        assert click_take["fg_preserved"], f"take click stole focus: {click_take}"
        assert wait_for(lambda: pipe.req({"cmd": "state"})["state"]["taken"], timeout=4.0), "did not enter taken"

        phone_try = pipe.req({"cmd": "phoneControl", "params": {"action": "take"}})
        assert not phone_try["ok"] and "本机" in phone_try.get("error", ""), f"phone take not blocked: {phone_try}"

        # Clicking top ribbon "继续" button while taken MUST NOT resume!
        _, ribbon_btn = find_halo_windows(halo_pid)
        ribbon_click = None
        if ribbon_btn:
            rl, rt, rr, rb = gui.GetWindowRect(ribbon_btn)
            ribbon_click = human.click_point("ribbon_resume_while_taken", (rl + rr) // 2, (rt + rb) // 2)
            time.sleep(0.25)
            st_still = pipe.req({"cmd": "state"})["state"]
            assert st_still["paused"] and st_still["taken"], f"ribbon resumed during takeover: {st_still}"

        # Click "放回" (index 2)
        back_pt = card_button_point(card_hwnd, 2)
        click_back = human.click_point("back", *back_pt)
        assert click_back["fg_preserved"], f"back click stole focus: {click_back}"
        assert wait_for(lambda: not pipe.req({"cmd": "state"})["state"]["paused"], timeout=4.0), "did not hand back"
        st_after = pipe.req({"cmd": "state"})["state"]
        assert not st_after["taken"] and st_after["barrier"] and st_after["barrier"] != old_barrier, f"barrier did not rotate: {st_after}"
        assert wait_for(lambda: not gui.IsWindow(card_hwnd), timeout=3.0), "card did not close on hand-back"

        # After hand-back, write without fresh read must be blocked!
        gate_stale = pipe.req({"cmd": "gate", "params": {"action": "click", "arguments": bg_target}})
        assert not gate_stale["ok"] and "重新查看" in (gate_stale.get("reason") or ""), f"stale write not blocked: {gate_stale}"

        report["steps"]["takeover_and_return"] = {
            "ok": True, "click_take": click_take, "phone_blocked": not phone_try["ok"],
            "ribbon_resume_ignored": True, "ribbon_click": ribbon_click,
            "click_back": click_back, "barrier_rotated": st_after["barrier"] != old_barrier,
            "card_closed_on_back": not gui.IsWindow(card_hwnd),
            "fresh_read_required": not gate_stale["ok"],
        }

        # Step F: Re-acquire & test minimized, protected, closed states (NO stale frames!)
        assert pipe.req({"cmd": "acquire", "owner": "cloud-wc-2", "timeoutMs": 15000})["ok"]
        cap_back = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})
        assert cap_back["ok"], f"re-capture failed: {cap_back}"

        # Minimized (SW_SHOWMINNOACTIVE=7 minimizes occluded window without touching foreground!)
        gui.ShowWindow(bg_pad, 7)
        time.sleep(0.25)
        cap_min = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})
        assert cap_min["isError"] and cap_min["details"]["status"] == "minimized", f"minimized failed: {cap_min}"

        # Restore without activating
        gui.ShowWindow(bg_pad, con.SW_SHOWNOACTIVATE)
        time.sleep(0.25)
        cap_restored = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})
        assert cap_restored["ok"], f"restore capture failed: {cap_restored}"

        # Protected window
        cap_prot = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": prot_target}})
        assert cap_prot["isError"] and cap_prot["details"]["status"] == "protected", f"protected failed: {cap_prot}"

        # Closed window
        p1.terminate()
        p1.wait(timeout=5)
        time.sleep(0.25)
        cap_closed = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})
        assert cap_closed["isError"] and cap_closed["details"]["status"] == "closed", f"closed failed: {cap_closed}"

        report["steps"]["error_states"] = {
            "ok": True,
            "recapture_after_back": cap_back["details"]["status"],
            "minimized": cap_min["details"]["status"],
            "restored": cap_restored["details"]["status"],
            "protected": cap_prot["details"]["status"],
            "closed": cap_closed["details"]["status"],
        }

        # Step G: Stop foreground human and verify 0 chars lost & 0 unexpected focus changes
        fg_summary = human.stop()
        report["foreground"] = fg_summary
        assert fg_summary["ok"], f"foreground verification failed: {fg_summary}"
        report["ok"] = True
        print("Pass 1 PASSED:", json.dumps(report["steps"], ensure_ascii=False), flush=True)
    finally:
        if pipe:
            pipe.close()
        if human:
            human.cleanup()
        for p in bg_procs:
            try:
                p.terminate()
            except Exception:
                pass
    return report


def run_pass2_visual_and_fps():
    """Pass 2: Visual screenshots, walkthrough video, true capture FPS & pixel-change proof."""
    print("=== Pass 2: Visual evidence, FPS & walkthrough recording ===", flush=True)
    report = {"ok": False}
    bg_procs = []
    human = None
    pipe = None
    recorder = None
    rec_frames = []
    rec_stop = threading.Event()
    try:
        bg_pad, p1 = launch(["notepad.exe"], "Notepad", pos=(80, 90, 500, 380))
        bg_procs.append(p1)
        gui.SendMessage(edit_hwnd(bg_pad), 0x0C, 0, "Window Card Live Preview\r\n")
        gui.SendMessage(edit_hwnd(bg_pad), 0xB1, 26, 26)
        bg_target = {"pid": proc.GetWindowThreadProcessId(bg_pad)[1], "window_id": bg_pad}

        board, p2 = launch(
            ["powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-File", "tools/pc-parallel/fixture.ps1"],
            "Drawing pad", pos=(120, 110, 520, 420),
        )
        bg_procs.append(p2)
        time.sleep(0.5)
        board_target = {"pid": proc.GetWindowThreadProcessId(board)[1], "window_id": board}

        prot_hwnd, p3 = launch_protected_window()
        bg_procs.append(p3)
        prot_target = {"pid": proc.GetWindowThreadProcessId(prot_hwnd)[1], "window_id": prot_hwnd}

        human = ForegroundHuman()
        human.start()
        time.sleep(0.25)

        # Record walkthrough frames at ~4 FPS into proof/video-frames (encoded to MP4 via ffmpeg if available)
        frames_dir = PROOF / "_rec_frames"
        frames_dir.mkdir(exist_ok=True)
        def record_loop():
            idx = 0
            while not rec_stop.is_set() and idx < 120:
                try:
                    img = ImageGrab.grab()
                    out = frames_dir / f"f{idx:04d}.png"
                    img.save(out)
                    rec_frames.append(out)
                    idx += 1
                except Exception:
                    pass
                time.sleep(0.25)
        recorder = threading.Thread(target=record_loop, daemon=True)
        recorder.start()

        pipe = Pipe("visual")
        acq = pipe.req({"cmd": "acquire", "owner": "visual-wc", "timeoutMs": 30000})
        assert acq["ok"], acq
        halo_pid = acq["state"]["pid"]

        # 1. Occluded Notepad live + typing receipt
        c1 = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})
        assert c1["ok"], c1
        card_hwnd = wait_for(lambda: find_halo_windows(halo_pid)[0], timeout=6.0)
        assert card_hwnd
        time.sleep(0.4)
        v1 = pipe.req({"cmd": "tool", "params": {
            "action": "window_path_view", "arguments": {**bg_target, "window_title": gui.GetWindowText(bg_pad)},
        }})
        pipe.req({"cmd": "tool", "params": {
            "action": "window_path",
            "arguments": {"capture_id": v1["details"]["capture_id"], "path": [point_wp(30, 50)],
                          "input": {"kind": "text", "text": "Typing occluded..."}},
        }})
        time.sleep(0.35)
        ImageGrab.grab().save(SHOTS / "01-card-live-typing.png")
        ImageGrab.grab(bbox=gui.GetWindowRect(card_hwnd)).save(SHOTS / "01-card-crop-typing.png")

        # 2. Receipt "已按下 Ctrl+W"
        pipe.req({"cmd": "receipt", "target": bg_target, "tool": "hotkey", "result": {"text": "Pressed Ctrl+W"}})
        time.sleep(0.25)
        ImageGrab.grab().save(SHOTS / "02-card-receipt-ctrlw.png")
        ImageGrab.grab(bbox=gui.GetWindowRect(card_hwnd)).save(SHOTS / "02-card-crop-ctrlw.png")

        # 3. Occluded Drawing Pad live updates + true capture FPS & pixel-change check!
        c_board = pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": board_target}})
        assert c_board["ok"], c_board
        card_hwnd = wait_for(lambda: find_halo_windows(halo_pid)[0], timeout=6.0)
        assert card_hwnd, "visual card window missing after retarget to Drawing pad"
        time.sleep(0.35)
        ImageGrab.grab().save(SHOTS / "03-card-canvas-before.png")
        crop_before = ImageGrab.grab(bbox=gui.GetWindowRect(card_hwnd))
        crop_before.save(SHOTS / "03-card-crop-canvas-before.png")

        # Drive continuous visual changes on occluded board for ~3.0s to measure active capture FPS
        ev_start_count = len(pipe.req({"cmd": "state"})["state"]["frameEvents"])
        t_fps0 = time.monotonic()
        for k in range(5):
            vb = pipe.req({"cmd": "tool", "params": {
                "action": "window_path_view", "arguments": {**board_target, "window_title": "Drawing pad"},
            }})
            yy = 90 + k * 40
            pipe.req({"cmd": "tool", "params": {
                "action": "window_path",
                "arguments": {
                    "capture_id": vb["details"]["capture_id"],
                    "path": [point_wp(90, yy), point_wp(200, yy + 10), point_wp(320, yy)],
                    "expect": {"x": 200, "y": yy + 10, "color": "#000080", "tolerance": 0},
                },
            }})
        time.sleep(0.4)
        fps_wall = time.monotonic() - t_fps0
        frame_events = pipe.req({"cmd": "state"})["state"]["frameEvents"][ev_start_count:]
        digests = [e["line"].split()[-1] for e in frame_events]
        unique_digests = len(set(digests))
        # Compute FPS from frame timestamps if >=2 frames, else count / wall
        frame_times = [int(e["line"].split()[1]) for e in frame_events]
        if len(frame_times) >= 2 and frame_times[-1] > frame_times[0]:
            measured_fps = round((len(frame_times) - 1) * 1000.0 / (frame_times[-1] - frame_times[0]), 2)
        else:
            measured_fps = round(len(frame_times) / max(fps_wall, 0.1), 2)

        ImageGrab.grab().save(SHOTS / "04-card-canvas-after.png")
        crop_after = ImageGrab.grab(bbox=gui.GetWindowRect(card_hwnd))
        crop_after.save(SHOTS / "04-card-crop-canvas-after.png")
        diff_bbox = ImageChops.difference(crop_before.convert("RGB"), crop_after.convert("RGB")).getbbox()
        assert diff_bbox is not None and unique_digests >= 2, f"thumbnail did not update: digests={unique_digests} diff={diff_bbox}"

        # 4. Pause -> Takeover -> Return visual states
        human.click_point("v_pause", *card_button_point(card_hwnd, 0))
        assert wait_for(lambda: pipe.req({"cmd": "state"})["state"]["paused"], timeout=4.0)
        time.sleep(0.3)
        ImageGrab.grab().save(SHOTS / "05-card-paused.png")
        ImageGrab.grab(bbox=gui.GetWindowRect(card_hwnd)).save(SHOTS / "05-card-crop-paused.png")

        human.click_point("v_take", *card_button_point(card_hwnd, 1))
        assert wait_for(lambda: pipe.req({"cmd": "state"})["state"]["taken"], timeout=4.0)
        time.sleep(0.3)
        ImageGrab.grab().save(SHOTS / "06-card-taken.png")
        ImageGrab.grab(bbox=gui.GetWindowRect(card_hwnd)).save(SHOTS / "06-card-crop-taken.png")

        human.click_point("v_back", *card_button_point(card_hwnd, 2))
        assert wait_for(lambda: not gui.IsWindow(card_hwnd), timeout=4.0)
        time.sleep(0.3)
        ImageGrab.grab().save(SHOTS / "07-card-returned.png")

        # 5. Minimized, Protected, Closed visual states
        assert pipe.req({"cmd": "acquire", "owner": "visual-wc-2", "timeoutMs": 15000})["ok"]
        assert pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})["ok"]
        card2 = wait_for(lambda: find_halo_windows(halo_pid)[0], timeout=6.0)
        assert card2

        gui.ShowWindow(bg_pad, 7)
        time.sleep(0.35)
        ImageGrab.grab(bbox=gui.GetWindowRect(card2)).save(SHOTS / "08-card-crop-minimized.png")

        pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": prot_target}})
        time.sleep(0.35)
        card3 = wait_for(lambda: find_halo_windows(halo_pid)[0], timeout=4.0)
        if card3:
            ImageGrab.grab(bbox=gui.GetWindowRect(card3)).save(SHOTS / "09-card-crop-protected.png")

        p1.terminate()
        p1.wait(timeout=5)
        pipe.req({"cmd": "tool", "params": {"action": "window_capture", "arguments": bg_target}})
        time.sleep(0.35)
        card4 = wait_for(lambda: find_halo_windows(halo_pid)[0], timeout=4.0)
        if card4:
            ImageGrab.grab(bbox=gui.GetWindowRect(card4)).save(SHOTS / "10-card-crop-closed.png")

        rec_stop.set()
        recorder.join(5)
        fg_visual = human.stop()
        assert fg_visual["ok"], f"pass2 foreground failed: {fg_visual}"

        # Encode walkthrough MP4 (or GIF fallback) from recorded frames, then remove raw frames dir
        video_file = None
        ffmpeg = shutil.which("ffmpeg")
        if ffmpeg and rec_frames:
            mp4 = PROOF / "walkthrough.mp4"
            enc = subprocess.run(
                [ffmpeg, "-y", "-framerate", "4", "-i", str(frames_dir / "f%04d.png"),
                 "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(mp4)],
                capture_output=True, text=True, timeout=60,
            )
            if enc.returncode == 0 and mp4.exists():
                video_file = mp4.name
        if not video_file and rec_frames:
            gif = PROOF / "walkthrough.gif"
            imgs = [Image.open(p).resize((640, 360)) for p in rec_frames[::2]]
            imgs[0].save(gif, save_all=True, append_images=imgs[1:], duration=400, loop=0)
            for im in imgs:
                im.close()
            video_file = gif.name
        shutil.rmtree(frames_dir, ignore_errors=True)

        report = {
            "ok": True,
            "capture_status": c_board["details"]["status"],
            "active_frame_events": len(frame_events),
            "unique_thumbnail_digests": unique_digests,
            "measured_fps": measured_fps,
            "canvas_thumbnail_changed": diff_bbox is not None,
            "recorded_frames": len(rec_frames),
            "video": video_file,
            "foreground": fg_visual,
            "shots": sorted(p.name for p in SHOTS.glob("*.png")),
        }
        print("Pass 2 PASSED:", json.dumps({k: v for k, v in report.items() if k != "foreground"}, ensure_ascii=False), flush=True)
    finally:
        rec_stop.set()
        if recorder:
            recorder.join(3)
        if pipe:
            pipe.close()
        if human:
            human.cleanup()
        for p in bg_procs:
            try:
                p.terminate()
            except Exception:
                pass
    return report


def run_dpi_geometry_render():
    """Render card at 100%, 150%, 200% DPI and verify multi-monitor taskbar-safe placement."""
    ps = r"""
$ErrorActionPreference='Stop'
$env:PINKIE_HALO=(Resolve-Path 'services/mode-architecture').Path
$src=[IO.File]::ReadAllText((Join-Path $env:PINKIE_HALO 'PinkieHalo.cs'))
$probe=@'
    public static string RenderDpiProof(string outDir) {
        var rows=new System.Collections.Generic.List<string>();
        var hud=new PinkieHalo();
        hud.currentCard=new CardTarget{name="notepad",pid=1,hwnd=IntPtr.Zero,since=0};
        hud.lastAction="ctrlw";
        var sample=new Bitmap(480,300,PixelFormat.Format32bppRgb);
        using(var g=Graphics.FromImage(sample)) {
            g.Clear(Color.White);
            g.FillRectangle(Brushes.SteelBlue,20,20,440,56);
            g.FillRectangle(Brushes.ForestGreen,20,96,200,160);
            g.FillRectangle(Brushes.Orange,240,96,220,160);
        }
        hud.shownCard=new CardFrame{image=sample,status="wgc",at=0};
        foreach(var dpi in new[]{1f,1.5f,2f}) {
            foreach(var work in new[]{
                new Rectangle(-2560,0,2560,1392),
                new Rectangle(0,0,1920,1032),
                new Rectangle(0,48,1920,1032),
                new Rectangle(80,0,1840,1080),
                new Rectangle(1920,0,1920,1032)
            }) {
                var r=CardPlacement(work,dpi);
                if(!work.Contains(r))throw new Exception("outside work area");
                rows.Add(string.Format(System.Globalization.CultureInfo.InvariantCulture,
                    "{{\"dpi\":{0},\"work\":[{1},{2},{3},{4}],\"card\":[{5},{6},{7},{8}]}}",
                    dpi,work.X,work.Y,work.Width,work.Height,r.X,r.Y,r.Width,r.Height));
            }
            hud.cardBounds=CardPlacement(new Rectangle(0,0,1920,1032),dpi);
            using(var bmp=hud.CardArt())
                bmp.Save(System.IO.Path.Combine(outDir,"dpi-"+((int)(dpi*100))+".png"),ImageFormat.Png);
        }
        hud.shownCard.Dispose();
        return "["+string.Join(",",rows)+"]";
    }
'@
Add-Type -TypeDefinition ($src.Substring(0,$src.LastIndexOf('}'))+$probe+'}') -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml
[PinkieHalo]::RenderDpiProof((Resolve-Path 'proof/shots').Path)
"""
    res = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps],
                         capture_output=True, text=True, check=True, timeout=60)
    rows = json.loads(res.stdout.strip().splitlines()[-1])
    return {"ok": len(rows) == 15, "cases": rows}


def main():
    cold = measure_cold_start()
    print("Cold start:", cold, flush=True)
    dpi = run_dpi_geometry_render()
    print("DPI/multi-monitor geometry cases:", len(dpi["cases"]), flush=True)
    pass1 = run_pass1_production()
    pass2 = run_pass2_visual_and_fps()

    summary = {
        "ok": bool(cold["ok"] and dpi["ok"] and pass1["ok"] and pass2["ok"]),
        "run_id": os.getenv("GITHUB_RUN_ID", ""),
        "sha": os.getenv("GITHUB_SHA", ""),
        "cold_start": cold,
        "dpi_geometry": dpi,
        "pass1_production": pass1,
        "pass2_visual": pass2,
    }
    (PROOF / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print("FINAL SUMMARY ok=", summary["ok"], flush=True)
    if not summary["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
