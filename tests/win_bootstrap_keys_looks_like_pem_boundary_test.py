"""Boundary tests for app/win_bootstrap_keys.py's `_looks_like_pem`.

`_looks_like_pem` is the gate `extract_from_js()` and `where()` use to decide
whether a candidate file's text is actually PEM key material before
returning it as the FanVPN decryption key -- a false positive would hand a
garbage string back to the caller as if it were a usable key, and a false
negative would make a real key file invisible to the search.

No existing test imports this module directly: tests/fanvpn_bridge_test.py
only ever replaces the whole `win_bootstrap_keys` module with a fake one
injected into sys.modules (see its SetUp, which sets
`self.keys = types.ModuleType("win_bootstrap_keys")` and mocks
`extract_from_js`), so the real `_looks_like_pem` has never actually run in
CI. This file imports the real module and pins its own three-substring
check directly:
  - all three markers ("BEGIN", "PRIVATE KEY", "END PRIVATE KEY") must be
    present, in any order and anywhere in the text;
  - the check is plain substring containment, not anchored or regex-based,
    so markers can appear multiple times, out of the realistic PEM order,
    or embedded inside other text;
  - it is case-sensitive: lowercase variants of the markers do not count.

Pure function on a string, no filesystem/network access.
"""
import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.win_bootstrap_keys import _looks_like_pem  # noqa: E402


class MissingMarkersReturnFalseTest(unittest.TestCase):
    """Any of the three markers missing means this is not PEM-shaped text."""

    def test_empty_string_returns_false(self):
        self.assertFalse(_looks_like_pem(""))

    def test_text_with_none_of_the_markers_returns_false(self):
        self.assertFalse(_looks_like_pem("just some ordinary javascript source"))

    def test_only_begin_marker_present_returns_false(self):
        self.assertFalse(_looks_like_pem("BEGIN of the file"))

    def test_begin_and_private_key_but_no_end_marker_returns_false(self):
        # "PRIVATE KEY" is present but "END PRIVATE KEY" (the longer,
        # specific marker) is not -- a dangling BEGIN block is not enough.
        self.assertFalse(_looks_like_pem("-----BEGIN PRIVATE KEY----- stuff with no end"))

    def test_private_key_phrase_alone_without_begin_or_end_returns_false(self):
        self.assertFalse(_looks_like_pem("this text just mentions a PRIVATE KEY in passing"))


class CaseSensitivityTest(unittest.TestCase):
    """The markers are matched as exact-case substrings."""

    def test_lowercase_markers_do_not_count(self):
        self.assertFalse(_looks_like_pem("begin private key ... end private key"))

    def test_mixed_case_markers_do_not_count(self):
        self.assertFalse(_looks_like_pem("Begin Private Key ... End Private Key"))

    def test_uppercase_markers_count(self):
        self.assertTrue(_looks_like_pem("BEGIN marker, PRIVATE KEY marker, END PRIVATE KEY marker"))


class SubstringContainmentNotOrderOrAnchoringTest(unittest.TestCase):
    """The check is `in` on the whole string: any order, any position, any
    amount of surrounding junk, and repeats are all accepted."""

    def test_realistic_pem_order_is_accepted(self):
        text = "header noise BEGIN stuff ... body ... END PRIVATE KEY footer noise"
        self.assertTrue(_looks_like_pem(text))

    def test_markers_out_of_realistic_order_still_match(self):
        # END appearing before BEGIN in the text is still accepted: the
        # function never checks relative position, only containment.
        text = "END PRIVATE KEY comes first here, BEGIN comes after"
        self.assertTrue(_looks_like_pem(text))

    def test_markers_embedded_inside_other_words_or_long_text_still_match(self):
        text = "noisenoiseBEGINnoise" + ("padding " * 50) + "PRIVATE KEYnoise END PRIVATE KEYnoisenoise"
        self.assertTrue(_looks_like_pem(text))

    def test_repeated_markers_still_match(self):
        text = "BEGIN BEGIN PRIVATE KEY PRIVATE KEY END PRIVATE KEY END PRIVATE KEY"
        self.assertTrue(_looks_like_pem(text))

    def test_very_long_text_with_markers_does_not_hang_or_crash(self):
        text = ("x" * 200_000) + "BEGIN" + ("y" * 200_000) + "PRIVATE KEY" + ("z" * 200_000) + "END PRIVATE KEY"
        self.assertTrue(_looks_like_pem(text))


if __name__ == "__main__":
    unittest.main()
