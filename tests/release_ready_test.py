"""Approval starts release preparation; publishing never repeats it."""
from pathlib import Path
import unittest

from tools.release import publish_ready, verified_candidate

ROOT = Path(__file__).resolve().parents[1]


def workflow(name):
    return (ROOT / ".github/workflows" / name).read_text(encoding="utf-8")


class ReleaseReadyTests(unittest.TestCase):
    def test_version_bump_on_main_starts_the_candidate(self):
        prepare = workflow("release-prepare.yml")
        self.assertIn("branches: [main]\n    paths: [VERSION]", prepare)
        self.assertIn("gh workflow run release-candidate.yml", prepare)
        for forbidden in ("gh release", "git tag", "git/tags", "contents: write"):
            self.assertNotIn(forbidden, prepare)

    def test_publishing_repeats_no_tests_and_no_builds(self):
        release = workflow("release.yml")
        self.assertIn("    needs: [stage]\n", release)
        for forbidden in ("verify.yml", "run-tests.mjs", "unittest", "build-win.ps1", "build.sh"):
            self.assertNotIn(forbidden, release)

    def test_the_candidate_itself_still_has_to_pass_the_test_gate(self):
        for required in (verified_candidate.REQUIRED_JOBS, verified_candidate.WINDOWS_REQUIRED_JOBS):
            self.assertIn("verify / verify", required)

    def test_a_new_version_needs_no_workflow_edit(self):
        version = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
        for source in (workflow("release-candidate.yml"), workflow("release.yml"),
                       (ROOT / "tools/k5-candidate-migration/mac_probe.py").read_text(encoding="utf-8")):
            self.assertNotIn(version, source)

    def test_only_a_clean_first_pass_of_this_version_is_ready(self):
        def run(number, **changes):
            return {"id": number, "event": "workflow_dispatch", "head_branch": "main", "head_sha": str(number) * 40,
                    "status": "completed", "conclusion": "success", "run_attempt": 1, **changes}
        versions = {"1" * 40: "2.5.60", "2" * 40: "2.5.60", "3" * 40: "2.5.61", "4" * 40: "2.5.60"}
        runs = [run(1), run(2, conclusion="failure"), run(3), run(4, conclusion="cancelled")]
        pick = publish_ready.pick_candidate(runs, versions.get, "2.5.60")
        self.assertEqual(pick["id"], 2)  # a newer failure is never hidden by an older pass
        state = lambda value: publish_ready.readiness(value, "2.5.60")[0]
        self.assertEqual(state(pick), "failed")
        self.assertEqual(state(None), "missing")
        self.assertEqual(state(run(1, status="in_progress", conclusion=None)), "running")
        self.assertEqual(state(run(1, run_attempt=2)), "failed")
        self.assertEqual(state(run(1)), "ready")

    def test_tag_text_is_what_the_release_workflow_reads(self):
        text = publish_ready.tag_message("2.5.60", 123, "windows")
        self.assertEqual(verified_candidate.parse_tag_annotation("tag", text), 123)
        self.assertEqual(verified_candidate.parse_tag_platforms("tag", text), "windows")


if __name__ == "__main__":
    unittest.main()
