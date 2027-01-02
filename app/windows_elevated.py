"""Elevated process execution, hidden subprocess kwargs, and native Windows window chrome helpers."""

from __future__ import annotations

import os
import subprocess
import sys
import time

if "_PINKIE_DESKTOP_PART" not in globals():
    def _desktop():
        module = sys.modules.get("app.windows_desktop") or sys.modules.get("windows_desktop")
        if module is not None:
            return module
        try:
            import windows_desktop as module
        except ImportError:  # imported as app.windows_elevated (tests)
            from app import windows_desktop as module
        return module

    def append_log(*args, **kwargs):
        return _desktop().append_log(*args, **kwargs)


class ElevatedProcess:
    """Just enough of Popen for _wait_for_replacer, over a ShellExecuteEx handle."""

    def __init__(self, handle):
        import ctypes

        self._kernel = ctypes.windll.kernel32
        self._handle = handle
        self.pid = self._kernel.GetProcessId(handle)

    def poll(self):
        import ctypes

        if self._kernel.WaitForSingleObject(self._handle, 0) != 0:
            return None
        code = ctypes.c_ulong()
        self._kernel.GetExitCodeProcess(self._handle, ctypes.byref(code))
        return code.value

    def wait(self, timeout=None):
        self._kernel.WaitForSingleObject(self._handle, 0xFFFFFFFF if timeout is None else int(timeout * 1000))
        return self.poll()

    def terminate(self):
        self._kernel.TerminateProcess(self._handle, 1)


def start_elevated(command, cwd):
    """Run ``command`` through UAC ("runas"); OSError(winerror=1223) if declined."""
    import ctypes
    from ctypes import wintypes

    class ShellExecuteInfo(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD), ("fMask", ctypes.c_ulong), ("hwnd", wintypes.HWND),
            ("lpVerb", wintypes.LPCWSTR), ("lpFile", wintypes.LPCWSTR), ("lpParameters", wintypes.LPCWSTR),
            ("lpDirectory", wintypes.LPCWSTR), ("nShow", ctypes.c_int), ("hInstApp", wintypes.HINSTANCE),
            ("lpIDList", ctypes.c_void_p), ("lpClass", wintypes.LPCWSTR), ("hkeyClass", wintypes.HKEY),
            ("dwHotKey", wintypes.DWORD), ("hIconOrMonitor", wintypes.HANDLE), ("hProcess", wintypes.HANDLE),
        ]

    info = ShellExecuteInfo()
    info.cbSize = ctypes.sizeof(info)
    info.fMask = 0x00000040 | 0x00000100  # SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC
    info.lpVerb = "runas"
    info.lpFile = command[0]
    info.lpParameters = subprocess.list2cmdline(command[1:])
    info.lpDirectory = str(cwd)
    info.nShow = 7  # SW_SHOWMINNOACTIVE; never SW_HIDE (see Show-Foreground)
    shell32 = ctypes.WinDLL("shell32", use_last_error=True)
    if not shell32.ShellExecuteExW(ctypes.byref(info)) or not info.hProcess:
        code = ctypes.get_last_error()
        # OSError's 4th positional arg only becomes the .winerror attribute on
        # a Windows build of CPython; our CI runs this (mocked) path on Linux,
        # so set it explicitly to keep the attribute portable everywhere.
        error = OSError(0, ctypes.FormatError(code), None, code)
        error.winerror = code
        raise error
    return ElevatedProcess(info.hProcess)


def hidden_process_kwargs(hide_window=True):
    """Keep a helper's console out of sight, on the platforms that have one.

    creationflags is Windows-only; CREATE_NO_WINDOW does not exist elsewhere, so
    reading it unconditionally made every caller raise AttributeError off
    Windows instead of simply launching the helper.
    """
    if os.name != "nt":
        return {}
    flags = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW}
    if not hide_window:
        return flags  # Explorer/control-center windows are intentional UI.
    startup = subprocess.STARTUPINFO()
    startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = subprocess.SW_HIDE
    return {**flags, "startupinfo": startup}


