"""Boundary tests for app/inapp_browser.py's `browser_state_dir`,
`host_command`, and `control_script_path`.

All three are pure path/argument-assembly helpers with zero direct hits in
tests/*.py (grep across the repo). `host_command` branches on `sys.frozen`
to decide whether to re-invoke the frozen executable directly or launch the
source entry point via `super_pinkie.py`; `control_script_path` walks an
ordered list of candidate locations (an explicit resource_root, a frozen
`sys._MEIPASS`, then a hardcoded macOS desktop fallback) and returns the
first one that exists as a file.

Uses tempfile.TemporaryDirectory and mocks sys.frozen/sys._MEIPASS/
pathlib.Path.is_file; never starts a real browser or touches the real
installed app.
"""
import sys
import tempfile
from pathlib import Path
from unittest import mock
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import inapp_browser  # noqa: E402


class BrowserStateDirTest(unittest.TestCase):
    """`browser_state_dir` is a pure join: state_root / "inapp-browser"."""

    def test_joins_inapp_browser_under_state_root(self):
        result = inapp_browser.browser_state_dir(Path("/fake/state"))
        self.assertEqual(result, Path("/fake/state") / "inapp-browser")

    def test_does_not_create_the_directory(self):
        # It is a pure path computation -- no side effects on disk.
        with tempfile.TemporaryDirectory() as tmp:
            state_root = Path(tmp) / "state"
            result = inapp_browser.browser_state_dir(state_root)
            self.assertEqual(result, state_root / "inapp-browser")
            self.assertFalse(result.exists())
            self.assertFalse(state_root.exists())

    def test_nested_relative_state_root_is_preserved_as_given(self):
        result = inapp_browser.browser_state_dir(Path("relative") / "nested" / "root")
        self.assertEqual(result, Path("relative") / "nested" / "root" / "inapp-browser")


class HostCommandTest(unittest.TestCase):
    """`host_command` branches on `sys.frozen` to build the subprocess
    argv for launching the browser host."""

    def test_frozen_reinvokes_executable_directly(self):
        with mock.patch.object(sys, "frozen", True, create=True), \
                mock.patch.object(sys, "executable", "/fake/dir/Pinkie.exe"):
            result = inapp_browser.host_command(["--port", "1234"])
        self.assertEqual(result, ["/fake/dir/Pinkie.exe", "--inapp-browser-host", "--port", "1234"])

    def test_not_frozen_launches_super_pinkie_entry_point(self):
        with mock.patch.object(sys, "frozen", False, create=True), \
                mock.patch.object(sys, "executable", "/fake/python"):
            result = inapp_browser.host_command(["--port", "1234"])
        expected_entry = Path(inapp_browser.__file__).resolve().parent / "super_pinkie.py"
        self.assertEqual(result, ["/fake/python", str(expected_entry), "--inapp-browser-host", "--port", "1234"])

    def test_empty_arguments_list_still_has_the_fixed_flag(self):
        with mock.patch.object(sys, "frozen", True, create=True), \
                mock.patch.object(sys, "executable", "/fake/dir/Pinkie.exe"):
            result = inapp_browser.host_command([])
        self.assertEqual(result, ["/fake/dir/Pinkie.exe", "--inapp-browser-host"])

    def test_multiple_arguments_preserve_order(self):
        with mock.patch.object(sys, "frozen", True, create=True), \
                mock.patch.object(sys, "executable", "/fake/dir/Pinkie.exe"):
            result = inapp_browser.host_command(["a", "b", "c"])
        self.assertEqual(result, ["/fake/dir/Pinkie.exe", "--inapp-browser-host", "a", "b", "c"])

    def test_missing_frozen_attribute_behaves_as_not_frozen(self):
        had_frozen = hasattr(sys, "frozen")
        saved = getattr(sys, "frozen", None)
        if had_frozen:
            del sys.frozen
        try:
            with mock.patch.object(sys, "executable", "/fake/python"):
                result = inapp_browser.host_command(["x"])
        finally:
            if had_frozen:
                sys.frozen = saved
        expected_entry = Path(inapp_browser.__file__).resolve().parent / "super_pinkie.py"
        self.assertEqual(result, ["/fake/python", str(expected_entry), "--inapp-browser-host", "x"])


