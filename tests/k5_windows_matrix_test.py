"""Regression checks for the isolated Windows maximize observation hook."""
import ast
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
        gui = SimpleNamespace(GetWindowRect=lambda hwnd: (0, 0, 1920, 1080),
                              GetClientRect=lambda hwnd: (0, 0, 1920, 1080),
                              GetForegroundWindow=lambda: 1,
                              CreateRectRgnIndirect=lambda box: handle,
                              DeleteObject=lambda h: None,
                              EnumWindows=lambda callback, arg: None)
        with tempfile.TemporaryDirectory() as d:
            prefix = Path(d) / 'capture'
            ns = dict(maximize=True, app=1, family={1}, ctypes=SimpleNamespace(
                windll=SimpleNamespace(user32=user32), c_void_p=int, c_int=int),
                win32gui=gui, win32process=SimpleNamespace(), Path=Path,
                prefix=prefix, json=json)
            exec(compile(wrapped, '<probe>', 'exec'), ns)
            self.assertEqual(ns['run'](), 20)
            state = json.loads(Path(str(prefix) + '-region.json').read_text(encoding='utf-8'))
            self.assertEqual(state['region_kind'], 0)
            self.assertNotIn('region_error_type', state)
            user32.GetWindowRgn.assert_called_once_with(1, 123)


if __name__ == '__main__':
    unittest.main()

