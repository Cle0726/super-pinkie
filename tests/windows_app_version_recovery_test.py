import tempfile
import unittest
from pathlib import Path
from app.windows_desktop import app_version

class VersionFileTest(unittest.TestCase):
    def test_version_file_cases(self):
        for raw, expected in ((None,"0.0.0"),(b"","0.0.0"),(b" \r\n","0.0.0"),
                              (b"\xff\x88","0.0.0"),(b"\xef\xbb\xbf2.5.54\r\n","2.5.54")):
            with self.subTest(raw=raw), tempfile.TemporaryDirectory() as tmp:
                if raw is not None:
                    (Path(tmp) / "VERSION").write_bytes(raw)
                self.assertEqual(app_version(tmp), expected)
