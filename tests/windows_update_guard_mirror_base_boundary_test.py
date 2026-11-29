"""Boundary tests for app/windows_update_guard.py's `_mirror_base`.

`_mirror_base` turns one entry of update-mirrors.json (a bucket or a proxy
base URL) into a clean "https://host/path/" root update_mirrors() can safely
concatenate a manifest or asset filename onto, or returns "" to drop a bad
entry instead of building a broken download URL. None of the existing
windows_update_guard test files (windows_update_guard_hotspot_test.py's
MirrorSettingsTest, windows_update_guard_tamper_boundary_test.py) call
_mirror_base directly -- they only assert on the routes update_mirrors()
builds from already-valid bases. This file pins _mirror_base's own
accept/reject boundary and its exactly-one-trailing-slash normalization in
isolation, so a change to the gate (scheme, hostname, query, fragment check)
or to the slash logic fails here first instead of surfacing only as a
corrupted download URL at update time.

Pure function, no filesystem/network/subprocess: runs anywhere Python runs.
"""
import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.windows_update_guard import _mirror_base  # noqa: E402


class RejectedInputsReturnEmptyStringTest(unittest.TestCase):
    """Anything that is not a clean https://host[/path] root comes back as ""
    so update_mirrors() drops the entry instead of building a bad URL from it."""

    def test_empty_or_none_or_blank_returns_empty(self):
        for value in ("", None, "   ", "\t\n"):
            with self.subTest(value=value):
                self.assertEqual(_mirror_base(value), "")

    def test_non_https_scheme_returns_empty(self):
        for value in ("http://a.example.com", "ftp://a.example.com/", "[REDACTED_CONN_STRING]://a.example.com/"):
            with self.subTest(value=value):
                self.assertEqual(_mirror_base(value), "")

    def test_missing_hostname_returns_empty(self):
        for value in ("https://", "https:///path", "https:"):
            with self.subTest(value=value):
                self.assertEqual(_mirror_base(value), "")

    def test_a_query_string_returns_empty(self):
        self.assertEqual(_mirror_base("https://a.example.com/sp?sig=1"), "")

    def test_a_fragment_returns_empty(self):
        self.assertEqual(_mirror_base("https://a.example.com/sp#x"), "")

    def test_a_non_string_value_is_coerced_and_then_rejected(self):
        # str(123) == "123": no scheme/hostname survive urlparse, so this
        # still hits the same reject path rather than raising.
        self.assertEqual(_mirror_base(123), "")


class AcceptedInputsGetExactlyOneTrailingSlashTest(unittest.TestCase):
    """A clean https root is trimmed and normalized to end with exactly one
    '/', never zero and never doubled when one is already there."""

    def test_surrounding_whitespace_is_trimmed_before_the_checks(self):
        self.assertEqual(_mirror_base("  https://a.example.com  "), "https://a.example.com/")

    def test_a_bare_host_with_no_trailing_slash_gets_one_appended(self):
        self.assertEqual(_mirror_base("https://a.example.com"), "https://a.example.com/")

    def test_a_host_that_already_ends_in_slash_is_not_doubled(self):
        self.assertEqual(_mirror_base("https://a.example.com/"), "https://a.example.com/")

    def test_a_path_with_no_trailing_slash_gets_one_appended(self):
        self.assertEqual(_mirror_base("https://a.example.com/sp"), "https://a.example.com/sp/")

    def test_a_path_that_already_ends_in_slash_is_not_doubled(self):
        self.assertEqual(_mirror_base("https://a.example.com/sp/"), "https://a.example.com/sp/")

    def test_hostname_case_is_preserved_not_normalized(self):
        # _mirror_base only checks parsed.hostname for presence/validity; the
        # returned value is the original (trimmed) string, not a lower-cased
        # host, so a mixed-case host round-trips unchanged except for the slash.
        self.assertEqual(_mirror_base("https://A.Example.COM"), "https://A.Example.COM/")


if __name__ == "__main__":
    unittest.main()
