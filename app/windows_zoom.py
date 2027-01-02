"""Comfortable text size on every screen.

Page font sizes are plain CSS pixels, so how big they look depends on the real
size of the display and on Windows' scaling setting. A 14" laptop at 1920x1080
left on 100% shows 12px text about a third smaller than a desktop monitor does.
The page is therefore zoomed as a whole, from the panel's physical density.

The user can go further either way with Ctrl + / Ctrl - / Ctrl 0 / Ctrl+wheel;
that choice is kept on top of the automatic value, so it survives restarts and
still fits when the window moves to another screen.
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path

# CSS pixels per physical inch that read comfortably: a laptop is closer to the
# eyes than a monitor on a desk.
LAPTOP_PPI, MONITOR_PPI, LAPTOP_INCHES = 115, 100, 18
# Room the layout still needs after zooming, in CSS pixels.
ROOM = (1160, 640)
AUTO_MAX = 1.6
STEPS = (0.8, 0.9, 1.0, 1.1, 1.25, 1.4, 1.6)
LIMITS = (0.7, 2.5)


def comfortable_zoom(raw_dpi, windows_dpi, screen, work):
    """Zoom for a display: its real density, Windows' own scaling, and its size and work area in pixels."""
    scaling = (windows_dpi or 96) / 96
    # Virtual machines, remote sessions and projectors report nothing or nonsense.
    if not 50 <= (raw_dpi or 0) <= 600 or min(*screen, *work) <= 0:
        return 1.0
    comfortable = LAPTOP_PPI if math.hypot(*screen) / raw_dpi <= LAPTOP_INCHES else MONITOR_PPI
    room = min(work[0] / scaling / ROOM[0], work[1] / scaling / ROOM[1])
    zoom = min(raw_dpi / scaling / comfortable, room, AUTO_MAX)
    return max(1.0, round(zoom * 20) / 20)


def next_step(scale, direction):
    """The next size up or down from any value, including one set with the wheel."""
    if direction > 0:
        return next((step for step in STEPS if step > scale + 0.01), STEPS[-1])
    return next((step for step in reversed(STEPS) if step < scale - 0.01), STEPS[0])


def read_scale(path):
    try:
        value = float(json.loads(Path(path).read_text(encoding="utf-8"))["scale"])
    except (OSError, ValueError, TypeError, KeyError):
        return 1.0
    return value if 0.5 <= value <= 2 else 1.0


def write_scale(path, scale):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh = path.with_suffix(".tmp")
    fresh.write_text(json.dumps({"scale": round(scale, 3)}), encoding="utf-8")
    os.replace(fresh, path)


def monitor_metrics(monitor):
    """(raw dpi, Windows dpi, (width, height), (work width, work height)) of an HMONITOR."""
    import ctypes
    from ctypes import wintypes

    class Info(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("screen", wintypes.RECT), ("work", wintypes.RECT), ("flags", wintypes.DWORD)]

    user, shcore = ctypes.WinDLL("user32"), ctypes.WinDLL("shcore")
    # The process only knows the main display's scaling. Ask as a per-monitor
    # aware thread, or a second display answers with the first one's numbers.
    aware = getattr(user, "SetThreadDpiAwarenessContext", None)
    if aware:
        aware.argtypes, aware.restype = [ctypes.c_void_p], ctypes.c_void_p
    before = aware(ctypes.c_void_p(-4)) if aware else None
    try:
        user.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.POINTER(Info)]
        shcore.GetDpiForMonitor.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_uint)]
        info = Info()
        info.size = ctypes.sizeof(info)
        if not user.GetMonitorInfoW(monitor, ctypes.byref(info)):
            raise OSError("no such display")
        found = []
        for kind in (2, 0):  # MDT_RAW_DPI, MDT_EFFECTIVE_DPI
            x, y = ctypes.c_uint(), ctypes.c_uint()
            found.append(x.value if shcore.GetDpiForMonitor(monitor, kind, ctypes.byref(x), ctypes.byref(y)) == 0 else 0)
    finally:
        if before:
            aware(ctypes.c_void_p(before))
    size = lambda rect: (rect.right - rect.left, rect.bottom - rect.top)  # noqa: E731
    return found[0], found[1], size(info.screen), size(info.work)


