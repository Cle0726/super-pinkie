"""Boundary tests for app/windows_update_guard.py's `_guard_receipt_matches`.

`_guard_receipt_matches` decides whether a parsed guard counter/receipt
record (status.json, guard-receipt.json, or a plugin's guard-build.json)
matches the version/commit/manifest_sha the caller is checking for, so
has_guard_receipt() can short-circuit a reinstall when an existing marker
already proves the current build. The existing guard tests
(windows_guard_receipt_shape_test.py, windows_update_guard_hotspot_test.py)
only reach this function indirectly through has_guard_receipt(), which goes
through real temp-file JSON parsing -- they pin the end-to-end outcome, not
the matcher's own field-by-field rules. This file calls
_guard_receipt_matches directly to pin:
  - a non-dict record always returns False, whatever the args are;
  - version must match exactly (falsy values on either side normalize to "");
  - commit/manifest_sha are compared ONLY when both the record's value and
    the caller's expected value are non-empty -- either side missing means
    that field is skipped, not treated as a mismatch;
  - version is checked before commit/manifest_sha, so a version mismatch
    returns False even when commit/manifest_sha would otherwise match.

Pure function, no filesystem/network/subprocess: runs anywhere Python runs.
"""
import sys
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.windows_update_guard import _guard_receipt_matches  # noqa: E402


class NonDictRecordsAlwaysReturnFalseTest(unittest.TestCase):
    """Whatever version/commit/manifest_sha are asked for, a record that is
    not a dict can never match -- there is nothing to read fields from."""

    def test_none_record_returns_false(self):
        self.assertFalse(_guard_receipt_matches(None))

    def test_string_record_returns_false_even_if_it_looks_dict_like(self):
        self.assertFalse(_guard_receipt_matches("{'version': ''}"))

    def test_list_and_tuple_records_return_false(self):
        for value in ([], ["version"], ()):
            with self.subTest(value=value):
                self.assertFalse(_guard_receipt_matches(value))

    def test_int_record_returns_false(self):
        self.assertFalse(_guard_receipt_matches(0))

    def test_non_dict_record_with_matching_blank_args_still_returns_false(self):
        # Even the "everything defaults to empty" case fails fast on the
        # isinstance check before any field is ever read.
        self.assertFalse(_guard_receipt_matches(object(), version="", commit="", manifest_sha=""))


class VersionMustMatchExactlyTest(unittest.TestCase):
    """version is compared with str(x or "") on both sides, so None/missing/
    empty all normalize to "" and must still match each other exactly."""

    def test_both_sides_blank_is_a_match(self):
        self.assertTrue(_guard_receipt_matches({}, version=""))

    def test_record_missing_version_key_normalizes_to_blank(self):
        self.assertTrue(_guard_receipt_matches({"commit": ""}, version=""))

    def test_record_version_none_normalizes_to_blank(self):
        self.assertTrue(_guard_receipt_matches({"version": None}, version=""))

    def test_equal_version_strings_match(self):
        self.assertTrue(_guard_receipt_matches({"version": "2.5.0"}, version="2.5.0"))

    def test_different_version_strings_do_not_match(self):
        self.assertFalse(_guard_receipt_matches({"version": "2.5.0"}, version="2.5.1"))

    def test_record_has_version_but_caller_expects_blank_does_not_match(self):
        self.assertFalse(_guard_receipt_matches({"version": "2.5.0"}, version=""))

    def test_caller_expects_version_but_record_is_blank_does_not_match(self):
        self.assertFalse(_guard_receipt_matches({"version": ""}, version="2.5.0"))

    def test_non_string_version_values_are_coerced_before_comparing(self):
        # record.get("version") can be a raw JSON number; str(123) == "123"
        # must equal the caller's string "123".
        self.assertTrue(_guard_receipt_matches({"version": 123}, version="123"))


class CommitAndManifestShaOnlyCompareWhenBothSidesAreNonEmptyTest(unittest.TestCase):
    """commit/manifest_sha use `if expected and actual and actual != expected`,
    so a missing value on EITHER side skips that field instead of failing it."""

    def test_record_without_commit_matches_regardless_of_requested_commit(self):
        self.assertTrue(_guard_receipt_matches({"version": ""}, commit="abc123"))

    def test_record_with_commit_matches_when_no_commit_is_requested(self):
        self.assertTrue(_guard_receipt_matches({"version": "", "commit": "abc123"}, commit=""))

    def test_equal_commits_match(self):
        self.assertTrue(_guard_receipt_matches({"version": "", "commit": "abc123"}, commit="abc123"))

    def test_different_commits_do_not_match(self):
        self.assertFalse(_guard_receipt_matches({"version": "", "commit": "abc123"}, commit="def456"))

    def test_record_without_manifest_sha_matches_regardless_of_requested_sha(self):
        self.assertTrue(_guard_receipt_matches({"version": ""}, manifest_sha="deadbeef"))

    def test_record_with_manifest_sha_matches_when_no_sha_is_requested(self):
        self.assertTrue(_guard_receipt_matches({"version": "", "manifestSha": "deadbeef"}, manifest_sha=""))

    def test_equal_manifest_shas_match(self):
        self.assertTrue(_guard_receipt_matches({"version": "", "manifestSha": "deadbeef"}, manifest_sha="deadbeef"))

    def test_different_manifest_shas_do_not_match(self):
        self.assertFalse(_guard_receipt_matches({"version": "", "manifestSha": "deadbeef"}, manifest_sha="cafebabe"))


class VersionIsCheckedBeforeCommitAndManifestShaTest(unittest.TestCase):
    """A version mismatch returns False immediately, even when commit and
    manifest_sha would both otherwise match -- version is not just one of
    several equally-weighted fields."""

    def test_version_mismatch_short_circuits_even_with_matching_commit_and_sha(self):
        record = {"version": "2.5.0", "commit": "abc123", "manifestSha": "deadbeef"}
        self.assertFalse(
            _guard_receipt_matches(record, version="2.5.1", commit="abc123", manifest_sha="deadbeef")
        )


class AllFieldsPresentAndConsistentReturnsTrueTest(unittest.TestCase):
    """The intended success path: version/commit/manifest_sha all supplied
    on both sides and all equal."""

    def test_full_matching_record_returns_true(self):
        record = {"version": "2.5.0", "commit": "abc123", "manifestSha": "deadbeef"}
        self.assertTrue(
            _guard_receipt_matches(record, version="2.5.0", commit="abc123", manifest_sha="deadbeef")
        )

    def test_extra_unrelated_keys_on_the_record_are_ignored(self):
        record = {
            "version": "2.5.0",
            "commit": "abc123",
            "manifestSha": "deadbeef",
            "counterSchema": 1,
            "counterReady": True,
        }
        self.assertTrue(
            _guard_receipt_matches(record, version="2.5.0", commit="abc123", manifest_sha="deadbeef")
        )


if __name__ == "__main__":
    unittest.main()
