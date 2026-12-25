import importlib.util
import re
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE = ROOT / 'tools/windows-package/activate_update_dialog.py'
spec = importlib.util.spec_from_file_location('activate_update_dialog', MODULE)
activate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(activate)


class UpdateAssetsTests(unittest.TestCase):
    def test_native_dialog_and_background_use_the_complete_shared_bundle(self):
        with tempfile.TemporaryDirectory() as directory:
            control = Path(directory)
            index = control / 'index.html'
            original = '<html><head><script>\nboot();\n</script><script type="module" src="/assets/index-test.js"></script></head><body><openclaw-app></openclaw-app></body></html>'
            index.write_text(original, encoding="utf-8")
            template = (ROOT / 'ui/control-ui.index.html').read_text(encoding="utf-8")
            for name in re.findall(r'(?:src|href)=["\']\.?/(assets/[^?"\']+)', template):
                file = control / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text('upstream fixture', encoding="utf-8")
            result = activate.activate(ROOT / 'ui', control)
            self.assertNotIn('laolao-update-dialog.js', result['resources'])
            self.assertNotIn('laolao-update-background.js', result['resources'])
            self.assertIn('laolao-deep-think-full.webm', result['resources'])
            self.assertIn('fonts/PinkieUI-NotoSansSC.woff2', result['resources'])
            html = index.read_bytes()
            inline = rb'<script\b(?![^>]*src=)[^>]*>(.*?)</script>'
            self.assertEqual(re.findall(inline, html, re.S), re.findall(inline, template.encode(), re.S))
            self.assertNotIn(b'laolao-update-dialog.js', html)
            self.assertNotIn(b'laolao-update-background.js', html)
            entries = re.findall(rb'<script\b(?=[^>]*type="module")[^>]*src="(/assets/index-[^"?]+\.js)', html)
            self.assertEqual(len(entries), 1, "compiled Control UI (including native foreground and background updates) is the one entry")
            native_entry = entries[0].decode().lstrip('/')
            self.assertIn(native_entry, result['resources'])
            self.assertEqual((control / native_entry).read_text(encoding="utf-8"), 'upstream fixture')
            activate.activate(ROOT / 'ui', control)
            self.assertEqual(html, index.read_bytes())


if __name__ == '__main__':
    unittest.main()
