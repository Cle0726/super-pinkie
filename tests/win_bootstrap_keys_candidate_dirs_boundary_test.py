"""Boundary tests for app/win_bootstrap_keys.py's `_candidate_dirs()`.

`_candidate_dirs()` builds the ordered list of directories `extract_from_js()`
and `where()` search for the FanVPN decryption key (`_key.pem` or
`background.js`). tests/fanvpn_bridge_test.py only ever replaces the whole
`win_bootstrap_keys` module with a fake one injected into `sys.modules`, so
this function's own directory-building logic -- the frozen vs. non-frozen
`sys._MEIPASS` fallback, and the `Path.home()` `RuntimeError` guard -- has
never actually run in CI.

Uses `mock.patch.object` on `sys._MEIPASS` and `Path.home`, plus
`tempfile.TemporaryDirectory`; never reads a real `HOME`/`USERPROFILE`
directory or a real key file. `_candidate_dirs()` does no filesystem I/O of
its own (it only builds `Path` objects), so none of these candidate
directories need to exist on disk.
"""
import sys
import tempfile
from pathlib import Path
from unittest import mock
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app import win_bootstrap_keys  # noqa: E402


def _clear_meipass():
    """Remove sys._MEIPASS if a previous test (or a real frozen run) left it set."""
    if hasattr(sys, "_MEIPASS"):
        del sys._MEIPASS


class NonFrozenOrderAndCompositionTest(unittest.TestCase):
    """Without `sys._MEIPASS` set, `root` falls back to `here` itself, so the
    list contains a real duplicate (`here/fanvpn` appears twice) and the six
    entries come back in a fixed order."""

    def setUp(self):
        _clear_meipass()
        self.here = Path(win_bootstrap_keys.__file__).resolve().parent

    def test_order_and_values_without_meipass(self):
        fake_home = Path("/fake/home/dir")
        with mock.patch.object(Path, "home", return_value=fake_home):
            dirs = win_bootstrap_keys._candidate_dirs()

        self.assertEqual(
            dirs,
            [
                self.here / "fanvpn",
                self.here,
                self.here.parent / "resources" / "fanvpn",
                self.here / "resources" / "fanvpn",
                self.here / "fanvpn",
                fake_home / ".openclaw" / "fanvpn",
            ],
        )

    def test_root_falls_back_to_here_so_first_and_fifth_entry_duplicate(self):
        with mock.patch.object(Path, "home", return_value=Path("/fake/home")):
            dirs = win_bootstrap_keys._candidate_dirs()
        # Index 0 is here/fanvpn, index 4 is root/fanvpn; with no _MEIPASS,
        # root == here, so these two entries are literally identical paths.
        # The function performs no de-duplication: both are kept as-is.
        self.assertEqual(dirs[0], dirs[4])
        self.assertEqual(len(dirs), 6)

    def test_second_and_fourth_resources_entries_are_not_duplicates(self):
        # dirs[2] is here.parent/resources/fanvpn (sibling of app/, the
        # packaged layout); dirs[3] is root/resources/fanvpn ==
        # here/resources/fanvpn (nested inside app/ itself). These differ --
        # only the plain "fanvpn" pair (indices 0 and 4) collides.
        with mock.patch.object(Path, "home", return_value=Path("/fake/home")):
            dirs = win_bootstrap_keys._candidate_dirs()
        self.assertNotEqual(dirs[2], dirs[3])