def startup_monitor():
    """Remember which display the user launched from, before slow setup.

    Keep an HMONITOR, not a coordinate: WinForms sets DPI awareness later.
    Query the work area on the UI thread immediately before the first show.
    """
    if os.name != "nt":
        return None
    import ctypes
    from ctypes import wintypes
    try:
        user = ctypes.WinDLL("user32", use_last_error=True)
        user.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
        user.GetCursorPos.restype = wintypes.BOOL
        user.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
        user.MonitorFromPoint.restype = ctypes.c_void_p
        point = wintypes.POINT()
        if user.GetCursorPos(ctypes.byref(point)):
            return user.MonitorFromPoint(point, 2)  # MONITOR_DEFAULTTONEAREST
    except (AttributeError, OSError):
        pass
    return None


def startup_work_area(monitor):
    """Return (left, top, width, height) in the native form's coordinate space."""
    if monitor:
        import ctypes
        from ctypes import wintypes

        class Info(ctypes.Structure):
            _fields_ = [("size", wintypes.DWORD), ("screen", wintypes.RECT),
                        ("work", wintypes.RECT), ("flags", wintypes.DWORD)]

        info = Info()
        info.size = ctypes.sizeof(info)
        query = ctypes.WinDLL("user32", use_last_error=True).GetMonitorInfoW
        query.argtypes = [ctypes.c_void_p, ctypes.POINTER(Info)]
        query.restype = wintypes.BOOL
        if query(monitor, ctypes.byref(info)):
            rect = info.work
            return rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top
    # The original display might have been disconnected during startup.
    from System.Windows.Forms import Cursor, Screen
    area = Screen.FromPoint(Cursor.Position).WorkingArea
    return area.Left, area.Top, area.Width, area.Height


def startup_bounds(work, width, height):
    """Center the actual scaled window, excluding taskbars and preserving negative origins."""
    left, top, available_width, available_height = work
    if min(available_width, available_height, width, height) <= 0:
        raise ValueError("Empty startup window or monitor")
    width, height = min(width, available_width), min(height, available_height)
    return (left + (available_width - width) // 2, top + (available_height - height) // 2,
            width, height)


def place_startup_window(window, monitor):
    """WinForms before_show only; never recenter on page load, restore or DPI events."""
    if os.name != "nt" or getattr(window, "_pinkie_startup_placed", False):
        return
    from System.Drawing import Size
    from System.Windows.Forms import FormStartPosition, FormWindowState

    native = window.native
    if native.WindowState != FormWindowState.Normal:
        return
    area = startup_work_area(monitor)
    # pywebview has already scaled both Size and MinimumSize. Passing the
    # virtual-desktop origin as create_window(x,y) would scale it a second time.
    zoom = max(1.0, getattr(window, "_pinkie_zoom", 1.0))
    bounds = startup_bounds(area, round(native.Width * zoom), round(native.Height * zoom))
    minimum = native.MinimumSize
    if minimum.Width > area[2] or minimum.Height > area[3]:
        native.MinimumSize = Size(min(minimum.Width, area[2]), min(minimum.Height, area[3]))
    native.StartPosition = FormStartPosition.Manual
    native.SetBounds(*bounds)
    window._pinkie_startup_placed = True


def native_corner_geometry(width, height, dpi, maximized=False):
    if maximized or width <= 0 or height <= 0:
        return None
    # The shared HTML shell has a 22 CSS-pixel outer radius. HWND regions use
    # physical pixels; the real test machine is at 125%, not 96 DPI.
    diameter = round(44 * dpi / 96)
    return (0, 0, width + 1, height + 1, diameter, diameter)


