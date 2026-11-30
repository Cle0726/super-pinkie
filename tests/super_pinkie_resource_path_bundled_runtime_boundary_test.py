"""Boundary tests for app/super_pinkie.py's `resource_path` and
`bundled_runtime_root`.

`resource_path` is indirectly called by many tests via
`mock.patch.object(super_pinkie, "resource_path", ...)`, which replaces the
function wholesale -- none of those tests ever let the real function run
and assert its own frozen/non-frozen branch logic. `bundled_runtime_root`
is likewise mocked out entirely by two existing tests (its return value is
stubbed to None/True), so its own "does bin/node.exe AND
node_modules/openclaw/openclaw.mjs both exist" predicate has never been
exercised for real.

Uses tempfile.TemporaryDirectory and mocks `sys.frozen`/`sys._MEIPASS`;
never touches the real installed app, `~/.openclaw`, or a real runtime.
"""
import sys
import tempfile
from pathlib import Path
from unittest import mock
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import super_pinkie  # noqa: E402


class ResourcePathFrozenTest(unittest.TestCase):
    """When `sys.frozen` is True, the base directory comes from
    `sys._MEIPASS` when present, falling back to the running
    executable's parent directory when `_MEIPASS` is absent."""

    def test_frozen_with_meipass_uses_meipass(self):
        with mock.patch.object(sys, "frozen", True, create=True), \
                mock.patch.object(sys, "_MEIPASS", "/fake/meipass", create=True):
            result = super_pinkie.resource_path("runtime", "bin")
        self.assertEqual(result, Path("/fake/meipass") / "runtime" / "bin")

    def test_frozen_without_meipass_falls_back_to_executable_parent(self):
        with mock.patch.object(sys, "frozen", True, create=True), \
                mock.patch.object(sys, "executable", "/fake/exe/dir/app.exe"):
            # Ensure _MEIPASS truly isn't set for this test, matching a
            # frozen build that for some reason lacks it.
            had_meipass = hasattr(sys, "_MEIPASS")
            saved = getattr(sys, "_MEIPASS", None)
            if had_meipass:
                del sys._MEIPASS
            try:
                result = super_pinkie.resource_path("assets")
            finally:
                if had_meipass:
                    sys._MEIPASS = saved
        self.assertEqual(result, Path("/fake/exe/dir") / "assets")

    def test_frozen_zero_arguments_returns_base_directory_itself(self):
        with mock.patch.object(sys, "frozen", True, create=True), \
                mock.patch.object(sys, "_MEIPASS", "/fake/meipass", create=True):
            result = super_pinkie.resource_path()
        self.assertEqual(result, Path("/fake/meipass"))


class ResourcePathNotFrozenTest(unittest.TestCase):
    """When not frozen (plain source run), the base directory is the repo
    root -- two parents up from app/super_pinkie.py."""

    def test_not_frozen_joins_repo_root(self):
        with mock.patch.object(sys, "frozen", False, create=True):
            result = super_pinkie.resource_path("proxy", "mm-retry-proxy.py")
        expected_root = Path(super_pinkie.__file__).resolve().parent.parent
        self.assertEqual(result, expected_root / "proxy" / "mm-retry-proxy.py")

    def test_not_frozen_zero_arguments_returns_repo_root_itself(self):
        with mock.patch.object(sys, "frozen", False, create=True):
            result = super_pinkie.resource_path()
        expected_root = Path(super_pinkie.__file__).resolve().parent.parent
        self.assertEqual(result, expected_root)

    def test_missing_frozen_attribute_behaves_as_not_frozen(self):
        # getattr(sys, "frozen", False) -- when the attribute plain doesn't
        # exist (the normal case for a source checkout), it must behave
        # identically to an explicit False, not raise.
        had_frozen = hasattr(sys, "frozen")
        saved = getattr(sys, "frozen", None)
        if had_frozen:
            del sys.frozen
        try:
            result = super_pinkie.resource_path("x")
        finally:
            if had_frozen:
                sys.frozen = saved
        expected_root = Path(super_pinkie.__file__).resolve().parent.parent
        self.assertEqual(result, expected_root / "x")


class BundledRuntimeRootTest(unittest.TestCase):
    """`bundled_runtime_root` requires BOTH `bin/node.exe` and
    `node_modules/openclaw/openclaw.mjs` to exist under the directory
    `resource_path("runtime")` returns; otherwise it returns None."""

    def _mock_resource_path(self, temp_root):
        """Route resource_path("runtime") to temp_root, matching how
        bundled_runtime_root actually calls it."""
        def fake_resource_path(*parts):
            return Path(temp_root).joinpath(*parts)
        return mock.patch.object(super_pinkie, "resource_path", side_effect=fake_resource_path)

    def test_both_files_present_returns_runtime_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp) / "runtime"
            (runtime / "bin").mkdir(parents=True)
            (runtime / "bin" / "node.exe").write_bytes(b"")
            (runtime / "node_modules" / "openclaw").mkdir(parents=True)
            (runtime / "node_modules" / "openclaw" / "openclaw.mjs").write_bytes(b"")
            with self._mock_resource_path(tmp):
                result = super_pinkie.bundled_runtime_root()
        self.assertEqual(result, runtime)

    def test_only_node_exe_present_returns_none(self):
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp) / "runtime"
            (runtime / "bin").mkdir(parents=True)
            (runtime / "bin" / "node.exe").write_bytes(b"")
            # node_modules/openclaw/openclaw.mjs deliberately absent.
            with self._mock_resource_path(tmp):
                result = super_pinkie.bundled_runtime_root()
        self.assertIsNone(result)

    def test_only_openclaw_mjs_present_returns_none(self):
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp) / "runtime"
            (runtime / "node_modules" / "openclaw").mkdir(parents=True)
            (runtime / "node_modules" / "openclaw" / "openclaw.mjs").write_bytes(b"")
            # bin/node.exe deliberately absent.
            with self._mock_resource_path(tmp):
                result = super_pinkie.bundled_runtime_root()
        self.assertIsNone(result)

    def test_directory_entirely_missing_returns_none(self):
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp) / "runtime"  # never created
            with self._mock_resource_path(tmp):
                result = super_pinkie.bundled_runtime_root()
        self.assertIsNone(result)
        self.assertFalse(runtime.exists())

    def test_node_exe_present_as_directory_not_file_returns_none(self):
        # `.is_file()` must reject a directory masquerading as node.exe.
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp) / "runtime"
            (runtime / "bin" / "node.exe").mkdir(parents=True)
            (runtime / "node_modules" / "openclaw").mkdir(parents=True)
            (runtime / "node_modules" / "openclaw" / "openclaw.mjs").write_bytes(b"")
            with self._mock_resource_path(tmp):
                result = super_pinkie.bundled_runtime_root()
        self.assertIsNone(result)


if __name__ == "__main__":
    unittest.main()
