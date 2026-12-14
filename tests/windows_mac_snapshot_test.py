"""Windows used to ship OpenClaw patches as a snapshot of the Mac app, not by
running them, re-derived by tools/windows-package/refresh_mac_runtime.py.

K5-5 retired that snapshot: every patch it carried has migrated into cle-core,
so the repository no longer keeps a desktop/windows/mac-runtime/ directory and
build-win.ps1 no longer overlays one onto the Windows package. These checks
keep the snapshot from quietly coming back.
"""
import os
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "desktop/windows/mac-runtime"
BUILD_SCRIPT = ROOT / "build-win.ps1"


class MacSnapshotRetiredTest(unittest.TestCase):
    def test_snapshot_directory_does_not_exist(self):
        self.assertFalse(SNAPSHOT.exists(),
                          f"{SNAPSHOT} should have been removed when the snapshot was retired")

    def test_snapshot_refresh_script_does_not_exist(self):
        script = ROOT / "tools/windows-package/refresh_mac_runtime.py"
        # A dangling symlink would also bring the retired path back.
        self.assertFalse(os.path.lexists(script),
                         f"{script} should have been removed with the snapshot")

    def test_build_script_does_not_reference_the_snapshot(self):
        text = BUILD_SCRIPT.read_text(encoding="utf-8")
        self.assertNotIn("mac-runtime", text)


if __name__ == "__main__":
    unittest.main()
