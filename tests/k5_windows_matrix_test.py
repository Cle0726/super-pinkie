"""Regression checks for the isolated Windows maximize observation hook."""
import ast
import ctypes
import json
import os
from pathlib import Path
from types import SimpleNamespace
import tempfile
import textwrap
import types
import unittest
from unittest.mock import MagicMock, patch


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
        delayed = iter([Frame(1), Frame(1), Frame(1), Frame(1)])
        chops = SimpleNamespace(difference=lambda a, b: abs(a.color - b.color))
        stats = SimpleNamespace(Stat=lambda diff: SimpleNamespace(
            median=[200] if isinstance(diff, Frame) else [100 * diff] * 3))
        sleep = MagicMock()
        page = SimpleNamespace(url='http://127.0.0.1',
                               evaluate=lambda expression: {'width': 1920, 'height': 1080},
                               screenshot=lambda **kwargs: b'png')
        browser = SimpleNamespace(contexts=[SimpleNamespace(pages=[page])])
        pw = SimpleNamespace(chromium=SimpleNamespace(connect_over_cdp=lambda *args, **kwargs: browser))
        manager = MagicMock()
        manager.__enter__.return_value = pw
        playwright = types.ModuleType('playwright')
        sync_api = types.ModuleType('playwright.sync_api')
        sync_api.sync_playwright = lambda: manager
        pil = types.ModuleType('PIL')
        pil.Image = SimpleNamespace(open=lambda data: Frame(2))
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
                              RedrawWindow=lambda *args: None,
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
                win32con=SimpleNamespace(TRANSPARENT=1, DT_LEFT=0, RDW_INVALIDATE=1,
                                         RDW_ERASE=4, RDW_ALLCHILDREN=128, RDW_UPDATENOW=256),
                time=SimpleNamespace(sleep=sleep))
            with patch.dict('sys.modules', {'playwright': playwright, 'playwright.sync_api': sync_api, 'PIL': pil}), \
                 patch.dict(os.environ, {'PINKIE_SMOKE_WEBVIEW_CDP': 'http://127.0.0.1:4444'}):
                exec(compile(wrapped, '<probe>', 'exec'), ns)
                self.assertEqual(ns['run'](), 20)
            state = json.loads(Path(str(prefix) + '-region.json').read_text(encoding='utf-8'))
            self.assertEqual(state['region_kind'], 0)
            self.assertNotIn('region_error_type', state)
            self.assertNotIn('late_error_type', state)
            self.assertEqual(state['late_median_pixel_changes'], [0, 0])
            self.assertNotIn('redraw_error_type', state)
            self.assertEqual(state['redraw_median_pixel_changes'], [0, 0])
            self.assertNotIn('cdp_error_type', state)
            self.assertEqual(state['cdp_alpha_medians'], [200, 200])
            self.assertEqual([frame.color for frame in originals], [0, 0])
            self.assertEqual(sleep.call_args_list[0].args, (5,))
            user32.GetWindowRgn.assert_called_once_with(1, 123)


if __name__ == '__main__':
    unittest.main()

