"""The staged release must match three complete, package-specific proofs."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
from tools.release import candidate_evidence as evidence


class MigrationEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.commit, self.old = "a" * 40, "b" * 40
        self.hashes = {"windows_portable": "c" * 64, "windows_onefile": "d" * 64, "macos": "e" * 64,
                       "windows_setup": "f" * 64}
        fingerprints = {
            "home/agents/main/sessions/50a1a533-2af4-487d-af44-6fc24289b005.jsonl": "1" * 64,
            "home/agents/main/sessions/sessions.json": "2" * 64,
            "home/workspace/MEMORY.md": "3" * 64,
            "home/workspace/skills/k5-fixture-skill/SKILL.md": "4" * 64,
            "state/sessions/prefs.json": "5" * 64,
        }
        def report(kind):
            result = {}
            if kind == "macos":
                result.update(package_sha256={"candidate": self.hashes[kind]}, status="passed_isolated_candidate_migration")
            else:
                result["candidate_sha256"] = self.hashes[kind]
                if kind == "windows_onefile":
                    result["status"] = "passed_onefile_migration"
                    result["native"] = {}
            for phase, commit in (("old", self.old), ("new", self.commit), ("restored", self.old)):
                result[phase] = {"commit": commit, "core": "cle" if phase == "new" else None,
                                 "hashes": copy.deepcopy(fingerprints),
                                 "readouts": {name: True for name in evidence.READOUTS}}
                if kind == "windows_onefile":
                    result["native"][phase] = {
                        "native_ui_ready": True, "input_matches": True, "process_alive": True,
                        "initial_health": {"ready": True, "status": 200},
                        "final_health": {"ready": True, "status": 200},
                        "readouts": result[phase]["readouts"],
                    }
            for stage in ("old->new", "old->restored"):
                result[stage] = {"data_hashes_equal": True, "config_diff": [],
                                 "models_connectors_same": True}
            return result
        startup = {
            "passed": True, "playing": True, "handoff_process_exit": None, "handoff_health": {"ready": True, "status": 200}, "commit": self.commit,
            "candidate_sha256": self.hashes["windows_portable"],
            "work": [0, 0, 1920, 1040], "before": [320, 120, 1600, 920],
            "after": [368, 148, 1648, 948], "handoff": [368, 148, 1648, 948],
        }
        native = {"status": "passed", "candidate_sha256": self.hashes["macos"], "phases": [
            {"phase": phase, "launcher_exit": None, "gateway_ready": True,
             "gateway_listening": True, "authorized_timeout_used": False}
            for phase in ("fresh", "upgrade-old", "upgrade")
        ]}
        self.reports = {"windows_portable": report("windows_portable"),
                        "windows_onefile": report("windows_onefile"),
                        "macos": report("macos"), "mac_native": native, "windows_startup": startup}
        self.bind_setup()

    def bind_setup(self):
        self.reports["windows_setup"] = {
            "status": "passed", "commit": self.commit, "candidate_sha256": self.hashes["windows_setup"],
            "portable_sha256": self.hashes["windows_portable"], "checks": {name: True for name in evidence.SETUP_CHECKS}}

    def validate(self):
        evidence.validate_reports(self.reports, self.hashes, self.commit, self.old)

    def test_three_complete_real_package_proofs_are_accepted(self):
        self.validate()
        self.reports["mac_native"]["phases"][-1]["authorized_timeout_used"] = True
        self.reports["macos"]["old->restored"]["config_diff"] = [{"path": "/session", "change": "added"}]
        self.reports["windows_portable"]["old->new"]["config_diff"] = [
            {"path": "/agents/list", "change": "modified"},
            {"path": "/session/maintenance", "change": "added"},
        ]
        self.reports["windows_onefile"]["old->new"]["config_diff"] = [
            {"path": "/agents/list", "change": "modified"},
            {"path": "/session/maintenance", "change": "added"},
        ]
        self.validate()

    def test_preflight_is_never_accepted_as_onefile_migration(self):
        self.reports["windows_onefile"]["status"] = "passed-preflight-not-migration"
        with self.assertRaisesRegex(ValueError, "not an upgrade"):
            self.validate()

    def test_a_missing_readout_or_modified_file_in_any_phase_is_rejected(self):
        for platform in ("windows_portable", "windows_onefile", "macos"):
            for phase in ("old", "new", "restored"):
                with self.subTest(platform=platform, phase=phase):
                    before = copy.deepcopy(self.reports)
                    self.reports[platform][phase]["readouts"]["chat.history"] = False
                    with self.assertRaisesRegex(ValueError, "seven"):
                        self.validate()
                    self.reports = copy.deepcopy(before)
                    name = next(iter(self.reports[platform][phase]["hashes"]))
                    self.reports[platform][phase]["hashes"][name] = "9" * 64
                    with self.assertRaisesRegex(ValueError, "data differs"):
                        self.validate()
                    self.reports = before

    def test_wrong_package_commit_or_unreviewed_config_changes_fail_closed(self):
        for platform in ("windows_portable", "windows_onefile", "macos"):
            with self.subTest(platform=platform):
                before = copy.deepcopy(self.reports)
                self.hashes[platform] = "f" * 64
                with self.assertRaisesRegex(ValueError, "differs"):
                    self.validate()
                self.hashes[platform] = {"windows_portable": "c", "windows_onefile": "d", "macos": "e"}[platform] * 64
                self.reports[platform]["new"]["commit"] = self.old
                with self.assertRaisesRegex(ValueError, "package identity"):
                    self.validate()
                self.reports = copy.deepcopy(before)
                self.reports[platform]["old->new"]["config_diff"] = [{"path": "/models", "change": "removed"}]
                with self.assertRaisesRegex(ValueError, "unreviewed"):
                    self.validate()
                self.reports = before

    def test_native_mac_receipt_needs_the_same_zip_and_one_shared_timeout_budget(self):
        native = self.reports["mac_native"]
        native["candidate_sha256"] = "9" * 64
        with self.assertRaisesRegex(ValueError, "exact release archive"):
            self.validate()
        native["candidate_sha256"] = self.hashes["macos"]
        native["phases"][0]["authorized_timeout_used"] = True
        native["phases"][2]["authorized_timeout_used"] = True
        with self.assertRaisesRegex(ValueError, "allowance"):
            self.validate()

    def test_startup_cannot_use_another_archive_or_snap_back_after_drag(self):
        startup = self.reports["windows_startup"]
        startup["handoff_health"] = {"ready": False, "type": "TimeoutError"}
        with self.assertRaisesRegex(ValueError, "healthy gateway"):
            self.validate()
        startup["handoff_health"] = {"ready": True, "status": 200}
        startup["handoff"] = startup["before"]
        with self.assertRaisesRegex(ValueError, "handoff"):
            self.validate()
        actual = startup["after"]
        startup["handoff"] = startup["after"] = [321, 120, 1600, 920]
        with self.assertRaisesRegex(ValueError, "handoff"):
            self.validate()
        startup["handoff"] = startup["after"] = actual
        startup["candidate_sha256"] = "f" * 64
        with self.assertRaisesRegex(ValueError, "portable ZIP"):
            self.validate()

    def test_setup_must_carry_the_tested_portable_and_pass_every_step(self):
        good = copy.deepcopy(self.reports["windows_setup"])
        for patch in ({"portable_sha256": "0" * 64}, {"candidate_sha256": "0" * 64}, {"commit": self.old},
                      {"status": "failed"}, {"checks": {**good["checks"], "changed_persona_blocked": False}},
                      {"checks": {"fresh_install": True}}):
            with self.subTest(patch=patch), self.assertRaisesRegex(ValueError, "Windows setup test"):
                self.reports["windows_setup"] = {**good, **patch}
                self.validate()

    def test_onefile_timeout_is_not_covered_by_the_mac_exception(self):
        self.reports["windows_onefile"]["native"]["restored"]["initial_health"] = {
            "ready": False, "type": "TimeoutError"}
        with self.assertRaisesRegex(ValueError, "One-file restored"):
            self.validate()

    def test_mac_native_needs_every_healthy_phase(self):
        for field, value in (("gateway_ready", False), ("gateway_listening", False),
                             ("launcher_exit", 0), ("authorized_timeout_used", None)):
            with self.subTest(field=field):
                before = copy.deepcopy(self.reports)
                self.reports["mac_native"]["phases"][-1][field] = value
                with self.assertRaisesRegex(ValueError, "healthy"):
                    self.validate()
                self.reports = before

    def test_names_and_file_hashes_are_strict(self):
        self.assertEqual(evidence.package_names("2.5.55")["windows_onefile"], "super-pinkie-windows-2.5.55.exe")
        for version in ("../x", "v2.5.55", "2.5", "2.5.55\n"):
            with self.subTest(version=version), self.assertRaises(ValueError):
                evidence.package_names(version)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "file"
            path.write_bytes(b"fixture")
            self.assertEqual(len(evidence.file_hash(path)), 64)
            path.write_bytes(b"")
            with self.assertRaises(ValueError):
                evidence.file_hash(path)

    def test_final_receipt_binds_the_actual_three_files_to_all_proofs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            paths = {kind: root / name for kind, name in evidence.package_names("2.5.55").items()}
            for kind, path in paths.items():
                path.write_bytes(("signed fixture " + kind).encode())
                self.hashes[kind] = evidence.file_hash(path)
            self.reports["windows_portable"]["candidate_sha256"] = self.hashes["windows_portable"]
            self.reports["windows_startup"]["candidate_sha256"] = self.hashes["windows_portable"]
            self.reports["windows_onefile"]["candidate_sha256"] = self.hashes["windows_onefile"]
            self.bind_setup()
            self.reports["macos"]["package_sha256"]["candidate"] = self.hashes["macos"]
            self.reports["mac_native"]["candidate_sha256"] = self.hashes["macos"]
            receipt = evidence.assemble_receipt(
                paths=paths, reports=self.reports, run_id=7, commit=self.commit, version="2.5.55",
                previous_commit=self.old, previous_version="2.5.54",
            )
            evidence.verify_receipt(receipt, paths=paths, run_id=7, commit=self.commit,
                                    version="2.5.55", previous_commit=self.old)
            with self.assertRaisesRegex(ValueError, "receipt identity"):
                evidence.verify_receipt(receipt, paths=paths, run_id=8, commit=self.commit,
                                        version="2.5.55", previous_commit=self.old)
            paths["windows_onefile"].write_bytes(b"repacked after test")
            with self.assertRaisesRegex(ValueError, "differs"):
                evidence.verify_receipt(receipt, paths=paths, run_id=7, commit=self.commit,
                                        version="2.5.55", previous_commit=self.old)
            with self.assertRaisesRegex(ValueError, "older"):
                evidence.assemble_receipt(
                    paths=paths, reports=self.reports, run_id=7, commit=self.commit, version="2.5.55",
                    previous_commit=self.old, previous_version="2.5.55",
                )

    def test_command_line_create_and_verify_fail_on_post_test_repack(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            assets, reports = root / "assets", root / "reports"
            assets.mkdir()
            reports.mkdir()
            for kind, name in evidence.package_names("2.5.55").items():
                path = assets / name
                path.write_bytes(("package " + kind).encode())
                self.hashes[kind] = evidence.file_hash(path)
            self.reports["windows_portable"]["candidate_sha256"] = self.hashes["windows_portable"]
            self.reports["windows_startup"]["candidate_sha256"] = self.hashes["windows_portable"]
            self.reports["windows_onefile"]["candidate_sha256"] = self.hashes["windows_onefile"]
            self.bind_setup()
            self.reports["macos"]["package_sha256"]["candidate"] = self.hashes["macos"]
            self.reports["mac_native"]["candidate_sha256"] = self.hashes["macos"]
            for kind, filename in (
                ("windows_portable", "windows-portable.json"), ("windows_onefile", "windows-onefile.json"),
                ("windows_startup", "windows-startup.json"), ("windows_setup", "windows-setup.json"),
                ("macos", "macos-migration.json"), ("mac_native", "macos-native.json"),
            ):
                (reports / filename).write_text(json.dumps(self.reports[kind]), encoding="utf-8")
            common = [sys.executable, str(ROOT / "tools/release/candidate_evidence.py"),
                      "--assets", str(assets), "--receipt", str(root / "receipt.json"),
                      "--run-id", "7", "--commit", self.commit, "--version", "2.5.55",
                      "--previous-commit", self.old]
            created = subprocess.run([*common[:2], "create", *common[2:],
                                      "--reports", str(reports), "--previous-version", "2.5.54"],
                                     capture_output=True, text=True)
            self.assertEqual(created.returncode, 0, created.stderr)
            verified = subprocess.run([*common[:2], "verify", *common[2:]], capture_output=True, text=True)
            self.assertEqual(verified.returncode, 0, verified.stderr)
            extra = assets / "unreviewed.exe"
            extra.write_bytes(b"must not be published")
            verified = subprocess.run([*common[:2], "verify", *common[2:]], capture_output=True, text=True)
            self.assertNotEqual(verified.returncode, 0)
            extra.unlink()
            (assets / evidence.package_names("2.5.55")["macos"]).write_bytes(b"changed")
            verified = subprocess.run([*common[:2], "verify", *common[2:]], capture_output=True, text=True)
            self.assertNotEqual(verified.returncode, 0)

    def test_windows_only_receipt_enforces_all_windows_proofs_and_rejects_platform_mismatch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            names = evidence.package_names("2.5.55", platforms="windows")
            self.assertEqual(set(names), {"windows_portable", "windows_onefile", "windows_setup"})
            paths = {kind: root / name for kind, name in names.items()}
            for kind, path in paths.items():
                path.write_bytes(("signed win fixture " + kind).encode())
                self.hashes[kind] = evidence.file_hash(path)
            self.reports["windows_portable"]["candidate_sha256"] = self.hashes["windows_portable"]
            self.reports["windows_startup"]["candidate_sha256"] = self.hashes["windows_portable"]
            self.reports["windows_onefile"]["candidate_sha256"] = self.hashes["windows_onefile"]
            self.bind_setup()
            win_reports = {k: self.reports[k] for k in ("windows_portable", "windows_onefile", "windows_startup", "windows_setup")}
            receipt = evidence.assemble_receipt(
                paths=paths, reports=win_reports, run_id=7, commit=self.commit, version="2.5.55",
                previous_commit=self.old, previous_version="2.5.54", platforms="windows",
            )
            self.assertEqual(receipt["platforms"], "windows")
            evidence.verify_receipt(
                receipt, paths=paths, run_id=7, commit=self.commit,
                version="2.5.55", previous_commit=self.old, platforms="windows",
            )
            with self.assertRaisesRegex(ValueError, "platform scope mismatch"):
                evidence.verify_receipt(
                    receipt, paths=paths, run_id=7, commit=self.commit,
                    version="2.5.55", previous_commit=self.old, platforms="all",
                )


if __name__ == "__main__":
    unittest.main()
