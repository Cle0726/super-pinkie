"""Observe native maximize message order on a disposable Actions desktop only."""
import ctypes
import json
import os
from pathlib import Path
import time

if os.name != 'nt' or os.environ.get('GITHUB_ACTIONS') != 'true':
    raise SystemExit('Only run on a disposable Windows GitHub Actions runner')
import win32api
import win32con
import win32gui

class WindowPos(ctypes.Structure):
    _fields_ = [('hwnd', ctypes.c_void_p), ('insert_after', ctypes.c_void_p),
                ('x', ctypes.c_int), ('y', ctypes.c_int),
                ('cx', ctypes.c_int), ('cy', ctypes.c_int), ('flags', ctypes.c_uint)]

messages = {win32con.WM_WINDOWPOSCHANGING: 'changing', win32con.WM_WINDOWPOSCHANGED: 'changed',
            win32con.WM_SIZE: 'size', win32con.WM_GETMINMAXINFO: 'minmax',
            win32con.WM_SYSCOMMAND: 'syscommand'}
user32 = ctypes.windll.user32
user32.IsZoomed.argtypes = [ctypes.c_void_p]
user32.IsZoomed.restype = ctypes.c_int
phase = None
records = []

def wndproc(hwnd, msg, wp, lp):
    if phase is not None and msg in messages:
        item = {'phase': phase, 'message': messages[msg], 'zoomed': bool(user32.IsZoomed(hwnd)),
                'style_maximized': bool(win32gui.GetWindowLong(hwnd, win32con.GWL_STYLE) & win32con.WS_MAXIMIZE)}
        if msg in (win32con.WM_SIZE, win32con.WM_SYSCOMMAND):
            item['kind'] = int(wp)
        if msg in (win32con.WM_WINDOWPOSCHANGING, win32con.WM_WINDOWPOSCHANGED):
            pos = ctypes.cast(lp, ctypes.POINTER(WindowPos)).contents
            item.update(width=pos.cx, height=pos.cy, flags=pos.flags)
        records.append(item)
    return win32gui.DefWindowProc(hwnd, msg, wp, lp)

klass = win32gui.WNDCLASS()
klass.hInstance = win32api.GetModuleHandle(None)
klass.lpszClassName = 'PinkieIsolatedMaximizeMessageProbe'
klass.lpfnWndProc = wndproc
atom = win32gui.RegisterClass(klass)
hwnd = None
try:
    hwnd = win32gui.CreateWindowEx(0, klass.lpszClassName, 'Pinkie synthetic max probe',
                                  win32con.WS_OVERLAPPEDWINDOW, 50, 50, 700, 500,
                                  0, 0, klass.hInstance, None)
    win32gui.ShowWindow(hwnd, win32con.SW_SHOW)
    win32gui.UpdateWindow(hwnd)
    for action in ('showwindow', 'syscommand'):
        phase = action
        region = win32gui.CreateRoundRectRgn(0, 0, 701, 501, 44, 44)
        win32gui.SetWindowRgn(hwnd, region, True)
        if action == 'showwindow':
            win32gui.ShowWindow(hwnd, win32con.SW_MAXIMIZE)
        else:
            win32gui.SendMessage(hwnd, win32con.WM_SYSCOMMAND, win32con.SC_MAXIMIZE, 0)
        win32gui.PumpWaitingMessages()
        phase = None
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
        win32gui.PumpWaitingMessages()
    if not all(any(r['phase'] == p and r['message'] == 'size' for r in records)
               for p in ('showwindow', 'syscommand')):
        raise RuntimeError('Expected maximize messages were not observed')
    out = Path(os.environ['RUNNER_TEMP']) / 'pinkie-maximize-messages.json'
    out.write_text(json.dumps(records, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(records))
finally:
    phase = None
    if hwnd:
        win32gui.DestroyWindow(hwnd)
    win32gui.UnregisterClass(klass.lpszClassName, klass.hInstance)
