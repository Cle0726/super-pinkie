"""Boundary tests for app/browser_proxy.py's `_flag`.

`_flag` extracts the `--xxx` part of a chromium command-line argument like
`--proxy-server=http://host:port` so two call sites in the same file can
compare it against a whitelist: the "already owned by the user" detector in
`apply_to_config()` (line ~133, `_flag(arg) in PROXY_FLAGS`) and the
"routed through a proxy" check (line ~149, `_flag(arg) in (...)`). Both
sites only ever feed it args that already look like `--known-flag=value`,
so the existing browser_proxy_test.py (which drives apply_to_config() and
wanted_args() end to end) never exercises `_flag`'s own edge cases: a bare
flag with no `=`, mixed case, surrounding whitespace, a value that itself
contains `=`, or a non-string argument. A full-text grep of tests/*.py for
the bare name `_flag` has zero direct hits. This file pins the function's
own behavior directly, so a change to its split/strip/lower order can't
silently break the whitelist comparisons above without failing here first.

Pure function, no network/filesystem/subprocess: runs anywhere Python runs.
"""
import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.browser_proxy import _flag  # noqa: E402


class FlagExtractionTest(unittest.TestCase):
    """Standard `--flag=value` arguments are cut at the first `=`."""

    def test_standard_flag_with_value_keeps_only_flag_name(self):
        self.assertEqual(_flag("--proxy-server=http://x"), "--proxy-server")

    def test_bare_flag_with_no_equals_sign_returns_itself(self):
        # No "=" at all: split("=", 1) yields a single-element list, so the
        # whole argument (lowercased) comes back unchanged.
        self.assertEqual(_flag("--proxy-auto-detect"), "--proxy-auto-detect")


class CaseInsensitivityTest(unittest.TestCase):
    """The comparison against PROXY_FLAGS / the routed-flags tuple is
    case-insensitive because _flag lowercases its result."""

    def test_mixed_case_flag_is_normalized_to_lowercase(self):
        self.assertEqual(_flag("--Proxy-Server=x"), "--proxy-server")

    def test_all_uppercase_flag_is_normalized_to_lowercase(self):
        self.assertEqual(_flag("--PROXY-AUTO-DETECT"), "--proxy-auto-detect")


class WhitespaceHandlingTest(unittest.TestCase):
    """Leading/trailing whitespace on the whole argument is stripped from
    the extracted flag name."""

    def test_surrounding_whitespace_is_stripped(self):
        self.assertEqual(_flag("  --proxy-server=x  "), "--proxy-server")

    def test_surrounding_whitespace_with_no_equals_is_stripped(self):
        self.assertEqual(_flag("  --proxy-auto-detect  "), "--proxy-auto-detect")

    def test_internal_whitespace_before_equals_is_preserved_then_stripped(self):
        # strip() only removes leading/trailing whitespace of the piece
        # before "=", so interior whitespace next to the flag name survives
        # the split but is still caught by the outer strip() because it
        # sits at the edge of that first piece.
        self.assertEqual(_flag("--proxy-server ="), "--proxy-server")


class ValueContainingEqualsTest(unittest.TestCase):
    """split("=", 1) only breaks on the *first* "=", so a value that itself
    contains "=" does not change which piece becomes the flag name."""

    def test_value_with_embedded_equals_splits_on_first_occurrence_only(self):
        self.assertEqual(_flag("--proxy-server=http://a=b"), "--proxy-server")

    def test_value_with_multiple_embedded_equals_still_splits_on_first(self):
        self.assertEqual(_flag("--A=b=c=d"), "--a")


class NonStringInputTest(unittest.TestCase):
    """Non-string arguments are coerced with str() before processing, so
    _flag never raises for the int/None/float inputs a malformed config
    list could contain."""

    def test_integer_input_is_stringified_first(self):
        self.assertEqual(_flag(42), "42")

    def test_none_input_is_stringified_to_the_word_none(self):
        self.assertEqual(_flag(None), "none")

    def test_float_input_is_stringified_first(self):
        self.assertEqual(_flag(3.5), "3.5")

    def test_bool_input_is_stringified_first(self):
        self.assertEqual(_flag(True), "true")


class EmptyAndEdgeInputTest(unittest.TestCase):
    """Degenerate strings reduce to an empty flag name rather than raising."""

    def test_empty_string_returns_empty_string(self):
        self.assertEqual(_flag(""), "")

    def test_whitespace_only_string_returns_empty_string(self):
        self.assertEqual(_flag("   "), "")

    def test_lone_equals_sign_returns_empty_string(self):
        self.assertEqual(_flag("="), "")

    def test_leading_equals_sign_returns_empty_string_for_flag_part(self):
        # "=foo".split("=", 1) -> ["", "foo"]; the flag-name piece is empty.
        self.assertEqual(_flag("=foo"), "")

    def test_trailing_equals_sign_with_empty_value_returns_flag_name(self):
        self.assertEqual(_flag("--FOO="), "--foo")


if __name__ == "__main__":
    unittest.main()
