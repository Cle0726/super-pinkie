"""Release promotion must not silently rebuild or publish untested bytes."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
RELEASE = (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")


class ReleasePromotionWorkflowTests(unittest.TestCase):
    def test_candidate_is_the_only_package_source(self):
        self.assertNotIn("build-win.ps1", RELEASE)
        self.assertNotIn("desktop/macos/build.sh", RELEASE)
        self.assertNotIn("PINKIE_RELEASE_BUILD", RELEASE)
        self.assertIn("tools/release/stage_candidate.py", RELEASE)
        self.assertIn("PINKIE_GUARD_SIGNING_KEY", RELEASE)  # signs latest.json, not package rebuild

    def test_publish_requires_gate_and_rechecks_exact_package_bytes(self):
        self.assertIn("needs: [verify, stage]", RELEASE)
        self.assertIn("core_target: cle", RELEASE)
        self.assertIn("actions: read", RELEASE)
        verify = RELEASE.index("tools/release/verified_candidate.py extract")
        receipt = RELEASE.index("tools/release/candidate_evidence.py verify")
        checksums = RELEASE.index("sha256sum")
        sign = RELEASE.index("node installer/guard/guard.mjs sign-latest")
        publish = RELEASE.index("bash tools/release/publish-github.sh")
        self.assertLess(verify, receipt)
        self.assertLess(receipt, checksums)
        self.assertLess(checksums, sign)
        self.assertLess(sign, publish)
        self.assertIn("--file \"$winzip\" --file \"$winexe\" --file \"$maczip\" --file release-acceptance.json", RELEASE)

    def test_release_still_requires_matching_version_tag(self):
        self.assertIn('"$GITHUB_REF_TYPE" != "tag"', RELEASE)
        self.assertIn('"$GITHUB_REF_NAME" != "v$version"', RELEASE)
        self.assertIn("parse_tag_annotation", RELEASE)
        self.assertIn("resolve_annotated_tag", RELEASE)
        self.assertNotIn("git cat-file -t", RELEASE)
        self.assertIn("refs/tags/v$previous^{commit}", RELEASE)


if __name__ == "__main__":
    unittest.main()
