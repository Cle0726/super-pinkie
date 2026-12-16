"""Regression tests for placement before the Windows startup animation."""
from html.parser import HTMLParser
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest import mock

from app import windows_desktop as desktop


class DragTargets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.targets = []
        self.buttons = []
        self.stack = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        drag = "data-pinkie-startup-drag" in attrs
        if drag:
            self.targets.append((tag, attrs))
        if tag == "button":
            self.buttons.append(drag or any(item[1] for item in self.stack))
        if tag not in ("source", "meta", "link", "img", "br", "input"):
            self.stack.append((tag, drag))

    def handle_endtag(self, tag):
        if self.stack and self.stack[-1][0] == tag:
            self.stack.pop()


class StartupWindowTest(unittest.TestCase):
    def test_center_uses_work_area_not_primary_screen_or_virtual_canvas(self):
        cases = (
            ((0, 0, 1920, 1040), 1280, 800, (320, 120, 1280, 800)),
            ((-1920, 40, 1920, 1040), 1280, 800, (-1600, 160, 1280, 800)),
            ((1920, -216, 2560, 1400), 1600, 1000, (2400, -16, 1600, 1000)),
            ((-380, -1080, 1920, 1020), 1920, 1200, (-380, -1080, 1920, 1020)),
            ((48, 0, 1318, 728), 1600, 1000, (48, 0, 1318, 728)),
        )
        for area, width, height, expected in cases:
            with self.subTest(area=area):
                self.assertEqual(desktop.startup_bounds(area, width, height), expected)
        with self.assertRaises(ValueError):
            desktop.startup_bounds((0, 0, 0, 1024), 1280, 800)

    def test_native_form_is_sized_before_first_show_and_not_moved_again(self):
        for area, expected, minimum in (
            ((-1920, 0, 1920, 1040), (-1760, 20, 1600, 1000), (950, 625)),
            ((1920, 0, 910, 600), (1920, 0, 910, 600), (910, 600)),
        ):
            def size(width, height):
                return SimpleNamespace(Width=width, Height=height)
            form = SimpleNamespace(Width=1600, Height=1000, MinimumSize=size(950, 625),
                                   WindowState="normal", SetBounds=mock.Mock())
            window = SimpleNamespace(native=form)
            forms = SimpleNamespace(FormStartPosition=SimpleNamespace(Manual="manual"),
                                    FormWindowState=SimpleNamespace(Normal="normal"))
            modules = {"System.Drawing": SimpleNamespace(Size=size), "System.Windows.Forms": forms}
            with self.subTest(area=area), mock.patch.dict(sys.modules, modules), \
                    mock.patch.object(desktop.os, "name", "nt"), \
                    mock.patch.object(desktop, "startup_work_area", return_value=area) as lookup:
                desktop.place_startup_window(window, 0x123456789)
                desktop.place_startup_window(window, 7)
                lookup.assert_called_once_with(0x123456789)
                self.assertEqual(form.StartPosition, "manual")
                self.assertEqual((form.MinimumSize.Width, form.MinimumSize.Height), minimum)
                form.SetBounds.assert_called_once_with(*expected)

    def test_unplugged_screen_falls_back_to_current_cursor_monitor(self):
        point = object()
        screen = mock.Mock()
        screen.FromPoint.return_value.WorkingArea = SimpleNamespace(Left=-1366, Top=-20, Width=1366, Height=728)
        forms = SimpleNamespace(Screen=screen, Cursor=SimpleNamespace(Position=point))
        user = mock.Mock()
        user.GetMonitorInfoW.return_value = False
        with mock.patch.dict(sys.modules, {"System.Windows.Forms": forms}), \
                mock.patch("ctypes.WinDLL", create=True, return_value=user):
            self.assertEqual(desktop.startup_work_area(123), (-1366, -20, 1366, 728))
            screen.FromPoint.assert_called_once_with(point)

    def test_movie_and_status_can_drag_without_stealing_rescue_buttons(self):
        movie = (Path(__file__).resolve().parents[1] / "ui/launcher-loading.html").read_text(encoding="utf8")
        for page in (movie, desktop.startup_fallback_html()):
            parsed = DragTargets()
            parsed.feed(page)
            self.assertEqual(parsed.buttons, [False, False, False])
            self.assertTrue(parsed.targets)
            if page == movie:
                targets = dict(parsed.targets)
                self.assertEqual(targets["video"]["class"], "scene")
                self.assertEqual(targets["video"]["draggable"], "false")
                self.assertEqual(targets["div"]["id"], "status")


if __name__ == "__main__":
    unittest.main()
