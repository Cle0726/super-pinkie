"""Regression checks for the isolated Windows maximize observation hook."""
import ast
import ctypes
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import textwrap
import unittest
from unittest.mock import MagicMock


class MatrixObserverTest(unittest.TestCase):
    def test_probe_preserves_capture_coordinates_and_converts_region_handle(self):
        source = (Path(__file__).resolve().parents[1] / 'tools/k5-candidate-migration/windows_matrix.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        probe = next(ast.literal_eval(n.value) for n in tree.body
                     if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'probe' for t in n.targets))
        # Execute the injected block in a function, just as the real helper does.
        wrapped = 'def run():\n    top = 20\n' + textwrap.indent(textwrap.dedent(probe), '    ') + '\n    return top\n'
        user32 = SimpleNamespace(IsZoomed=MagicMock(return_value=1), GetWindowRgn=MagicMock())
        def get_region(app, region):
            self.assertIs(type(region), int)
            return 0
        user32.GetWindowRgn.side_effect = get_region
        handle = MagicMock()
        handle.__int__.return_value = 123
        class Frame:
            def __init__(self, color):
                self.color = color
                self.size = (1920, 1080)
            def crop(self, box):
                return self
            def convert(self, mode):
                return self
            def save(self, name):
                pass
            def getchannel(self, name):
                return self
        originals = [Frame(0), Frame(0)]
        delayed = iter([Frame(1), Frame(1), Frame(1), Frame(1), Frame(1), Frame(2), Frame(1), Frame(1)])
        chops = SimpleNamespace(difference=lambda a, b: abs(a.color - b.color))
        stats = SimpleNamespace(Stat=lambda diff: SimpleNamespace(
            median=[200] if isinstance(diff, Frame) else [100 * diff] * 3))
        sleep = MagicMock()
        show_window = MagicMock()
        gui = SimpleNamespace(GetWindowRect=lambda hwnd: (0, 0, 1920, 1080),
                              GetClientRect=lambda hwnd: (0, 0, 1920, 1080),
                              GetForegroundWindow=lambda: 1,
                              CreateRectRgnIndirect=lambda box: handle,
                              DeleteObject=lambda h: None,
                              GetDC=lambda hwnd: 12,
                              CreateSolidBrush=lambda rgb: 13,
                              FillRect=lambda dc, box, brush: None,
                              SetTextColor=lambda dc, rgb: None,
                              SetBkMode=lambda dc, mode: None,
                              DrawText=lambda *args: None,
                              ShowWindow=show_window,
                              IsWindowVisible=lambda hwnd: False,
                              SetWindowPos=lambda *args: None,
                              SetForegroundWindow=lambda hwnd: None,
                              ReleaseDC=lambda hwnd, dc: None,
                              EnumWindows=lambda callback, arg: None)
        with tempfile.TemporaryDirectory() as d:
            prefix = Path(d) / 'capture'
            ns = dict(maximize=True, app=1, family={1}, ctypes=SimpleNamespace(
                windll=SimpleNamespace(user32=user32), c_void_p=ctypes.c_void_p,
                c_int=ctypes.c_int),
                win32gui=gui, win32process=SimpleNamespace(), Path=Path,
                prefix=prefix, json=json, frames=originals, left=0, width=1920,
                height=1080, background=2, screen=(1920, 1080),
                ImageChops=chops, ImageStat=stats,
                ImageGrab=SimpleNamespace(grab=lambda **kwargs: next(delayed)),
                win32api=SimpleNamespace(RGB=lambda *rgb: rgb),
                win32con=SimpleNamespace(TRANSPARENT=1, DT_LEFT=0, SW_HIDE=0, SW_SHOWMAXIMIZED=3,
                                         HWND_TOPMOST=-1, SWP_NOMOVE=2, SWP_NOSIZE=1,
                                         SWP_SHOWWINDOW=64, SWP_NOACTIVATE=16,
                                         SWP_NOZORDER=4, SWP_FRAMECHANGED=32),
                time=SimpleNamespace(sleep=sleep))
            exec(compile(wrapped, '<probe>', 'exec'), ns)
            self.assertEqual(ns['run'](), 20)
            state = json.loads(Path(str(prefix) + '-region.json').read_text(encoding='utf-8'))
            self.assertEqual(state['region_kind'], 0)
            self.assertNotIn('region_error_type', state)
            self.assertNotIn('late_error_type', state)
            self.assertEqual(state['late_median_pixel_changes'], [0, 0])
            self.assertEqual(state['framechange_median_pixel_changes'], [0, 0])
            self.assertFalse(state['hidden_visible'])
            self.assertEqual(state['hidden_median_pixel_changes'], [100, 100])
            self.assertEqual(state['reshow_median_pixel_changes'], [0, 0])
            self.assertEqual([c.args for c in show_window.call_args_list], [(1, 0), (1, 3)])
            self.assertEqual([frame.color for frame in originals], [0, 0])
            self.assertEqual(sleep.call_args_list[0].args, (5,))
            user32.GetWindowRgn.assert_called_once_with(1, 123)


if __name__ == '__main__':
    unittest.main()

