import tempfile
from pathlib import Path
import unittest
from types import SimpleNamespace
import time
from app.inapp_browser_download import safe_name, finish, RISK


class Download(unittest.TestCase):
    def test_existing_download_is_never_replaced(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "报告.txt").write_bytes(b"old")
            stage = root / "one.partial"
            stage.write_bytes(b"new")
            self.assertEqual(finish(stage,"报告.txt").name,"报告 (1).txt")
            self.assertEqual((root / "报告.txt").read_bytes(),b"old")
            self.assertEqual((root / "报告 (1).txt").read_bytes(),b"new")

    def test_download_uses_browser_gesture_and_expires_old_wait(self):
        from app.inapp_browser_download import download
        tab = SimpleNamespace(download=dict(state="waiting", until=0))
        def click(target, kind, fields, deadline):
            self.assertIs(target, tab)
            self.assertEqual((kind, fields), ("click", {"selector": "#receipt"}))
            target.download.update(state="complete", name="receipt.txt", size=7)
        result = download(SimpleNamespace(_pointer=click), tab, {"selector": "#receipt"}, time.monotonic()+2)
        self.assertEqual(result, dict(state="complete", name="receipt.txt", size=7))

    def test_deferred_completion_rechecks_real_operation(self):
        from app.inapp_browser_download import download
        job = dict(state="downloading", name="setup.exe", size=6, executable=True)
        job["poll"] = lambda: job.update(state="complete")
        host = SimpleNamespace(_on_ui=lambda callback: callback())
        result = download(host, SimpleNamespace(download=job), {}, time.monotonic())
        self.assertEqual(result["state"], "complete")
        self.assertIn("未运行", result["notice"])
        self.assertNotIn("poll", result)

    def test_unsafe_names(self):
        self.assertEqual(safe_name("../../photo.png"),"photo.png")
        self.assertIn(Path(safe_name("invoice.exe")).suffix,RISK)
        with self.assertRaises(ValueError):
            safe_name("COM1.txt")


if __name__ == "__main__":
    unittest.main()