def configure_native_corners(window):
    """Clip the HWND as well as HTML, including resize/DPI/maximize changes."""
    if os.name != "nt":
        return
    import ctypes

    class Rect(ctypes.Structure):
        _fields_ = [(name, ctypes.c_int32) for name in ("left", "top", "right", "bottom")]

    user = ctypes.WinDLL("user32", use_last_error=True)
    gdi = ctypes.WinDLL("gdi32", use_last_error=True)
    user.GetClientRect.argtypes = [ctypes.c_void_p, ctypes.POINTER(Rect)]
    user.GetClientRect.restype = ctypes.c_int32
    user.GetDpiForWindow.argtypes = [ctypes.c_void_p]
    user.GetDpiForWindow.restype = ctypes.c_uint32
    user.IsZoomed.argtypes = [ctypes.c_void_p]
    user.IsZoomed.restype = ctypes.c_int32
    user.SetWindowRgn.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int32]
    user.SetWindowRgn.restype = ctypes.c_int32
    gdi.CreateRoundRectRgn.argtypes = [ctypes.c_int32] * 6
    gdi.CreateRoundRectRgn.restype = ctypes.c_void_p
    gdi.DeleteObject.argtypes = [ctypes.c_void_p]
    gdi.DeleteObject.restype = ctypes.c_int32
    native = window.native
    handle = int(native.Handle.ToInt64())
    last = []

    def apply(*_):
        rect = Rect()
        if not user.GetClientRect(handle, ctypes.byref(rect)):
            raise ctypes.WinError(ctypes.get_last_error())
        geometry = native_corner_geometry(rect.right, rect.bottom, (user.GetDpiForWindow(handle) or 96) * getattr(window, "_pinkie_zoom", 1.0),
                                          bool(user.IsZoomed(handle)))
        if last == [geometry]:
            return
        region = gdi.CreateRoundRectRgn(*geometry) if geometry else None
        if geometry and not region:
            raise ctypes.WinError(ctypes.get_last_error())
        if not user.SetWindowRgn(handle, region, True):
            if region:
                gdi.DeleteObject(region)
            raise ctypes.WinError(ctypes.get_last_error())
        # Windows owns the region after SetWindowRgn succeeds. Deleting it
        # here would invalidate the active clipping mask.
        last[:] = [geometry]

    def changed(*_):
        try:
            apply()
        except Exception as error:
            append_log("launcher", f"native corner update failed: {error}")

    native.Resize += changed
    if hasattr(native, "DpiChanged"):
        native.DpiChanged += changed
    window._pinkie_corner_handler = changed  # Keep the managed event delegate alive.
    apply()

    # WM_SIZE/WinForms Resize arrives after the maximize position change. With
    # a rounded normal-window region, Windows can retain the old-sized opaque
    # surface over the newly enlarged transparent WebView. Clear the region
    # in WM_WINDOWPOSCHANGING, before Windows commits that position instead.
    # Keep the ordinary Resize/DPI path for normal sizing and restoration.
    comctl = ctypes.WinDLL("comctl32", use_last_error=True)
    subclass_type = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_void_p, ctypes.c_uint,
                                      ctypes.c_size_t, ctypes.c_ssize_t, ctypes.c_size_t, ctypes.c_size_t)
    comctl.SetWindowSubclass.argtypes = [ctypes.c_void_p, subclass_type, ctypes.c_size_t, ctypes.c_size_t]
    comctl.SetWindowSubclass.restype = ctypes.c_int
    comctl.RemoveWindowSubclass.argtypes = [ctypes.c_void_p, subclass_type, ctypes.c_size_t]
    comctl.RemoveWindowSubclass.restype = ctypes.c_int
    comctl.DefSubclassProc.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t]
    comctl.DefSubclassProc.restype = ctypes.c_ssize_t

    @subclass_type
    def before_position(hwnd, message, wparam, lparam, subclass_id, ref_data):
        try:
            if message == 0x0046 and last and last[0] is not None and user.IsZoomed(hwnd):
                previous = last[:]
                last[:] = [None]  # SetWindowRgn can synchronously re-enter this callback.
                try:
                    cleared = user.SetWindowRgn(hwnd, None, True)
                except Exception:
                    last[:] = previous
                    raise
                if not cleared:
                    last[:] = previous
                    append_log("launcher", "native pre-maximize corner clear failed")
            if message == 0x0082:  # WM_NCDESTROY
                comctl.RemoveWindowSubclass(hwnd, before_position, subclass_id)
        except Exception as error:
            append_log("launcher", f"native pre-maximize corner update failed: {error}")
        return comctl.DefSubclassProc(hwnd, message, wparam, lparam)

    if comctl.SetWindowSubclass(handle, before_position, 1, 0):
        window._pinkie_corner_subclass = before_position  # Keep the C callback alive until HWND destruction.
    else:
        append_log("launcher", "native pre-maximize corner hook unavailable; retaining resize fallback")
    append_log("launcher", "native corners enabled: 22 CSS px; physical-DPI HWND region; square only when maximized")


