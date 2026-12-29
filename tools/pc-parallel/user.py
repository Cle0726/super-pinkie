"""Only the disposable GitHub desktop may synthesize foreground input."""
import ctypes as c
import json
import os
from pathlib import Path
import subprocess
import threading
import time

if not (os.name == "nt" and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted"
        and os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("GITHUB_REF") == "refs/heads/feat/pc-parallel-io"):
    raise SystemExit("Hosted Windows branch only")

import win32api as api
import win32gui as gui
import win32process as proc
from PIL import ImageGrab

u = c.windll.user32
u.SetProcessDPIAware()
proof = Path("proof") / os.getenv("IO_SUITE", "")
proof.mkdir(parents=True, exist_ok=True)


def windows():
    found = []
    gui.EnumWindows(lambda h, _: found.append(h) if gui.IsWindowVisible(h) else None, None)
    return found


def launch(command, name):
    old = set(windows())
    p = subprocess.Popen(command)
    for attempt in range(100):
        if name == "Notepad" and attempt in (20, 50) and p.poll() is not None:
            p = subprocess.Popen(command)
        time.sleep(.12)
        for h in windows():
            if h not in old and (gui.GetClassName(h) == name or gui.GetWindowText(h) == name):
                gui.ShowWindow(h, 9)
                gui.MoveWindow(h, 60, 65, 520, 410, True)
                return h
    raise RuntimeError((name, p.poll()))


def edit(h):
    child = gui.FindWindowEx(h, 0, "Edit", None)
    assert child
    return child


def text(h):
    buf = c.create_unicode_buffer(65536)
    u.SendMessageW(edit(h), 13, len(buf), buf)
    return buf.value


def activate(h):
    # The test owns both maximized windows. Use the runner's foreground permission.
    if gui.GetForegroundWindow() != h:
        api.keybd_event(18, 0, 0, 0)
        api.keybd_event(18, 0, 2, 0)
        gui.SetForegroundWindow(h)
        time.sleep(.04)
    assert gui.GetForegroundWindow() == h


class Person:
    def __init__(self):
        self.pads = [launch(["notepad.exe"], "Notepad") for _ in range(2)]
        for h in self.pads:
            gui.ShowWindow(h, 3)
        time.sleep(.45)
        activate(self.pads[0])
        self.expected = ["", ""]

    def round(self, i, work):
        ready, stop = threading.Event(), threading.Event()
        events, faults, path, changes = [], [], [], []
        start = time.monotonic()
        def ms():
            return round((time.monotonic()-start)*1000)
        def simulate():
            callback = c.WINFUNCTYPE(None, c.c_void_p, c.c_uint, c.c_void_p, c.c_long, c.c_long, c.c_uint, c.c_uint)
            @callback
            def changed(_, event, h, obj, child, tid, tick):
                events.append([ms(), h])
                if h not in self.pads:
                    faults.append(["activation", h])
            u.SetWinEventHook.restype = c.c_void_p
            hook = u.SetWinEventHook(3, 3, 0, changed, 0, 0, 0)
            try:
                assert hook
                j, last = 0, None
                while not stop.is_set() or j < 240:
                    gui.PumpWaitingMessages()
                    if last and api.GetCursorPos() != last:
                        faults.append(["pointer", ms(), last, api.GetCursorPos()])
                    idx = (j//80) % 2
                    h = self.pads[idx]
                    if j % 80 == 0:
                        activate(h)
                        changes.append([ms(), h])
                    if gui.GetForegroundWindow() != h:
                        raise RuntimeError("unexpected foreground")
                    last = (130+(j*43)%450, 225+(j*23)%180)
                    api.SetCursorPos(last)
                    if j % 80 == 0:
                        api.mouse_event(2, 0, 0)
                        api.mouse_event(4, 0, 0)
                        time.sleep(.025)
                        # Clicking inside the document moves the caret. Append via
                        # the same physical keyboard as the simulated typist.
                        api.keybd_event(17, 0, 0, 0)
                        api.keybd_event(35, 0, 1, 0)
                        api.keybd_event(35, 0, 3, 0)
                        api.keybd_event(17, 0, 2, 0)
                        time.sleep(.02)
                    ch = "abcdefghijklmnopqrstuvwx"[j%24]
                    api.keybd_event(ord(ch.upper()), 0, 0, 0)
                    api.keybd_event(ord(ch.upper()), 0, 2, 0)
                    self.expected[idx] += ch
                    path.append([ms(), *api.GetCursorPos()])
                    if tuple(path[-1][1:]) != last:
                        faults.append(["pointer", j])
                    j += 1
                    ready.set()
                    time.sleep(.018)
                time.sleep(.12)
                gui.PumpWaitingMessages()
            except BaseException as e:
                faults.append([repr(e)])
            finally:
                ready.set()
                u.UnhookWinEvent(c.c_void_p(hook))
        start_lengths = list(map(len, self.expected))
        worker = threading.Thread(target=simulate, daemon=True)
        worker.start()
        ready.wait(5)
        rows = []
        try:
            work(rows)
        finally:
            stop.set()
            worker.join(12)
            actual = [text(h) for h in self.pads]
            count = sum(map(len, self.expected))-sum(start_lengths)
            ok = (not faults and not worker.is_alive() and actual == self.expected and count >= 200
                  and len(events) >= 2 and len(changes) >= 3 and len(rows)>0 and all(r["ok"] for r in rows))
            report = dict(ok=ok, ms=ms(), events=events, faults=faults, pads=self.pads, switches=changes,
                          typed=count, expected=self.expected, actual=actual, cursor=path, tasks=rows)
            (proof/f"round-{i}.json").write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
            ImageGrab.grab().save(proof/f"user-{i}.png")
            print(i, count, len(events), faults[:2], actual == self.expected, [(r["name"],r["ok"]) for r in rows], flush=True)
        return ok
