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
        self.assertIn("inputs.platforms == 'windows'", body)
        for req in (
            "needs.verify.result == 'success'",
            "needs.notes.result == 'success'",
            "needs.windows.result == 'success'",
            "needs.windows-smoke.result == 'success'",
            "needs.windows-legacy-smoke.result == 'success'",
            "needs.windows-in-place-update.result == 'success'",
            "needs.windows-live-channel-update.result == 'success'",
            "needs.windows-data-migration.result == 'success'",
            "needs.windows-onefile-migration.result == 'success'",
            "needs.macos-release-package.result == 'skipped'",
            "needs.macos-data-migration.result == 'skipped'",
            "needs.ui-parity.result == 'skipped'",
            "needs.macos-release-package.result == 'success'",
            "needs.macos-data-migration.result == 'success'",
            "needs.ui-parity.result == 'success'",
        ):
            self.assertIn(req, body)
        self.assertNotIn("gh release create", WORKFLOW)

    def test_current_release_uses_reviewed_previous_packages(self):
        version = (ROOT / "VERSION").read_text().strip()
        self.assertIn("default: v2.5.56", WORKFLOW)
        self.assertIn(f'"$OLD_TAG" == v2.5.56 && "$version" == {version} && "$GITHUB_RUN_ATTEMPT" == 1', WORKFLOW)
        self.assertEqual(WORKFLOW.count(f"Trim() -ne '{version}'"), 2)
        probes = ROOT / "tools/k5-candidate-migration"
        mac, portable, exe = ((probes / name).read_text(encoding="utf-8") for name in
                              ("mac_probe.py", "windows_migration.py", "windows_onefile_migration.py"))
        for source in (WORKFLOW, mac, portable, exe):
            self.assertIn("b0b2c7b2a6a3c395a25d1618dafa2327392ba156", source)
        self.assertIn("cfcb82b6c4f94d7a0aa2de0694550d99b2d524e82bcaa8c9582cd7b64404128e", mac)
        self.assertIn("e3a9035806e988deb6006d906367dd181404d3531a82470cc9e41bf8ad5b97d5", WORKFLOW)
        self.assertIn("ecddbe60a215e2d0a15cd453b36fd975da24e4903512dea3084ef89ae179cef3", exe)
        self.assertEqual(exe.count('OLD_SHA, "cle", report'), 2)
        import json
        import sys
        sys.path.insert(0, str(probes))
        import mac_probe  # noqa: E402
        import windows_migration  # noqa: E402
        manifest = json.loads((ROOT / "core-manifest.json").read_text(encoding="utf-8-sig"))["cle"]
        for mod in (windows_migration, mac_probe):
            self.assertEqual(mod.OLD_CORE_VERSION, "2027.1.1")
            self.assertEqual(mod.CORE, "d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b")
            self.assertEqual(mod.NEW_CORE_VERSION, manifest["version"])
            self.assertEqual(mod.NEW_CORE, manifest["sha256"])
        self.assertIn(f'"{version}" if label == "new"', mac)

    def test_previous_candidate_timeout_allowance_is_not_inherited(self):
        flag = "PINKIE_SMOKE_ALLOW_ONE_READY_TIMEOUT"
        self.assertEqual(WORKFLOW.count(flag), 1)
        self.assertIn(f"unset {flag}\n          python3 tools/k5-candidate-migration/mac_stock_diagnostic.py", WORKFLOW)


if __name__ == "__main__":
    unittest.main()