RESIZE_EDGES = ("n", "ne", "e", "se", "s", "sw", "w", "nw")
WINDOW_MIN_SIZE = (760, 500)
SPLIT_WINDOW_MIN_SIZE = (1180, 650)


def split_pane_bounds(width, height):
    """Return ((left_x, y, left_w, h), (right_x, y, right_w, h)) for a 50/50 split.

    Mirrors macOS LauncherWorkspace: equal left/right halves with a 1 px inner
    overlap so fractional DPI scaling never opens a hairline gap down the center.
    """
    width = max(2, int(width))
    height = max(1, int(height))
    left_w = max(1, width // 2)
    right_x = max(0, left_w - 1)
    right_w = max(1, width - right_x)
    return (0, 0, left_w, height), (right_x, 0, right_w, height)


def split_window_bounds(current, work, minimum):
    """Expand a normal window to fit a side-by-side split without leaving the monitor."""
    x, y, width, height = (int(v) for v in current)
    work_left, work_top, work_w, work_h = (int(v) for v in work)
    avail_w, avail_h = max(1, work_w), max(1, work_h)
    min_w = min(max(1, int(minimum[0])), avail_w)
    min_h = min(max(1, int(minimum[1])), avail_h)
    target_w = min(avail_w, max(width, min_w))
    target_h = min(avail_h, max(height, min_h))
    target_x = x + (width - target_w) // 2
    target_y = y + (height - target_h) // 2
    target_x = max(work_left, min(target_x, work_left + avail_w - target_w))
    target_y = max(work_top, min(target_y, work_top + avail_h - target_h))
    return (target_x, target_y, target_w, target_h), (min_w, min_h)


def resized_window_rect(start, origin, cursor, edge, minimum):
    """Return the (left, top, right, bottom) rectangle for an edge drag."""
    left, top, right, bottom = start
    dx, dy = cursor[0] - origin[0], cursor[1] - origin[1]
    min_width, min_height = minimum
    if "w" in edge:
        left = min(left + dx, right - min_width)
    if "e" in edge:
        right = max(right + dx, left + min_width)
    if "n" in edge:
        top = min(top + dy, bottom - min_height)
    if "s" in edge:
        bottom = max(bottom + dy, top + min_height)
    return left, top, right, bottom


def follow_native_resize(handle, edge, user=None, sleep=time.sleep, deadline=120.0, minimum_size=None):
    """Move one window edge with the cursor until the mouse button is released."""
    import ctypes

    class Point(ctypes.Structure):
        _fields_ = [("x", ctypes.c_int32), ("y", ctypes.c_int32)]

    class Rect(ctypes.Structure):
        _fields_ = [(name, ctypes.c_int32) for name in ("left", "top", "right", "bottom")]

    if user is None:
        user = ctypes.WinDLL("user32", use_last_error=True)
        user.GetWindowRect.argtypes = [ctypes.c_void_p, ctypes.POINTER(Rect)]
        user.GetWindowRect.restype = ctypes.c_int32
        user.GetCursorPos.argtypes = [ctypes.POINTER(Point)]
        user.GetCursorPos.restype = ctypes.c_int32
        user.GetAsyncKeyState.argtypes = [ctypes.c_int32]
        user.GetAsyncKeyState.restype = ctypes.c_int16
        user.GetSystemMetrics.argtypes = [ctypes.c_int32]
        user.GetSystemMetrics.restype = ctypes.c_int32
        user.GetDpiForWindow.argtypes = [ctypes.c_void_p]
        user.GetDpiForWindow.restype = ctypes.c_uint32
        user.SetWindowPos.argtypes = [ctypes.c_void_p, ctypes.c_void_p] + [ctypes.c_int32] * 4 + [ctypes.c_uint32]
        user.SetWindowPos.restype = ctypes.c_int32
    rect, point = Rect(), Point()
    if not user.GetWindowRect(handle, ctypes.byref(rect)) or not user.GetCursorPos(ctypes.byref(point)):
        return False
    start = (rect.left, rect.top, rect.right, rect.bottom)
    origin = (point.x, point.y)
    scale = (user.GetDpiForWindow(handle) or 96) / 96
    base_min = WINDOW_MIN_SIZE if minimum_size is None else minimum_size
    minimum = (round(base_min[0] * scale), round(base_min[1] * scale))
    # GetAsyncKeyState reads the physical button; honour swapped buttons.
    button = 0x02 if user.GetSystemMetrics(23) else 0x01  # SM_SWAPBUTTON
    flags = 0x0004 | 0x0010 | 0x0200  # NOZORDER | NOACTIVATE | NOOWNERZORDER
    last = start
    ends = time.monotonic() + deadline
    while user.GetAsyncKeyState(button) & 0x8000 and time.monotonic() < ends:
        if user.GetCursorPos(ctypes.byref(point)):
            target = resized_window_rect(start, origin, (point.x, point.y), edge, minimum)
            if target != last:
                left, top, right, bottom = target
                user.SetWindowPos(handle, None, left, top, right - left, bottom - top, flags)
                last = target
        sleep(1 / 120)
    return last != start


def configure_native_glass(window):
    """Make the host transparent too, before its first paint on the GUI thread.

    A transparent HTML body over an opaque WinForms background still renders
    as a solid pink sheet. Give WebView2 an alpha-zero base and extend DWM's
    glass over the whole client area. Keep the window/text alpha at 100%.
    """
    if os.name != "nt":
        return
    import ctypes
    from System.Drawing import Color

    class Margins(ctypes.Structure):
        _fields_ = [(name, ctypes.c_int32) for name in ("left", "right", "top", "bottom")]

    native = window.native
    native.BackColor = Color.Black  # DWM's zero-alpha client canvas.
    native.webview.DefaultBackgroundColor = Color.Transparent
    dwm = ctypes.WinDLL("dwmapi", use_last_error=True)
    extend = dwm.DwmExtendFrameIntoClientArea
    extend.argtypes = [ctypes.c_void_p, ctypes.POINTER(Margins)]
    extend.restype = ctypes.c_int32
    margins = Margins(-1, -1, -1, -1)
    handle = int(native.Handle.ToInt64())
    result = extend(handle, ctypes.byref(margins))
    if result < 0:
        raise OSError(f"DwmExtendFrameIntoClientArea failed: 0x{result & 0xffffffff:08x}")
    # pywebview's dark-theme default requests Mica. That would fill the clear
    # canvas again. Use desktop transparency, matching Mac, in either theme.
    # Windows 10 does not implement this Windows 11 attribute; full glass
    # above remains in effect there.
    attribute = dwm.DwmSetWindowAttribute
    attribute.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32]
    attribute.restype = ctypes.c_int32
    backdrop_none = ctypes.c_int32(1)  # DWMWA_SYSTEMBACKDROP_TYPE / DWMSBT_NONE
    attribute(handle, 38, ctypes.byref(backdrop_none), ctypes.sizeof(backdrop_none))
    append_log("launcher", "native glass enabled: WebView2 alpha=0; DWM full client; window alpha=1")
