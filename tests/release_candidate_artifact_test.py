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

    def test_mac_failure_diagnostics_cannot_be_promoted_as_success(self):
        def receipt_step(name):
            before, after = WORKFLOW.split("\n  windows:", 1)[0].split(f"          name: {name}\n")
            return before.rsplit("      - name:", 1)[-1] + after.split("      - name:", 1)[0]
        failed = receipt_step("macos-failed-native-receipt")
        passed = receipt_step("macos-native-receipt")
        self.assertIn("steps.mac_activation.outcome == 'failure'", failed)
        self.assertIn("success() && steps.mac_activation.outcome == 'success'", passed)
        for step in (failed, passed):
            self.assertIn("pinkie-mac-native-diagnostic/stock-diagnostic-receipt.json", step)
        self.assertNotIn("macos-failed-native-receipt", WORKFLOW.split("\n  candidate-evidence:", 1)[1])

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

    def test_current_release_uses_reviewed_previous_packages(self):
        version = (ROOT / "VERSION").read_text().strip()
        self.assertIn("default: v2.5.55", WORKFLOW)
        self.assertIn(f'"$OLD_TAG" == v2.5.55 && "$version" == {version} && "$GITHUB_RUN_ATTEMPT" == 1', WORKFLOW)
        self.assertEqual(WORKFLOW.count(f"Trim() -ne '{version}'"), 2)
        probes = ROOT / "tools/k5-candidate-migration"
        mac, portable, exe = ((probes / name).read_text(encoding="utf-8") for name in
                              ("mac_probe.py", "windows_migration.py", "windows_onefile_migration.py"))
        for source in (WORKFLOW, mac, portable, exe):
            self.assertIn("8517c9a8e4a942f4979d65b5315696f7cc8e60ec", source)
        self.assertIn("8875a6f4025c75a0390f12f56de9a3f9f0fd876adc44e24ae8e8a30bea2fa264", mac)
        self.assertIn("7bd32f18344cdce77502a3e941700cb78f687ae3dd4a6d236198ca9c859f34e2", WORKFLOW)
        self.assertIn("952835b0c84633e77cd1ade2d319b5b6c1322b3a5f1aad44f18657ef8ce187d2", exe)
        self.assertEqual(exe.count('OLD_SHA, "cle", report'), 2)

    def test_bounded_timeout_remains_scoped_to_the_authorized_candidate(self):
        self.assertEqual(WORKFLOW.count("export PINKIE_SMOKE_ALLOW_ONE_READY_TIMEOUT=1"), 1)
        block = WORKFLOW.split("unset PINKIE_SMOKE_ALLOW_ONE_READY_TIMEOUT\n", 1)[1]
        self.assertEqual([line.strip() for line in block.splitlines()[:3]], [
            'if [[ "$GITHUB_EVENT_NAME" == workflow_dispatch && "$GITHUB_REF" == refs/heads/main && '
            '"$OLD_TAG" == v2.5.55 && "$version" == 2.5.56 && "$GITHUB_RUN_ATTEMPT" == 1 ]]; then',
            'export PINKIE_SMOKE_ALLOW_ONE_READY_TIMEOUT=1',
            'fi',
        ])


if __name__ == "__main__":
    unittest.main()
