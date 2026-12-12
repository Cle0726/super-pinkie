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
armed = False
comctl = ctypes.WinDLL('comctl32', use_last_error=True)
callback_type = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_void_p, ctypes.c_uint,
                                 ctypes.c_size_t, ctypes.c_ssize_t, ctypes.c_size_t, ctypes.c_size_t)
comctl.SetWindowSubclass.argtypes = [ctypes.c_void_p, callback_type, ctypes.c_size_t, ctypes.c_size_t]
comctl.SetWindowSubclass.restype = ctypes.c_int
comctl.RemoveWindowSubclass.argtypes = [ctypes.c_void_p, callback_type, ctypes.c_size_t]
comctl.RemoveWindowSubclass.restype = ctypes.c_int
comctl.DefSubclassProc.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t]
comctl.DefSubclassProc.restype = ctypes.c_ssize_t
user32.SetWindowRgn.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int]
user32.SetWindowRgn.restype = ctypes.c_int

@callback_type
def before_position(hwnd, msg, wp, lp, subclass_id, ref_data):
    global armed
    try:
        if msg == win32con.WM_WINDOWPOSCHANGING and armed and user32.IsZoomed(hwnd):
            # SetWindowRgn can synchronously re-enter this callback.
            armed = False
            rc = int(user32.SetWindowRgn(hwnd, None, True))
            records.append({'phase': phase, 'message': 'clear_before_default', 'ok': rc == 1})
    except Exception as error:
        records.append({'phase': phase, 'message': 'callback_error', 'type': type(error).__name__})
    return comctl.DefSubclassProc(hwnd, msg, wp, lp)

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
    if not comctl.SetWindowSubclass(hwnd, before_position, 1, 0):
        raise ctypes.WinError(ctypes.get_last_error())
    win32gui.ShowWindow(hwnd, win32con.SW_SHOW)
    win32gui.UpdateWindow(hwnd)
    for action in ('showwindow', 'syscommand'):
        phase = action
        region = win32gui.CreateRoundRectRgn(0, 0, 701, 501, 44, 44)
        win32gui.SetWindowRgn(hwnd, region, True)
        armed = True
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
    if not all(sum(r['phase'] == p and r['message'] == 'clear_before_default' and r['ok'] for r in records) == 1
               for p in ('showwindow', 'syscommand')):
        raise RuntimeError('Expected one pre-position region clear per maximize')
    if any(r['message'] == 'callback_error' for r in records):
        raise RuntimeError('Native subclass callback failed')
    out = Path(os.environ['RUNNER_TEMP']) / 'pinkie-maximize-messages.json'
    out.write_text(json.dumps(records, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(records))
finally:
    phase = None
    if hwnd:
        comctl.RemoveWindowSubclass(hwnd, before_position, 1)
        win32gui.DestroyWindow(hwnd)
    win32gui.UnregisterClass(klass.lpszClassName, klass.hInstance)
