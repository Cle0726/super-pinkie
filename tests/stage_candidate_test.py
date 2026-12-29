"""Offline end-to-end staging: only exact accepted bytes can reach stage."""
import copy
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from zipfile import ZipFile

from tools.release import candidate_evidence as evidence
from tools.release import stage_candidate as stage
from tools.release import verified_candidate as gate


class StageCandidateTests(unittest.TestCase):
    def test_gate_import_does_not_shadow_desktop_notes(self):
        # tools/release also has a release_notes.py command. Importing it as
        # the desktop parser masks parse/as_text during unittest discovery.
        from app import windows_desktop
        self.assertEqual(Path(windows_desktop.release_notes.__file__).resolve(),
                         Path(__file__).resolve().parents[1] / "app/release_notes.py")
        self.assertTrue(callable(windows_desktop.release_notes.as_text))

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.commit, self.old = "a" * 40, "b" * 40
        self.repository, self.run_id = "Cle0726/super-pinkie", 12345
        self.run = {
            "id": self.run_id, "path": ".github/workflows/release-candidate.yml",
            "event": "workflow_dispatch", "head_branch": "main", "head_sha": self.commit,
            "run_attempt": 1, "status": "completed", "conclusion": "success",
            "repository": {"id": 999, "full_name": self.repository},
            "head_repository": {"id": 999, "full_name": self.repository},
        }
        self.jobs = {"jobs": [{"name": name, "status": "completed", "conclusion": "success"}
                              for name in sorted(gate.REQUIRED_JOBS)]}
        self.jobs["total_count"] = len(self.jobs["jobs"])
        names = evidence.package_names("2.5.55")
        assets_dir = self.root / "originals"
        assets_dir.mkdir()
        self.paths = {kind: assets_dir / name for kind, name in names.items()}
        for kind, path in self.paths.items():
            path.write_bytes(("signed candidate " + kind).encode())
        self.asset_hashes = {kind: evidence.file_hash(path) for kind, path in self.paths.items()}
        fingerprints = {name: str(i) * 64 for i, name in enumerate((
            "home/50a1a533-2af4-487d-af44-6fc24289b005.jsonl", "home/sessions.json",
            "home/MEMORY.md", "home/skills/k5-fixture-skill/SKILL.md", "state/sessions/prefs.json"), 1)}
        def migration(kind):
            report = {"candidate_sha256": self.asset_hashes[kind]}
            if kind == "windows_onefile":
                report["status"] = "passed_onefile_migration"
                report["native"] = {}
            if kind == "macos":
                report = {"package_sha256": {"candidate": self.asset_hashes[kind]},
                          "status": "passed_isolated_candidate_migration"}
            for phase, commit in (("old", self.old), ("new", self.commit), ("restored", self.old)):
                report[phase] = {"commit": commit, "core": "cle" if phase == "new" else None,
                                 "hashes": copy.deepcopy(fingerprints),
                                 "readouts": {key: True for key in evidence.READOUTS}}
                if kind == "windows_onefile":
                    report["native"][phase] = {
                        "native_ui_ready": True, "input_matches": True, "process_alive": True,
                        "initial_health": {"ready": True, "status": 200},
                        "final_health": {"ready": True, "status": 200},
                        "readouts": report[phase]["readouts"],
                    }
            for phase in ("old->new", "old->restored"):
                report[phase] = {"data_hashes_equal": True, "config_diff": [], "models_connectors_same": True}
            return report
        startup = {
            "passed": True, "playing": True, "handoff_process_exit": None, "handoff_health": {"ready": True, "status": 200}, "commit": self.commit,
            "candidate_sha256": self.asset_hashes["windows_portable"],
            "work": [0, 0, 1920, 1040], "before": [320, 120, 1600, 920],
            "after": [368, 148, 1648, 948], "handoff": [368, 148, 1648, 948],
        }
        native = {"status": "passed", "candidate_sha256": self.asset_hashes["macos"], "phases": [
            {"phase": name, "launcher_exit": None, "gateway_ready": True,
             "gateway_listening": True, "authorized_timeout_used": False}
            for name in ("fresh", "upgrade-old", "upgrade")
        ]}
        reports = {"windows_portable": migration("windows_portable"),
                   "windows_onefile": migration("windows_onefile"), "macos": migration("macos"),
                   "mac_native": native, "windows_startup": startup,
                   "windows_setup": {"status": "passed", "commit": self.commit,
                                     "candidate_sha256": self.asset_hashes["windows_setup"],
                                     "portable_sha256": self.asset_hashes["windows_portable"],
                                     "checks": {name: True for name in evidence.SETUP_CHECKS}}}
        self.receipt = evidence.assemble_receipt(
            paths=self.paths, reports=reports, run_id=self.run_id, commit=self.commit,
            version="2.5.55", previous_commit=self.old, previous_version="2.5.54")
        self.archives = {}
        self.artifacts = {"artifacts": []}
        def archive(artifact_id, name, contents):
            path = self.root / (name + ".zip")
            with ZipFile(path, "w") as out:
                for filename, content in contents.items():
                    out.writestr(filename, content)
            with path.open("rb") as stream:
                digest = "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()
            self.archives[artifact_id] = path
            self.artifacts["artifacts"].append({
                "id": artifact_id, "name": name, "size_in_bytes": path.stat().st_size,
                "expired": False, "digest": digest,
                "workflow_run": {"id": self.run_id, "head_sha": self.commit, "head_branch": "main",
                                 "repository_id": 999, "head_repository_id": 999},
            })
        archive(1, "windows-release", {self.paths[k].name: self.paths[k].read_bytes()
                                        for k in ("windows_portable", "windows_onefile", "windows_setup")})
        archive(2, "macos-release", {self.paths["macos"].name: self.paths["macos"].read_bytes()})
        archive(3, "release-acceptance", {"release-acceptance.json": json.dumps(self.receipt)})
        self.artifacts["total_count"] = len(self.artifacts["artifacts"])

    def prepare(self, *, jobs=None, previous=None):
        return stage.prepare_stage(
            run=self.run, jobs=jobs or self.jobs, artifacts=self.artifacts, repository=self.repository,
            commit=self.commit, run_id=self.run_id, version="2.5.55", work=self.root / "work",
            fetch_archive=lambda artifact_id, target: shutil.copyfile(self.archives[artifact_id], target),
            resolve_previous=previous or (lambda version: self.old if version == "2.5.54" else ""),
        )

    def test_end_to_end_stage_is_the_identical_three_packages(self):
        result = self.prepare()
        staged = Path(result["stage"])
        self.assertEqual({p.name for p in staged.iterdir()},
                         {path.name for path in self.paths.values()} | {"release-acceptance.json"})
        for kind, path in self.paths.items():
            self.assertEqual(evidence.file_hash(staged / path.name), self.asset_hashes[kind])

    def test_replaced_artifact_is_rejected_before_staging(self):
        self.archives[1].write_bytes(b"changed after metadata")
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            self.prepare()
        self.assertEqual(list((self.root / "work/stage").iterdir()), [])

    def test_previous_tag_must_resolve_to_the_tested_baseline(self):
        with self.assertRaisesRegex(ValueError, "package identity"):
            self.prepare(previous=lambda version: "f" * 40)
        self.assertEqual(list((self.root / "work/stage").iterdir()), [])

    def test_missing_required_migration_job_fails_before_downloading(self):
        jobs = copy.deepcopy(self.jobs)
        jobs["jobs"] = [j for j in jobs["jobs"] if j["name"] != "windows-onefile-migration"]
        jobs["total_count"] = len(jobs["jobs"])
        with self.assertRaisesRegex(ValueError, "windows-onefile-migration"):
            self.prepare(jobs=jobs)
        self.assertFalse((self.root / "work").exists())

    def test_resolve_annotated_tag_reads_remote_tag_object_and_verifies_commit(self):
        tag_sha = "c" * 40
        responses = {
            "git/ref/tags/v2.5.55": {
                "ref": "refs/tags/v2.5.55",
                "object": {"type": "tag", "sha": tag_sha},
            },
            f"git/tags/{tag_sha}": {
                "tag": "v2.5.55",
                "object": {"type": "commit", "sha": self.commit},
                "message": "Release v2.5.55\n\nCandidate-Run: 49797215015\n",
            },
        }
        run_id = stage.resolve_annotated_tag(
            self.repository, "v2.5.55", self.commit,
            fetch_json=lambda repo, ep: responses[ep],
        )
        self.assertEqual(run_id, 49797215015)

    def test_resolve_annotated_tag_rejects_lightweight_tag(self):
        responses = {
            "git/ref/tags/v2.5.55": {
                "ref": "refs/tags/v2.5.55",
                "object": {"type": "commit", "sha": self.commit},
            },
        }
        with self.assertRaisesRegex(ValueError, "annotated tag"):
            stage.resolve_annotated_tag(
                self.repository, "v2.5.55", self.commit,
                fetch_json=lambda repo, ep: responses[ep],
            )

    def test_resolve_annotated_tag_rejects_commit_mismatch(self):
        tag_sha = "c" * 40
        responses = {
            "git/ref/tags/v2.5.55": {
                "ref": "refs/tags/v2.5.55",
                "object": {"type": "tag", "sha": tag_sha},
            },
            f"git/tags/{tag_sha}": {
                "tag": "v2.5.55",
                "object": {"type": "commit", "sha": self.old},
                "message": "Candidate-Run: 49797215015\n",
            },
        }
        with self.assertRaisesRegex(ValueError, "exact release commit"):
            stage.resolve_annotated_tag(
                self.repository, "v2.5.55", self.commit,
                fetch_json=lambda repo, ep: responses[ep],
            )

    def test_windows_only_stage_promotes_both_windows_packages_and_parses_tag_platforms(self):
        tag_sha = "d" * 40
        responses = {
            "git/ref/tags/v2.5.55": {"ref": "refs/tags/v2.5.55", "object": {"type": "tag", "sha": tag_sha}},
            f"git/tags/{tag_sha}": {
                "tag": "v2.5.55",
                "object": {"type": "commit", "sha": self.commit},
                "message": "Release v2.5.55\n\nCandidate-Run: 12345\nCandidate-Platforms: windows\n",
            },
        }
        self.assertEqual(
            stage.resolve_annotated_tag_info(self.repository, "v2.5.55", self.commit, fetch_json=lambda r, ep: responses[ep]),
            (12345, "windows"),
        )
        win_jobs = {"jobs": [
            {"name": name, "status": "completed",
             "conclusion": "skipped" if name in gate.MACOS_OPTIONAL_JOBS else "success"}
            for name in sorted(gate.REQUIRED_JOBS)
        ]}
        win_jobs["total_count"] = len(win_jobs["jobs"])
        win_paths = {k: self.paths[k] for k in ("windows_portable", "windows_onefile", "windows_setup")}
        win_reports = {k: self.receipt["reports"][k] for k in ("windows_portable", "windows_onefile", "windows_startup", "windows_setup")}
        win_receipt = evidence.assemble_receipt(
            paths=win_paths, reports=win_reports, run_id=self.run_id, commit=self.commit,
            version="2.5.55", previous_commit=self.old, previous_version="2.5.54", platforms="windows",
        )
        win_acc_zip = self.root / "win-acceptance.zip"
        with ZipFile(win_acc_zip, "w") as out:
            out.writestr("release-acceptance.json", json.dumps(win_receipt))
        with win_acc_zip.open("rb") as stream:
            win_acc_digest = "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()
        self.archives[4] = win_acc_zip
        win_artifacts = {"artifacts": [
            next(a for a in self.artifacts["artifacts"] if a["name"] == "windows-release"),
            {
                "id": 4, "name": "release-acceptance", "size_in_bytes": win_acc_zip.stat().st_size,
                "expired": False, "digest": win_acc_digest,
                "workflow_run": {"id": self.run_id, "head_sha": self.commit, "head_branch": "main",
                                 "repository_id": 999, "head_repository_id": 999},
            },
        ]}
        win_artifacts["total_count"] = len(win_artifacts["artifacts"])
        result = stage.prepare_stage(
            run=self.run, jobs=win_jobs, artifacts=win_artifacts, repository=self.repository,
            commit=self.commit, run_id=self.run_id, version="2.5.55", work=self.root / "work-win",
            fetch_archive=lambda artifact_id, target: shutil.copyfile(self.archives[artifact_id], target),
            resolve_previous=lambda version: self.old if version == "2.5.54" else "",
            platforms="windows",
        )
        self.assertEqual(result["platforms"], "windows")
        staged = Path(result["stage"])
        self.assertEqual({p.name for p in staged.iterdir()},
                         {win_paths[k].name for k in win_paths} | {"release-acceptance.json"})


if __name__ == "__main__":
    unittest.main()
