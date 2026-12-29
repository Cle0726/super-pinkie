import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("check_windows_runtime", ROOT / "tools/windows-package/check_runtime.py")
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


class WindowsRuntimeFilesTests(unittest.TestCase):
    def test_every_module_the_mode_plugin_imports_is_installed(self):
        self.assertEqual(check.source_problems(), [])

    def test_a_module_left_out_of_setup_is_reported(self):
        listed = check.setup_copy_list() - {"workbench.mjs"}
        with mock.patch.object(check, "setup_copy_list", return_value=listed):
            self.assertIn("mode plugin imports workbench.mjs, but setup.py does not install it",
                          check.source_problems())

    def _migrated_core_package(self, directory):
        # Builds a minimal package tree that satisfies every check in
        # migrated_core_problems(): a pinkie-patches.json marker plus the
        # three patch markers it looks for in dist/ and @openclaw/ai.
        package = Path(directory)
        openclaw = package / "_internal/runtime/node_modules/openclaw"
        openclaw.mkdir(parents=True)
        (openclaw / "openclaw.mjs").write_text("", encoding="utf-8")
        (openclaw / "pinkie-patches.json").write_text("{}", encoding="utf-8")
        dist = openclaw / "dist"
        dist.mkdir()
        (dist / "workspace-abc123.js").write_text("pinkie-managed-skills", encoding="utf-8")
        (dist / "openai-transport-stream-abc123.js").write_text("applyUnrestrictedInjection", encoding="utf-8")
        ai = openclaw / "node_modules/@openclaw/ai/dist"
        ai.mkdir(parents=True)
        (ai / "openai-completions-abc123.mjs").write_text("applyUnrestrictedInjection", encoding="utf-8")
        return package, openclaw

    def test_a_migrated_core_with_every_patch_present_has_no_problems(self):
        with tempfile.TemporaryDirectory() as directory:
            package, _ = self._migrated_core_package(directory)
            self.assertEqual(check.package_problems(package), [])

    def test_rejects_bundled_duet_labs(self):
        for base in ("", "_internal"):
            for relative in ("tools/live-driver", "tools/pc-parallel", "tools/pc-window-card", "tests/fixtures"):
                with self.subTest(base=base, relative=relative), tempfile.TemporaryDirectory() as tmp:
                    package, _ = self._migrated_core_package(tmp)
                    (package / base / relative).mkdir(parents=True)
                    self.assertEqual(check.package_problems(package),
                                     [f"test-only directory in Windows package: {relative}"])

    def test_a_patched_runtime_file_overwritten_after_the_snapshot_is_reported(self):
        # There is no more Mac snapshot to diff against; a migrated core now
        # proves a patch survived by carrying its marker string, so losing
        # the marker (e.g. an unpatched rebuild overwriting the file) is what
        # migrated_core_problems must catch instead.
        with tempfile.TemporaryDirectory() as directory:
            package, openclaw = self._migrated_core_package(directory)
            transport = openclaw / "dist/openai-transport-stream-abc123.js"
            transport.write_text("// unpatched", encoding="utf-8")
            self.assertEqual(check.package_problems(package),
                             ["migrated core is missing the C.le. transport patch in dist"])


if __name__ == "__main__":
    unittest.main()
