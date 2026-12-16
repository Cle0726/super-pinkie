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
        self.assertIn("The portable ZIP changed after migration", WORKFLOW)
        self.assertLess(WORKFLOW.index("tools/windows-smoke/desktop_shot.py --prepare"),
                        WORKFLOW.index("windows_startup_probe.py --install"))
        self.assertIn("name: windows-startup-receipt", WORKFLOW)
        self.assertIn("candidate_artifact: windows-rc-portable", WORKFLOW)

    def test_detached_update_boundary_runs_on_clean_mac_before_install(self):
        job = WORKFLOW.split("\n  macos-data-migration:", 1)[1].split("\n  ui-parity:", 1)[0]
        command = "python3 -I tests/macos_detached_update_boundary_test.py -v"
        self.assertIn("runs-on: macos-15", job)
        self.assertLess(job.index(command), job.index("uses: actions/download-artifact"))
        step = job[:job.index(command)].rsplit("      - name:", 1)[-1]
        self.assertIn("! -e /Applications/超級碧琪.app", step)
        self.assertIn('env -i HOME="$sandbox"', step)
        self.assertNotIn("continue-on-error", step)

    def test_mac_original_and_healthy_native_receipt_are_retained(self):
        self.assertIn("name: macos-release", WORKFLOW)
        self.assertIn("name: macos-native-receipt", WORKFLOW)
        self.assertIn("tools/k5-candidate-migration/mac_stock_diagnostic.py", WORKFLOW)
        self.assertIn("steps.mac_activation.outcome == 'success'", WORKFLOW)

    def test_onefile_and_aggregation_require_every_prior_gate(self):
        from tools.release.verified_candidate import REQUIRED_JOBS, REQUIRED_ARTIFACTS
        onefile = WORKFLOW.split("\n  windows-onefile-migration:", 1)[1].split("\n  macos-data-migration:", 1)[0]
        self.assertIn("name: windows-release", onefile)
        self.assertIn("windows_onefile_migration.py", onefile)
        self.assertIn("--candidate $candidate --candidate-sha $sha --commit $env:GITHUB_SHA", onefile)
        body = WORKFLOW.split("\n  candidate-evidence:", 1)[1]
        dependencies = body.split("    needs:\n")[1].split("    runs-on:")[0]
        self.assertEqual({line.strip()[2:] for line in dependencies.splitlines()},
                         {name.split(" / ")[0] for name in REQUIRED_JOBS} - {"candidate-evidence"})
        for name in REQUIRED_ARTIFACTS:
            self.assertIn(f"name: {name}\n", body)
        self.assertIn("candidate_evidence.py create", body)
        self.assertIn("candidate_evidence.py verify", body)
        self.assertNotIn("continue-on-error", body)
        self.assertNotIn("if: ", body)
        self.assertNotIn("gh release create", WORKFLOW)

    def test_bounded_timeout_remains_scoped_to_the_authorized_candidate(self):
        self.assertEqual(WORKFLOW.count("export PINKIE_SMOKE_ALLOW_ONE_READY_TIMEOUT=1"), 1)
        self.assertIn('"$GITHUB_EVENT_NAME" == workflow_dispatch', WORKFLOW)
        self.assertIn('"$version" == 2.5.55', WORKFLOW)
        self.assertIn('"$OLD_TAG" == v2.5.54', WORKFLOW)


if __name__ == "__main__":
    unittest.main()
