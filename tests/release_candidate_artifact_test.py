"""The candidate retains the same package bytes that later checks exercise."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT / ".github/workflows/release-candidate.yml").read_text(encoding="utf-8")


class CandidateArtifactTests(unittest.TestCase):
    def test_portable_promotion_file_is_a_hash_checked_copy_of_the_update_probe(self):
        self.assertIn("super-pinkie-windows-$version-rc-portable.zip", WORKFLOW)
        self.assertIn("Copy-Item -LiteralPath $rc -Destination $portable", WORKFLOW)
        self.assertIn("Get-FileHash -LiteralPath $rc", WORKFLOW)
        self.assertIn("Get-FileHash -LiteralPath $portable", WORKFLOW)
        self.assertIn('"super-pinkie-windows-$version.exe"', WORKFLOW)
        self.assertIn("name: windows-release", WORKFLOW)
        self.assertIn("candidate_artifact: windows-rc-portable", WORKFLOW)

    def test_mac_original_and_healthy_native_receipt_are_retained(self):
        self.assertIn("name: macos-release", WORKFLOW)
        self.assertIn("name: macos-native-receipt", WORKFLOW)
        self.assertIn("tools/k5-candidate-migration/mac_stock_diagnostic.py", WORKFLOW)
        self.assertIn("steps.mac_activation.outcome == 'success'", WORKFLOW)

    def test_bounded_timeout_remains_scoped_to_the_authorized_candidate(self):
        self.assertEqual(WORKFLOW.count("export PINKIE_SMOKE_ALLOW_ONE_READY_TIMEOUT=1"), 1)
        self.assertIn('"$GITHUB_EVENT_NAME" == workflow_dispatch', WORKFLOW)
        self.assertIn('"$version" == 2.5.55', WORKFLOW)
        self.assertIn('"$OLD_TAG" == v2.5.54', WORKFLOW)


if __name__ == "__main__":
    unittest.main()
