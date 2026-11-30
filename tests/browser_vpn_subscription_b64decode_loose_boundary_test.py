"""Boundary tests for app/browser_vpn_subscription.py's `b64decode_loose`.

`b64decode_loose` is the permissive base64 decoder `maybe_base64`/`b64text`
lean on to recognize a subscription body or a link fragment that was base64
encoded with the URL-safe alphabet and/or stripped of its padding: it
swaps `-`/`_` back to `+`/`/`, pads out to a multiple of 4, then decodes with
`validate=True` so a non-base64 character still gets rejected instead of
silently "fixed up" by Python's lenient default decoder. The existing
browser_vpn_subscription_test.py (ParseLinksTest/ClashYamlTest/
ErrorMessageTest) only exercises this function indirectly through
parse_subscription()/maybe_base64()/parse_link()/b64text() with already
plausible subscription text; none of them call b64decode_loose directly or
probe its own accept/reject boundary. This file pins that boundary --
including the empty-string edge case (returns b'' from an empty-but-valid
decode, not None) and the one case the function does not guard (non-string
input surfaces its own AttributeError rather than being swallowed) -- so a
change to the alphabet translation, the padding math, or the validate=True
strictness fails here first instead of surfacing only as a silently
misparsed subscription.

Pure function, no network: runs anywhere Python runs.
"""
import base64
import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.browser_vpn_subscription import b64decode_loose  # noqa: E402


class UrlSafeAlphabetAndPaddingTest(unittest.TestCase):
    """The URL-safe `-`/`_` alphabet is translated back to standard `+`/`/`
    (anywhere in the string, not just at the edges) before decoding, and
    missing padding is restored by `-len(value) % 4` rather than requiring
    the caller to supply it."""

    def test_standard_base64_with_padding_decodes(self):
        self.assertEqual(b64decode_loose(base64.b64encode(b"hello world").decode()),
                          b"hello world")

    def test_urlsafe_alphabet_without_padding_decodes(self):
        encoded = base64.urlsafe_b64encode(b"hello world").decode().rstrip("=")
        self.assertEqual(b64decode_loose(encoded), b"hello world")

    def test_standard_alphabet_without_padding_decodes(self):
        encoded = base64.b64encode(b"hello world").decode().rstrip("=")
        self.assertEqual(b64decode_loose(encoded), b"hello world")

    def test_dash_and_underscore_translated_anywhere_in_string(self):
        # Bytes chosen so the URL-safe encoding contains '-' and '_' in the
        # middle of the string, not just where padding would have been.
        payload = b"\xfb\xff\xfe"
        encoded = base64.urlsafe_b64encode(payload).decode()
        self.assertIn("-", encoded)
        self.assertIn("_", encoded)
        self.assertEqual(b64decode_loose(encoded), payload)

    def test_leading_and_trailing_whitespace_is_stripped(self):
        encoded = base64.b64encode(b"hello").decode()
        self.assertEqual(b64decode_loose(f"  {encoded}  "), b"hello")

    def test_long_string_decodes_without_crashing(self):
        payload = b"x" * 10000
        encoded = base64.b64encode(payload).decode()
        result = b64decode_loose(encoded)
        self.assertEqual(result, payload)


class RejectedInputReturnsNoneTest(unittest.TestCase):
    """Anything that cannot be padded into valid, strict base64 comes back
    None rather than raising or silently decoding garbage."""

    def test_length_that_cannot_be_fixed_by_padding_returns_none(self):
        # "ABCDE" (len 5) pads to "ABCDE===" (len 8); 3 trailing '=' after
        # non-padding content it is not a legal padding count, so
        # validate=True rejects it.
        self.assertIsNone(b64decode_loose("ABCDE"))

    def test_single_padding_only_or_all_padding_returns_none(self):
        for value in ("A", "===="):
            with self.subTest(value=value):
                self.assertIsNone(b64decode_loose(value))

    def test_internal_whitespace_is_not_stripped_and_rejects(self):
        # Only leading/trailing whitespace is removed by .strip(); a space
        # in the middle is not a valid base64 character under validate=True.
        self.assertIsNone(b64decode_loose("AB CD"))

    def test_character_outside_base64_alphabet_returns_none(self):
        self.assertIsNone(b64decode_loose("AB*="))

    def test_non_ascii_characters_return_none(self):
        self.assertIsNone(b64decode_loose("你好"))

    def test_empty_string_decodes_to_empty_bytes_not_none(self):
        # "" pads to "" (0 % 4 == 0) and base64.b64decode("", validate=True)
        # succeeds with b"" -- document the real falsy-but-not-None result
        # so a caller doing `if b64decode_loose(x) is None` isn't surprised.
        result = b64decode_loose("")
        self.assertEqual(result, b"")
        self.assertIsNotNone(result)


class NonStringInputRaisesRatherThanSilentlyNoneTest(unittest.TestCase):
    """The function has no type guard: it calls .strip() on its argument
    immediately, so None or a non-string surfaces its own AttributeError
    instead of being swallowed into None. Pinning this documents the real
    contract so a future change that adds a type check (turning these into
    None) is a visible, deliberate change."""

    def test_none_raises_attribute_error(self):
        with self.assertRaises(AttributeError):
            b64decode_loose(None)

    def test_int_raises_attribute_error(self):
        with self.assertRaises(AttributeError):
            b64decode_loose(123)


if __name__ == "__main__":
    unittest.main()