class FrozenMeipassTest(unittest.TestCase):
    """With `sys._MEIPASS` set (a frozen PyInstaller build), `root` uses that
    path instead of `here`, so the MEIPASS-rooted entries no longer collide
    with the source-tree entries."""

    def setUp(self):
        self.here = Path(win_bootstrap_keys.__file__).resolve().parent

    def tearDown(self):
        _clear_meipass()

    def test_meipass_entries_use_meipass_not_here(self):
        with mock.patch.object(sys, "_MEIPASS", "/fake/meipass", create=True), \
                mock.patch.object(Path, "home", return_value=Path("/fake/home")):
            dirs = win_bootstrap_keys._candidate_dirs()

        self.assertEqual(dirs[3], Path("/fake/meipass") / "resources" / "fanvpn")
        self.assertEqual(dirs[4], Path("/fake/meipass") / "fanvpn")
        # No longer duplicates of the here-based entries once MEIPASS diverges.
        self.assertNotEqual(dirs[4], dirs[0])
        self.assertNotEqual(dirs[3], dirs[2])

    def test_here_based_entries_unaffected_by_meipass(self):
        with mock.patch.object(sys, "_MEIPASS", "/fake/meipass", create=True), \
                mock.patch.object(Path, "home", return_value=Path("/fake/home")):
            dirs = win_bootstrap_keys._candidate_dirs()
        self.assertEqual(dirs[0], self.here / "fanvpn")
        self.assertEqual(dirs[1], self.here)
        self.assertEqual(dirs[2], self.here.parent / "resources" / "fanvpn")


class HomeDirectoryGuardTest(unittest.TestCase):
    """`Path.home()` can raise `RuntimeError` in environments with no HOME/
    USERPROFILE set; `_candidate_dirs()` must swallow that and simply omit
    the `.openclaw/fanvpn` candidate instead of propagating the error."""

    def setUp(self):
        _clear_meipass()

    def test_runtime_error_from_home_omits_last_candidate_without_raising(self):
        with mock.patch.object(Path, "home", side_effect=RuntimeError("no home")):
            dirs = win_bootstrap_keys._candidate_dirs()
        here = Path(win_bootstrap_keys.__file__).resolve().parent
        self.assertEqual(
            dirs,
            [
                here / "fanvpn",
                here,
                here.parent / "resources" / "fanvpn",
                here / "resources" / "fanvpn",
                here / "fanvpn",
            ],
        )
        self.assertEqual(len(dirs), 5)

    def test_successful_home_appends_openclaw_fanvpn_as_last_entry(self):
        with tempfile.TemporaryDirectory() as tmp:
            fake_home = Path(tmp)
            with mock.patch.object(Path, "home", return_value=fake_home):
                dirs = win_bootstrap_keys._candidate_dirs()
        self.assertEqual(dirs[-1], fake_home / ".openclaw" / "fanvpn")
        self.assertEqual(len(dirs), 6)

    def test_empty_home_path_still_appends_fanvpn_suffix_without_raising(self):
        # An empty-string HOME/USERPROFILE value (the env var is set but
        # blank) can make Path.home() resolve to Path("") in some
        # environments; the function must still append ".openclaw"/"fanvpn"
        # rather than erroring out or dropping the suffix.
        with mock.patch.object(Path, "home", return_value=Path("")):
            dirs = win_bootstrap_keys._candidate_dirs()
        self.assertEqual(dirs[-1], Path("") / ".openclaw" / "fanvpn")
        self.assertEqual(str(dirs[-1]), str(Path(".openclaw") / "fanvpn"))
        self.assertEqual(len(dirs), 6)


class MissingDirectoriesOnDiskTest(unittest.TestCase):
    """`_candidate_dirs()` never touches the filesystem -- it only builds
    `Path` objects, so missing directories (the common case: most of the six
    candidates don't exist on a given machine) must not raise or filter
    anything out at this layer; existence checking is `extract_from_js()`'s
    job, not this function's."""

    def setUp(self):
        _clear_meipass()

    def test_returns_all_candidates_even_when_none_exist_on_disk(self):
        with tempfile.TemporaryDirectory() as tmp:
            nonexistent_home = Path(tmp) / "does" / "not" / "exist"
            with mock.patch.object(Path, "home", return_value=nonexistent_home):
                dirs = win_bootstrap_keys._candidate_dirs()
        self.assertEqual(len(dirs), 6)
        for d in dirs:
            self.assertIsInstance(d, Path)
        # None of these need to exist; the function performs no filesystem I/O.
        self.assertFalse(nonexistent_home.exists())

    def test_result_type_is_plain_list_of_path_objects(self):
        with mock.patch.object(Path, "home", return_value=Path("/fake/home")):
            dirs = win_bootstrap_keys._candidate_dirs()
        self.assertIsInstance(dirs, list)
        for d in dirs:
            self.assertIsInstance(d, Path)


if __name__ == "__main__":
    unittest.main()
