"""app/windows_desktop.py: _bundled_node's own truth table.

tests/windows_stale_gateway_test.py exercises stale_gateway_reason() with
path strings whose "is this the packaged node.exe" outcome is already known
to the test author; it never calls _bundled_node directly, so its own
matching logic (path separator normalization, case sensitivity, segment
order, and the exact "parts[-3:]" boundary) has never been pinned by name.

No file I/O, no network: this is a pure string/Path.parts comparison.
"""

import unittest

from app import windows_desktop as desktop


class BundledNodeBoundaryTest(unittest.TestCase):
    def test_standard_forward_slash_path_is_bundled(self):
        self.assertTrue(desktop._bundled_node("C:/SuperPinkie/_internal/runtime/bin/node.exe"))

    def test_backslash_path_is_normalized_before_matching(self):
        self.assertTrue(desktop._bundled_node(r"C:\SuperPinkie\_internal\runtime\bin\node.exe"))

    def test_matching_is_case_insensitive(self):
        self.assertTrue(desktop._bundled_node(r"C:\SuperPinkie\Runtime\BIN\Node.EXE"))

    def test_segments_out_of_order_is_not_bundled(self):
        self.assertFalse(desktop._bundled_node(r"C:\SuperPinkie\bin\runtime\node.exe"))

    def test_fewer_than_three_segments_is_not_bundled_and_does_not_raise(self):
        self.assertFalse(desktop._bundled_node("bin/node.exe"))
        self.assertFalse(desktop._bundled_node("node.exe"))
        self.assertFalse(desktop._bundled_node(""))

    def test_none_is_coerced_to_text_and_is_not_bundled(self):
        self.assertFalse(desktop._bundled_node(None))

    def test_non_string_is_coerced_to_text_via_str(self):
        # str(12345) has no path separators at all -> never matches, never raises.
        self.assertFalse(desktop._bundled_node(12345))

    def test_deeper_nesting_with_matching_tail_is_still_bundled(self):
        self.assertTrue(desktop._bundled_node(r"D:\Users\someone\AppData\Local\SuperPinkie\app-2.5.99\_internal\runtime\bin\node.exe"))

    def test_similar_but_different_filename_is_not_bundled(self):
        self.assertFalse(desktop._bundled_node(r"C:\SuperPinkie\_internal\runtime\bin\node64.exe"))

    def test_similar_but_different_parent_directory_is_not_bundled(self):
        self.assertFalse(desktop._bundled_node(r"C:\SuperPinkie\_internal\runtime2\bin\node.exe"))
        self.assertFalse(desktop._bundled_node(r"C:\SuperPinkie\_internal\runtime\binary\node.exe"))


if __name__ == "__main__":
    unittest.main()
