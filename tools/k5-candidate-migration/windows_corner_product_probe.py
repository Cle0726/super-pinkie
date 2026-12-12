"""Exercise the actual corner helper against a disposable native HWND."""
import ctypes
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace

if os.name != 'nt' or os.environ.get('GITHUB_ACTIONS') != 'true':
    raise SystemExit('Only run on a disposable Windows GitHub Actions runner')
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import win32api
import win32con
import win32gui
from app import windows_elevated

windows_elevated.append_log = lambda *_: None
user32 = ctypes.windll.user32
user32.IsZoomed.argtypes = [ctypes.c_void_p]
user32.IsZoomed.restype = ctypes.c_int
user32.GetWindowRgn.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
user32.GetWindowRgn.restype = ctypes.c_int

class WindowPos(ctypes.Structure):
    _fields_ = [('hwnd', ctypes.c_void_p), ('insert_after', ctypes.c_void_p),
                ('x', ctypes.c_int), ('y', ctypes.c_int),
                ('cx', ctypes.c_int), ('cy', ctypes.c_int), ('flags', ctypes.c_uint)]

class Event:
    def __init__(self):
        self.handlers = []
    def __iadd__(self, handler):
        self.handlers.append(handler)
        return self
    def fire(self):
        for handler in self.handlers:
            handler()

native = None
phase = None
records = []
def region_kind(hwnd):
    region = win32gui.CreateRectRgnIndirect((0, 0, 1, 1))
    try:
        return int(user32.GetWindowRgn(hwnd, int(region)))
    finally:
        win32gui.DeleteObject(region)

def wndproc(hwnd, msg, wp, lp):
    if phase and msg == win32con.WM_WINDOWPOSCHANGING and user32.IsZoomed(hwnd):
        pos = ctypes.cast(lp, ctypes.POINTER(WindowPos)).contents
        records.append({'phase': phase, 'message': 'pre_position', 'region_kind': region_kind(hwnd),
                        'width': pos.cx, 'height': pos.cy, 'flags': pos.flags})
    if native is not None and msg == win32con.WM_SIZE:
        native.Resize.fire()
    return win32gui.DefWindowProc(hwnd, msg, wp, lp)

klass = win32gui.WNDCLASS()
klass.hInstance = win32api.GetModuleHandle(None)
klass.lpszClassName = 'PinkieIsolatedProductCornerProbe'
klass.lpfnWndProc = wndproc
win32gui.RegisterClass(klass)
hwnd = None
try:
    hwnd = win32gui.CreateWindowEx(0, klass.lpszClassName, 'Pinkie synthetic corner probe',
                                  win32con.WS_OVERLAPPEDWINDOW, 50, 50, 700, 500,
                                  0, 0, klass.hInstance, None)
    win32gui.ShowWindow(hwnd, win32con.SW_SHOW)
    native = SimpleNamespace(Handle=SimpleNamespace(ToInt64=lambda: hwnd), Resize=Event(), DpiChanged=Event())
    window = SimpleNamespace(native=native)
    windows_elevated.configure_native_corners(window)
    if not hasattr(window, '_pinkie_corner_subclass'):
        raise RuntimeError('Product pre-position hook unavailable')
    for action in ('showwindow', 'syscommand'):
        normal_region = region_kind(hwnd)
        phase = action
        if action == 'showwindow':
            win32gui.ShowWindow(hwnd, win32con.SW_MAXIMIZE)
        else:
            win32gui.SendMessage(hwnd, win32con.WM_SYSCOMMAND, win32con.SC_MAXIMIZE, 0)
        win32gui.PumpWaitingMessages()
        maximum_region = region_kind(hwnd)
        phase = None
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
        win32gui.PumpWaitingMessages()
        restored_region = region_kind(hwnd)
        # The clear itself synchronously creates no-size position messages;
        # inspect the actual size-changing maximize message, not its nested
        # bookkeeping callbacks, to verify the clip is already gone.
        events = [r for r in records if r['phase'] == action and r['message'] == 'pre_position'
                  and not (r['flags'] & win32con.SWP_NOSIZE)]
        if normal_region == 0 or maximum_region != 0 or restored_region == 0 or not events or events[0]['region_kind'] != 0:
            raise RuntimeError(f'Unexpected region lifecycle: {action} {normal_region}/{maximum_region}/{restored_region} {events}')
        records.append({'phase': action, 'normal_region': normal_region,
                        'maximum_region': maximum_region, 'restored_region': restored_region})
    (Path(os.environ['RUNNER_TEMP']) / 'pinkie-product-corners.json').write_text(json.dumps(records, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(records))
finally:
    phase = None
    if hwnd:
        win32gui.DestroyWindow(hwnd)
    win32gui.UnregisterClass(klass.lpszClassName, klass.hInstance)