def monitor_of(handle):
    import ctypes
    find = ctypes.WinDLL("user32").MonitorFromWindow
    find.argtypes, find.restype = [ctypes.c_void_p, ctypes.c_uint], ctypes.c_void_p
    return find(handle, 2)  # MONITOR_DEFAULTTONEAREST


class PageZoom:
    """Keeps one window's page at automatic zoom x the user's own size. GUI thread only."""

    def __init__(self, window, path, log, monitor=None, metrics=monitor_metrics, locate=monitor_of):
        self.window, self.native, self.view = window, window.native, window.native.webview
        self.path, self.log, self.metrics, self.locate = path, log, metrics, locate
        self.scale, self.auto, self.monitor = read_scale(path), 1.0, None
        self.measure(monitor or self.here())
        self.apply()
        self.view.ZoomFactorChanged += self.changed
        self.view.KeyDown += self.key
        self.native.LocationChanged += self.moved

    @property
    def zoom(self):
        return min(LIMITS[1], max(LIMITS[0], round(self.auto * self.scale, 3)))

    def here(self):
        return self.locate(int(self.native.Handle.ToInt64()))

    def measure(self, monitor):
        self.monitor = monitor
        try:
            found = self.metrics(monitor)
            self.auto = comfortable_zoom(*found)
            self.log("launcher", f"text size: display {found} automatic {self.auto} own {self.scale}")
        except (OSError, AttributeError, ValueError) as error:
            self.auto = 1.0
            self.log("launcher", f"text size: display unknown: {error}")

    def apply(self):
        self.window._pinkie_zoom = self.zoom
        if abs(self.view.ZoomFactor - self.zoom) > 0.004:
            self.view.ZoomFactor = self.zoom
        companion = getattr(self.window, "_pinkie_companion_view", None)
        if companion is not None:
            try:
                if abs(float(companion.ZoomFactor) - self.zoom) > 0.004:
                    companion.ZoomFactor = self.zoom
            except Exception:
                pass
        corners = getattr(self.window, "_pinkie_corner_handler", None)
        if corners:
            corners()

    def choose(self, scale):
        self.scale = min(2.0, max(0.5, scale))
        self.apply()
        try:
            write_scale(self.path, self.scale)
        except OSError as error:
            self.log("launcher", f"text size not saved: {error}")

    def choose_soon(self, scale):
        """From any thread: the page's calls do not arrive on the window's own."""
        from System import Action
        self.native.BeginInvoke(Action(lambda: self.choose(scale)))

    def changed(self, *_):
        # Our own changes arrive here too; what is left is Ctrl+wheel. Setting the
        # same value from the host makes it stay after the page navigates.
        now = float(self.view.ZoomFactor)
        if abs(now - self.zoom) > 0.004:
            self.choose(now / self.auto)

    def key(self, _sender, event):
        if not event.Control or event.Alt or event.Shift and int(event.KeyCode) != 187:
            return
        # The main row and the number pad: = and +, - and -, 0 and 0.
        wanted = {187: 1, 107: 1, 189: -1, 109: -1, 48: 0, 96: 0}.get(int(event.KeyCode))
        if wanted is None:
            return
        event.Handled = True
        self.choose(next_step(self.scale, wanted) if wanted else 1.0)

    def moved(self, *_):
        monitor = self.here()
        if monitor != self.monitor:
            self.measure(monitor)
            self.apply()


def configure_text_size(window, path, log, monitor=None):
    """before_show, before the window is placed: its first size follows the zoom."""
    if os.name != "nt" or getattr(window, "native", None) is None:
        return
    window._pinkie_page_zoom = PageZoom(window, path, log, monitor)  # Keeps the managed event delegates alive.
