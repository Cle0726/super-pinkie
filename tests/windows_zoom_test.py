"""Text size: automatic from the real display, the user's own size on top."""
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest

from app import windows_zoom as zoom


class Event:
    def __init__(self):
        self.handlers = []

    def __iadd__(self, handler):
        self.handlers.append(handler)
        return self

    def fire(self, *args):
        for handler in self.handlers:
            handler(*args)


class View:
    def __init__(self):
        self.ZoomFactorChanged, self.KeyDown, self._zoom = Event(), Event(), 1.0

    @property
    def ZoomFactor(self):  # noqa: N802
        return self._zoom

    @ZoomFactor.setter
    def ZoomFactor(self, value):  # noqa: N802
        self._zoom = value
        self.ZoomFactorChanged.fire(self, None)


# name: (raw dpi, Windows dpi, screen, work area) -> zoom
DISPLAYS = {
    "14in 1080p left on 100%": ((157, 96, (1920, 1080), (1920, 1040)), 1.35),
    "13.3in 1080p left on 100%": ((166, 96, (1920, 1080), (1920, 1040)), 1.45),
    "15.6in 1080p on 100%": ((141, 96, (1920, 1080), (1920, 1040)), 1.25),
    "15.6in 1080p on 125%": ((141, 120, (1920, 1080), (1920, 1040)), 1.0),
    "14in 1366x768 on 100%": ((112, 96, (1366, 768), (1366, 728)), 1.0),
    "24in 1080p monitor": ((92, 96, (1920, 1080), (1920, 1040)), 1.0),
    "32in 4K monitor left on 100%": ((138, 96, (3840, 2160), (3840, 2120)), 1.4),
    "small tablet never loses its layout": ((216, 96, (1280, 800), (1280, 760)), 1.1),
    "television is not shrunk": ((40, 96, (1920, 1080), (1920, 1040)), 1.0),
    "virtual machine knows nothing": ((0, 96, (1920, 1080), (1920, 1040)), 1.0),
}


class TextSizeTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "state" / "text-size.json"
        self.found = {1: DISPLAYS["14in 1080p left on 100%"][0], 2: DISPLAYS["24in 1080p monitor"][0]}
        self.on = 1

    def page(self):
        native = SimpleNamespace(webview=View(), LocationChanged=Event(), Handle=SimpleNamespace(ToInt64=lambda: 7))
        window = SimpleNamespace(native=native)
        return window, zoom.PageZoom(window, self.path, lambda *_: None, None, self.found.__getitem__, lambda _handle: self.on)

    def press(self, window, code, **held):
        event = SimpleNamespace(Control=True, Alt=False, Shift=False, KeyCode=code, Handled=False)
        vars(event).update(held)
        window.native.webview.KeyDown.fire(None, event)
        return event.Handled

    def test_displays(self):
        for name, (display, expected) in DISPLAYS.items():
            with self.subTest(name):
                self.assertEqual(zoom.comfortable_zoom(*display), expected)

    def test_page_opens_at_the_automatic_size(self):
        window, _ = self.page()
        self.assertEqual((window.native.webview.ZoomFactor, window._pinkie_zoom), (1.35, 1.35))
        self.assertFalse(self.path.exists(), "nothing was chosen, nothing is saved")

    def test_keys_change_it_and_the_choice_survives_a_restart(self):
        window, _ = self.page()
        companion = View()
        window._pinkie_companion_view = companion
        self.assertTrue(self.press(window, 187))
        self.assertAlmostEqual(window.native.webview.ZoomFactor, 1.485, 3)
        self.assertAlmostEqual(companion.ZoomFactor, 1.485, 3)
        again, _ = self.page()
        self.assertAlmostEqual(again.native.webview.ZoomFactor, 1.485, 3)
        self.press(again, 48)
        self.assertEqual(again.native.webview.ZoomFactor, 1.35)
        self.press(again, 109)
        self.assertAlmostEqual(again.native.webview.ZoomFactor, 1.215, 3)

    def test_other_keys_are_left_to_the_page(self):
        window, _ = self.page()
        self.assertFalse(self.press(window, 187, Control=False))
        self.assertFalse(self.press(window, 187, Alt=True))
        self.assertFalse(self.press(window, 48, Shift=True))
        self.assertFalse(self.press(window, 65))
        self.assertEqual(window.native.webview.ZoomFactor, 1.35)

    def test_wheel_is_remembered_too(self):
        window, _ = self.page()
        window.native.webview.ZoomFactor = 1.62
        self.assertAlmostEqual(zoom.read_scale(self.path), 1.2, 3)

    def test_moving_to_another_display_keeps_the_users_own_size(self):
        window, _ = self.page()
        self.press(window, 187)
        self.on = 2
        window.native.LocationChanged.fire(None, None)
        self.assertAlmostEqual(window.native.webview.ZoomFactor, 1.1, 3)

    def test_settings_page_sets_it_and_nonsense_is_refused(self):
        from app.windows_native import WindowsNative
        sizes = []
        bridge = SimpleNamespace(_window=SimpleNamespace(_pinkie_page_zoom=SimpleNamespace(choose_soon=sizes.append)))
        native = WindowsNative(bridge)
        self.assertEqual(native.handle({"type": "setTextSize", "percent": 125}), {"ok": True})
        for wrong in (None, True, "125", 0, 900):
            self.assertEqual(native.handle({"type": "setTextSize", "percent": wrong}), {"ok": False})
        bridge._window = None
        self.assertEqual(native.handle({"type": "setTextSize", "percent": 110}), {"ok": False})
        self.assertEqual(sizes, [1.25])

    def test_unreadable_display_and_broken_file_fall_back_to_normal(self):
        self.path.parent.mkdir()
        self.path.write_text("{", encoding="utf-8")

        def fail(_monitor):
            raise OSError("gone")

        native = SimpleNamespace(webview=View(), LocationChanged=Event(), Handle=SimpleNamespace(ToInt64=lambda: 7))
        zoom.PageZoom(SimpleNamespace(native=native), self.path, lambda *_: None, 1, fail, lambda _handle: 1)
        self.assertEqual(native.webview.ZoomFactor, 1.0)


if __name__ == "__main__":
    unittest.main()
