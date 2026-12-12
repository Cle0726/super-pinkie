"""Regression checks for the isolated Windows maximize observation hook."""
import ast
import ctypes
import json
import os
from pathlib import Path
from types import SimpleNamespace
import tempfile
import textwrap
import unittest
from unittest.mock import MagicMock, patch


class MatrixObserverTest(unittest.TestCase):
    def test_release_path_is_stock_capture_not_differential_intervention(self):
        source = (Path(__file__).resolve().parents[1] / 'tools/k5-candidate-migration/windows_matrix.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'capture_modes')
        ns = {}
        exec(compile(ast.Module(body=[node], type_ignores=[]), '<modes>', 'exec'), ns)
        self.assertEqual(ns['capture_modes'](True), ('normal_then_max',))
        self.assertEqual(ns['capture_modes'](False), ('normal_then_max', 'max_only', 'clear_region_then_max'))

    def test_console_classification_never_returns_fixture_messages(self):
        source = (Path(__file__).resolve().parents[1] / 'tools/k5-candidate-migration/windows_matrix.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'classify_console_error')
        ns = {}
        exec(compile(ast.Module(body=[node], type_ignores=[]), '<classifier>', 'exec'), ns)
        classify = ns['classify_console_error']
        self.assertEqual(classify({'message': 'WebSocket connection failed at token=synthetic-secret'}), ['websocket'])
        self.assertEqual(classify({'message': 'unrecognized synthetic-secret'}), ['other'])
        self.assertEqual(classify({'message': 'Failed to load resource: net::ERR_CONNECTION_RESET'}), ['network'])

    def test_region_intervention_is_explicit_and_checks_success(self):
        source = (Path(__file__).resolve().parents[1] / 'tools/k5-candidate-migration/windows_matrix.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        probe = next(ast.literal_eval(n.value) for n in tree.body
                     if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'clear_probe' for t in n.targets))
        wrapped = 'def run():\n' + textwrap.indent(textwrap.dedent(probe), '    ')
        set_region = MagicMock(return_value=1)
        with tempfile.TemporaryDirectory() as d:
            prefix = Path(d) / 'capture'
            ns = dict(maximize=True, app=1, ctypes=SimpleNamespace(
                windll=SimpleNamespace(user32=SimpleNamespace(SetWindowRgn=set_region)),
                c_void_p=ctypes.c_void_p, c_int=ctypes.c_int), Path=Path, prefix=prefix, json=json)
            exec(compile(wrapped, '<clear_probe>', 'exec'), ns)
            with patch.dict(os.environ, {}, clear=True):
                ns['run']()
                set_region.assert_not_called()
            with patch.dict(os.environ, {'K5_CLEAR_NORMAL_REGION': '1'}):
                ns['run']()
                set_region.assert_called_once_with(1, None, 1)
                self.assertTrue(json.loads(Path(str(prefix) + '-clear-region.json').read_text())['ok'])
                set_region.return_value = 0
                with self.assertRaises(RuntimeError):
                    ns['run']()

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
        delayed = iter([Frame(1), Frame(1)])
        chops = SimpleNamespace(difference=lambda a, b: abs(a.color - b.color))
        stats = SimpleNamespace(Stat=lambda diff: SimpleNamespace(
            median=[200] if isinstance(diff, Frame) else [100 * diff] * 3))
        sleep = MagicMock()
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
                win32con=SimpleNamespace(TRANSPARENT=1, DT_LEFT=0),
                time=SimpleNamespace(sleep=sleep))
            exec(compile(wrapped, '<probe>', 'exec'), ns)
            self.assertEqual(ns['run'](), 20)
            state = json.loads(Path(str(prefix) + '-region.json').read_text(encoding='utf-8'))
            self.assertEqual(state['region_kind'], 0)
            self.assertNotIn('region_error_type', state)
            self.assertNotIn('late_error_type', state)
            self.assertEqual(state['late_median_pixel_changes'], [0, 0])
            self.assertEqual([frame.color for frame in originals], [0, 0])
            self.assertEqual(sleep.call_args_list[0].args, (5,))
            user32.GetWindowRgn.assert_called_once_with(1, 123)


if __name__ == '__main__':
    unittest.main()

