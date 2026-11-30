"""Boundary tests for app/config_repair.py's `_split`.

`_split` turns a dotted/bracketed config path (``"browser.ssrfPolicy"``,
``"agents.list[0].model"``) into the list of dict keys and list indices
`replace_subtree`/`_get` walk down the config tree with. The existing
tests (invoked only indirectly through `replace_subtree`) all pass clean,
well-formed paths like ``"browser.ssrfPolicy"`` or ``"gateway"``; none of
them call `_split` directly or probe its own regex-splitting boundary:
bracket indices, consecutive/leading/trailing dots, a non-digit bracket
body, non-string input, or the empty/`"<root>"`/`None` short-circuit. This
file pins that boundary -- including the one behavior that is easy to get
wrong in a future refactor: a non-digit bracket body (``"a[x]"``) does not
raise and does not keep the brackets as part of the name, because the
regex's two alternatives independently match ``"a"`` and ``"x"`` as plain
name pieces when ``\\d+`` fails to match ``"x"`` -- so a change to the regex
or the digit test fails here first instead of surfacing only as a broken
config-repair path lookup.

Pure function, no filesystem/network/subprocess: runs anywhere Python runs.
"""
import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.config_repair import _split  # noqa: E402


class EmptyAndRootShortCircuitTest(unittest.TestCase):
    """`if not path or path == "<root>"` returns [] before the regex ever
    runs, for every falsy value, not just the empty string."""

    def test_empty_string_returns_empty_list(self):
        self.assertEqual(_split(""), [])

    def test_root_sentinel_returns_empty_list(self):
        self.assertEqual(_split("<root>"), [])

    def test_none_returns_empty_list(self):
        # None hits `not path` directly -- it never reaches str(path).split(".").
        self.assertEqual(_split(None), [])

    def test_other_falsy_values_return_empty_list(self):
        for value in (0, False, [], {}):
            with self.subTest(value=value):
                self.assertEqual(_split(value), [])


class DottedAndBracketedPathSplittingTest(unittest.TestCase):
    """Plain dotted paths split on "."; a bracketed suffix on a piece
    becomes a separate int element; multiple consecutive brackets on one
    piece each become their own int element."""

    def test_single_field_name_with_no_dots(self):
        self.assertEqual(_split("browser"), ["browser"])

    def test_multi_segment_dotted_path(self):
        self.assertEqual(_split("browser.ssrfPolicy"), ["browser", "ssrfPolicy"])
        self.assertEqual(_split("a.b.c"), ["a", "b", "c"])

    def test_single_array_index_becomes_int(self):
        self.assertEqual(_split("list[0]"), ["list", 0])

    def test_consecutive_array_indices_each_become_their_own_int(self):
        self.assertEqual(_split("a[0][1]"), ["a", 0, 1])

    def test_leading_zero_index_converts_to_int_without_the_zero(self):
        self.assertEqual(_split("a[01]"), ["a", 1])


class NonDigitBracketBodyTest(unittest.TestCase):
    """A bracket body that is not all digits does not match `\\d+`, so the
    index capture group is empty and `int(index) if index else name` falls
    back to treating the bracket content as a second plain name -- it does
    not raise, and it does not keep the literal brackets in the result."""

    def test_non_digit_bracket_body_splits_into_two_name_pieces(self):
        self.assertEqual(_split("a[x]"), ["a", "x"])


class ConsecutiveAndEdgeDotsTest(unittest.TestCase):
    """A leading, trailing, or doubled "." produces an empty piece from
    str.split("."), and the regex finds nothing in an empty string, so
    that position contributes no element -- it is silently skipped rather
    than becoming an empty-string entry in the result."""

    def test_trailing_dot_is_dropped(self):
        self.assertEqual(_split("a.b."), ["a", "b"])

    def test_leading_dot_is_dropped(self):
        self.assertEqual(_split(".a.b"), ["a", "b"])

    def test_doubled_internal_dot_is_dropped(self):
        self.assertEqual(_split("a..b"), ["a", "b"])


class WhitespaceIsNotStrippedTest(unittest.TestCase):
    """Neither `_split` nor the regex trims whitespace inside a piece: a
    space adjacent to a dot stays attached to the name on its side of the
    dot."""

    def test_leading_and_trailing_space_around_dot_is_preserved(self):
        self.assertEqual(_split(" a.b "), [" a", "b "])


class NonStringInputIsCoercedViaStrTest(unittest.TestCase):
    """`_split` calls `str(path)` before splitting, so a non-string,
    truthy value is coerced to its string form rather than raising --
    pinning the current coercion behavior for int/list/dict input."""

    def test_int_input_is_stringified(self):
        self.assertEqual(_split(123), ["123"])

    def test_float_input_is_stringified_and_split_on_the_decimal_point(self):
        # str(123.456) == "123.456"; the "." in the decimal point is
        # indistinguishable from a path separator to this function.
        self.assertEqual(_split(123.456), ["123", "456"])

    def test_list_input_is_stringified_as_a_single_piece(self):
        self.assertEqual(_split([1, 2]), ["1, 2"])


class LongPathTest(unittest.TestCase):
    """A path with many segments does not crash and splits every one."""

    def test_many_segment_path_splits_correctly(self):
        long_path = ".".join(f"f{i}" for i in range(500))
        result = _split(long_path)
        self.assertEqual(len(result), 500)
        self.assertEqual(result[0], "f0")
        self.assertEqual(result[-1], "f499")


if __name__ == "__main__":
    unittest.main()