class ControlScriptPathTest(unittest.TestCase):
    """`control_script_path` tries, in order: an explicit resource_root,
    then `sys._MEIPASS` (when frozen), then a hardcoded macOS desktop
    fallback -- returning the first candidate that exists as a file, or
    None if none do."""

    def _clear_meipass(self):
        """Temporarily remove sys._MEIPASS; returns (had_it, saved_value)."""
        had = hasattr(sys, "_MEIPASS")
        saved = getattr(sys, "_MEIPASS", None)
        if had:
            del sys._MEIPASS
        return had, saved

    def _restore_meipass(self, had, saved):
        if had:
            sys._MEIPASS = saved

    def test_resource_root_candidate_used_when_file_exists_there(self):
        had, saved = self._clear_meipass()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                script_dir = Path(tmp) / "inapp-browser"
                script_dir.mkdir(parents=True)
                script = script_dir / "BrowserControl.js"
                script.write_bytes(b"")
                result = inapp_browser.control_script_path(Path(tmp))
            self.assertEqual(result, script)
        finally:
            self._restore_meipass(had, saved)

    def test_resource_root_missing_file_falls_through_to_meipass(self):
        with tempfile.TemporaryDirectory() as resource_tmp, \
                tempfile.TemporaryDirectory() as meipass_tmp:
            # resource_root given but the file is NOT there.
            meipass_script_dir = Path(meipass_tmp) / "inapp-browser"
            meipass_script_dir.mkdir(parents=True)
            meipass_script = meipass_script_dir / "BrowserControl.js"
            meipass_script.write_bytes(b"")
            with mock.patch.object(sys, "_MEIPASS", meipass_tmp, create=True):
                result = inapp_browser.control_script_path(Path(resource_tmp))
        self.assertEqual(result, meipass_script)

    def test_resource_root_none_skips_straight_to_meipass(self):
        with tempfile.TemporaryDirectory() as meipass_tmp:
            meipass_script_dir = Path(meipass_tmp) / "inapp-browser"
            meipass_script_dir.mkdir(parents=True)
            meipass_script = meipass_script_dir / "BrowserControl.js"
            meipass_script.write_bytes(b"")
            with mock.patch.object(sys, "_MEIPASS", meipass_tmp, create=True):
                result = inapp_browser.control_script_path(None)
        self.assertEqual(result, meipass_script)

    def test_no_candidates_exist_returns_none(self):
        had, saved = self._clear_meipass()
        try:
            with tempfile.TemporaryDirectory() as tmp, \
                    mock.patch("pathlib.Path.is_file", return_value=False):
                # resource_root given but forced to "not a file" everywhere,
                # including the hardcoded macOS fallback.
                result = inapp_browser.control_script_path(Path(tmp))
            self.assertIsNone(result)
        finally:
            self._restore_meipass(had, saved)

    def test_falls_back_to_hardcoded_macos_path_when_others_absent(self):
        # With resource_root=None and no _MEIPASS, the function falls
        # through to the real repo-relative macOS fallback path, which
        # exists in this checkout -- exercising the real final candidate
        # rather than mocking it away.
        had, saved = self._clear_meipass()
        try:
            result = inapp_browser.control_script_path(None)
            expected = (
                Path(inapp_browser.__file__).resolve().parents[1]
                / "desktop" / "macos" / "pinkie" / "Sources" / "BrowserControl.js"
            )
            self.assertEqual(result, expected)
            self.assertTrue(expected.is_file())
        finally:
            self._restore_meipass(had, saved)

    def test_meipass_without_the_file_falls_through_to_macos_fallback(self):
        had, saved = self._clear_meipass()
        try:
            with tempfile.TemporaryDirectory() as meipass_tmp:
                # _MEIPASS is set but has no inapp-browser/BrowserControl.js.
                with mock.patch.object(sys, "_MEIPASS", meipass_tmp, create=True):
                    result = inapp_browser.control_script_path(None)
            expected = (
                Path(inapp_browser.__file__).resolve().parents[1]
                / "desktop" / "macos" / "pinkie" / "Sources" / "BrowserControl.js"
            )
            self.assertEqual(result, expected)
        finally:
            self._restore_meipass(had, saved)


if __name__ == "__main__":
    unittest.main()
