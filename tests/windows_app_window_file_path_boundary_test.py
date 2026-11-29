"""app/windows_app_window.py: boundary tests for the file: URL helpers that
back navigation_allowed()'s file:// branch -- _file_path and _app_folders.

Neither windows_app_window_test.py nor windows_app_window_boundary_test.py
calls these two by name today; they are only reached indirectly through
navigation_allowed()'s file: branch with already-well-formed inputs. These
pin the parsing/normalization edge cases directly:

  - _file_path: non-file schemes and a non-empty, non-localhost netloc both
    return None (a UNC-style file:// URL must never be treated as local);
    percent-escaped non-ASCII path segments are unquoted before compare;
    posixpath.normpath collapses '..' and doubled slashes; the result is
    lower-cased on this platform (os.name == 'nt' here), matching the
    case-insensitive comparison navigation_allowed() relies on.
  - _app_folders: both Path.absolute() and Path.resolve() spellings are
    returned, in that order, with duplicates removed when they agree; a
    resolve() failure (OSError/ValueError, e.g. a broken junction) must not
    drop the absolute() spelling or raise -- a missing directory is handled
    the same way, since resolve() does not require the path to exist.

No window, browser, or real file I/O against product paths is created here;
Path.resolve()/absolute() only touch the filesystem to read a junction/symlink
target, which is exactly the behavior under test.
"""

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app import windows_app_window as appwin


def _abs_path(*parts):
    """A path guaranteed absolute on whatever platform runs this suite.

    AppFoldersTest mocks Path.absolute()/Path.resolve() to return fixed
    values, and _file_path()/as_uri() both require an absolute path. A
    Windows-style literal like Path("C:/apps/w0") is only absolute under
    WindowsPath; under PosixPath (as on the Linux CI legs) it is relative,
    so as_uri() raises ValueError -- which _app_folders() itself swallows,
    silently turning every mocked folder into zero results. Anchoring to
    the platform temp dir keeps the mocked values absolute everywhere.
    """
    return Path(tempfile.gettempdir()).absolute().joinpath(*parts)


class FilePathTest(unittest.TestCase):
    def test_non_file_scheme_returns_none(self):
        self.assertIsNone(appwin._file_path("https://example.com/index.html"))

    def test_scheme_is_case_insensitive(self):
        self.assertEqual(
            appwin._file_path("FILE:///C:/apps/w0/index.html"),
            appwin._file_path("file:///C:/apps/w0/index.html"),
        )

    def test_empty_netloc_is_accepted(self):
        self.assertIsNotNone(appwin._file_path("file:///C:/apps/w0/index.html"))

    def test_localhost_netloc_is_accepted(self):
        self.assertEqual(
            appwin._file_path("file://localhost/C:/apps/w0/index.html"),
            appwin._file_path("file:///C:/apps/w0/index.html"),
        )

    def test_localhost_netloc_is_case_insensitive(self):
        self.assertEqual(
            appwin._file_path("file://LOCALHOST/C:/apps/w0/index.html"),
            appwin._file_path("file:///C:/apps/w0/index.html"),
        )

    def test_non_empty_non_localhost_netloc_returns_none(self):
        # a UNC-style file://server/share URL must never compare equal to a
        # local app folder -- treating it as local would let a page escape
        # navigation_allowed()'s file: sandbox onto a network share.
        self.assertIsNone(appwin._file_path("file://server/share/index.html"))

    def test_percent_escaped_non_ascii_is_unquoted(self):
        # '%E4%BD%9C%E5%93%81' is '作品' utf-8 percent-escaped.
        escaped = appwin._file_path("file:///C:/apps/%E4%BD%9C%E5%93%81/index.html")
        literal = appwin._file_path("file:///C:/apps/作品/index.html")
        self.assertEqual(escaped, literal)
        self.assertIn("作品", escaped)

    def test_dot_dot_segments_are_collapsed(self):
        self.assertEqual(
            appwin._file_path("file:///C:/apps/w0/../w0/index.html"),
            appwin._file_path("file:///C:/apps/w0/index.html"),
        )

    def test_doubled_slashes_are_collapsed(self):
        self.assertEqual(
            appwin._file_path("file:///C:/apps//w0///index.html"),
            appwin._file_path("file:///C:/apps/w0/index.html"),
        )

    def test_result_is_lower_cased_on_this_platform(self):
        # this suite only runs where os.name == 'nt' (windows-build /
        # windows-checks CI, and the Windows dev box this was written on);
        # guard it anyway so a future non-Windows CI leg skips cleanly
        # instead of failing on a platform-specific assertion.
        if os.name != "nt":
            self.skipTest("case-folding of the result is Windows-only")
        self.assertEqual(
            appwin._file_path("file:///C:/Apps/W0/Index.HTML"),
            appwin._file_path("file:///c:/apps/w0/index.html"),
        )


class AppFoldersTest(unittest.TestCase):
    def test_returns_both_spellings_without_duplicates(self):
        absolute_mock = _abs_path("absolute", "w0")
        resolved_mock = _abs_path("resolved", "w0")
        with mock.patch.object(Path, "absolute", lambda self: absolute_mock), \
             mock.patch.object(Path, "resolve", lambda self: resolved_mock):
            folders = appwin._app_folders("C:/apps/w0")
        self.assertEqual(len(folders), 2)
        absolute_path = appwin._file_path(absolute_mock.as_uri())
        resolved_path = appwin._file_path(resolved_mock.as_uri())
        self.assertEqual(folders, [absolute_path, resolved_path])

    def test_agreeing_spellings_are_deduplicated(self):
        same_mock = _abs_path("apps", "w0")
        with mock.patch.object(Path, "absolute", lambda self: same_mock), \
             mock.patch.object(Path, "resolve", lambda self: same_mock):
            folders = appwin._app_folders("C:/apps/w0")
        self.assertEqual(len(folders), 1)

    def test_resolve_failure_keeps_the_absolute_spelling(self):
        absolute_mock = _abs_path("apps", "w0")

        def failing_resolve(self):
            raise OSError("broken junction")

        with mock.patch.object(Path, "absolute", lambda self: absolute_mock), \
             mock.patch.object(Path, "resolve", failing_resolve):
            folders = appwin._app_folders("C:/apps/w0")
        self.assertEqual(len(folders), 1)
        self.assertEqual(folders[0], appwin._file_path(absolute_mock.as_uri()))

    def test_resolve_value_error_is_also_tolerated(self):
        absolute_mock = _abs_path("apps", "w0")

        def failing_resolve(self):
            raise ValueError("bad path")

        with mock.patch.object(Path, "absolute", lambda self: absolute_mock), \
             mock.patch.object(Path, "resolve", failing_resolve):
            folders = appwin._app_folders("C:/apps/w0")
        self.assertEqual(len(folders), 1)

    def test_missing_directory_does_not_raise(self):
        # resolve()/absolute() are pure path operations that do not require
        # the target to exist; a since-uninstalled app's folder must still
        # produce folder strings, not raise. On a plain missing path
        # absolute() and resolve() agree (no symlink/junction involved), so
        # dedup collapses them to one entry -- the guarantee under test is
        # "no exception and a usable result", not a specific count.
        folders = appwin._app_folders("C:/apps/does-not-exist-w0")
        self.assertGreaterEqual(len(folders), 1)
        self.assertTrue(all(folders))


if __name__ == "__main__":
    unittest.main()
