"""The release promoter must only accept the exact fully-tested main run."""
import copy
import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
from tools.release import verified_candidate as gate


class CandidateIdentityTests(unittest.TestCase):
    def setUp(self):
        self.repo = "Cle0726/super-pinkie"
        self.commit = "a" * 40
        self.run_id = 12345
        self.run = {
            "id": self.run_id, "path": ".github/workflows/release-candidate.yml",
            "event": "workflow_dispatch", "head_branch": "main", "head_sha": self.commit,
            "run_attempt": 1, "status": "completed", "conclusion": "success",
            "repository": {"id": 999, "full_name": self.repo},
            "head_repository": {"id": 999, "full_name": self.repo},
        }
        self.jobs = {"jobs": [{"name": name, "status": "completed", "conclusion": "success"}
                              for name in sorted(gate.REQUIRED_JOBS)]}
        self.jobs["total_count"] = len(self.jobs["jobs"])
        self.artifacts = {"artifacts": []}
        for index, name in enumerate(sorted(gate.REQUIRED_ARTIFACTS), 1):
            self.artifacts["artifacts"].append({
                "id": index, "name": name, "expired": False, "size_in_bytes": 123,
                "digest": "sha256:" + "b" * 64,
                "workflow_run": {"id": self.run_id, "head_sha": self.commit,
                                 "head_branch": "main", "repository_id": 999,
                                 "head_repository_id": 999},
            })
        self.artifacts["total_count"] = len(self.artifacts["artifacts"])

    def validate(self, run=None, jobs=None, artifacts=None):
        return gate.validate_metadata(
            run if run is not None else self.run, jobs if jobs is not None else self.jobs,
            artifacts if artifacts is not None else self.artifacts,
            repository=self.repo, commit=self.commit, run_id=self.run_id,
        )

    def test_annotated_tag_must_select_one_unambiguous_run(self):
        self.assertEqual(gate.parse_tag_annotation("tag", "release\n\nCandidate-Run: 12345\n"), 12345)
        for kind, message in (
            ("commit", "Candidate-Run: 12345"), ("tag", ""),
            ("tag", "Candidate-Run: 0123"), ("tag", "Candidate-Run: 1; echo nope"),
            ("tag", "Candidate-Run: 1\n Candidate-Run: 2"),
            ("tag", "Candidate-Run: 1\ncandidate-run: 2"),
            ("tag", "Candidate-Run: 1\nCandidate-Run: 2"),
        ):
            with self.subTest(kind=kind, message=message), self.assertRaises(ValueError):
                gate.parse_tag_annotation(kind, message)

    def test_full_exact_main_run_selects_only_required_immutable_artifacts(self):
        selected = self.validate()
        self.assertEqual(selected["commit"], self.commit)
        self.assertEqual(selected["run_id"], self.run_id)
        self.assertEqual(set(selected["artifacts"]), gate.REQUIRED_ARTIFACTS)

    def test_wrong_run_commit_repository_branch_event_or_attempt_is_rejected(self):
        for key, value in (
            ("id", 9), ("path", ".github/workflows/other.yml"), ("event", "push"),
            ("head_branch", "feature"), ("head_sha", "c" * 40), ("run_attempt", 2),
            ("status", "in_progress"), ("conclusion", "failure"),
            ("repository", {"id": 999, "full_name": "other/repo"}),
            ("head_repository", {"id": 888, "full_name": self.repo}),
        ):
            with self.subTest(key=key):
                changed = copy.deepcopy(self.run)
                changed[key] = value
                with self.assertRaises(ValueError):
                    self.validate(run=changed)

    def test_every_required_job_must_exist_once_and_pass(self):
        for name in gate.REQUIRED_JOBS:
            for conclusion in ("failure", "skipped", "cancelled", None):
                with self.subTest(name=name, conclusion=conclusion):
                    changed = copy.deepcopy(self.jobs)
                    next(job for job in changed["jobs"] if job["name"] == name)["conclusion"] = conclusion
                    with self.assertRaises(ValueError):
                        self.validate(jobs=changed)
        changed = copy.deepcopy(self.jobs)
        changed["jobs"].append(copy.deepcopy(changed["jobs"][0]))
        changed["total_count"] += 1
        with self.assertRaises(ValueError):
            self.validate(jobs=changed)
        changed = copy.deepcopy(self.jobs)
        changed["total_count"] += 1
        with self.assertRaises(ValueError):
            self.validate(jobs=changed)

    def test_artifacts_must_be_unexpired_complete_unique_and_bound_to_run(self):
        for field, value in (("expired", True), ("digest", "sha256:" + "x" * 64),
                             ("size_in_bytes", 0), ("id", 0)):
            with self.subTest(field=field):
                changed = copy.deepcopy(self.artifacts)
                changed["artifacts"][0][field] = value
                with self.assertRaises(ValueError):
                    self.validate(artifacts=changed)
        for field, value in (("id", 9), ("head_sha", "c" * 40), ("head_branch", "other"),
                             ("repository_id", 888), ("head_repository_id", 888)):
            with self.subTest(field=field):
                changed = copy.deepcopy(self.artifacts)
                changed["artifacts"][0]["workflow_run"][field] = value
                with self.assertRaises(ValueError):
                    self.validate(artifacts=changed)
        changed = copy.deepcopy(self.artifacts)
        changed["artifacts"].append(copy.deepcopy(changed["artifacts"][0]))
        changed["total_count"] += 1
        with self.assertRaises(ValueError):
            self.validate(artifacts=changed)
        changed = copy.deepcopy(self.artifacts)
        changed["total_count"] += 1
        with self.assertRaises(ValueError):
            self.validate(artifacts=changed)

    def test_windows_only_mode_requires_explicit_tag_opt_in_and_all_windows_jobs(self):
        self.assertEqual(gate.parse_tag_platforms("tag", "release\n\nCandidate-Run: 12345\n"), "all")
        self.assertEqual(
            gate.parse_tag_platforms("tag", "release\n\nCandidate-Run: 12345\nCandidate-Platforms: windows\n"),
            "windows",
        )
        for bad in (
            "Candidate-Platforms: macos",
            "Candidate-Platforms: windows\nCandidate-Platforms: all",
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                gate.parse_tag_platforms("tag", bad)
        win_jobs = {"jobs": [
            {"name": name, "status": "completed",
             "conclusion": "skipped" if name in gate.MACOS_OPTIONAL_JOBS else "success"}
            for name in sorted(gate.REQUIRED_JOBS)
        ]}
        win_jobs["total_count"] = len(win_jobs["jobs"])
        win_artifacts = {"artifacts": [a for a in self.artifacts["artifacts"] if a["name"] != "macos-release"]}
        win_artifacts["total_count"] = len(win_artifacts["artifacts"])
        # Default "all" mode MUST still reject a windows-only run.
        with self.assertRaises(ValueError):
            self.validate(jobs=win_jobs, artifacts=win_artifacts)
        selected = gate.validate_metadata(
            self.run, win_jobs, win_artifacts,
            repository=self.repo, commit=self.commit, run_id=self.run_id, platforms="windows",
        )
        self.assertEqual(selected["platforms"], "windows")
        self.assertEqual(set(selected["artifacts"]), gate.WINDOWS_REQUIRED_ARTIFACTS)
        # A failed/cancelled Mac job or missing Windows job must still fail closed.
        bad_mac = copy.deepcopy(win_jobs)
        next(j for j in bad_mac["jobs"] if j["name"] == "macos-release-package")["conclusion"] = "cancelled"
        with self.assertRaises(ValueError):
            gate.validate_metadata(
                self.run, bad_mac, win_artifacts,
                repository=self.repo, commit=self.commit, run_id=self.run_id, platforms="windows",
            )
        bad_win = copy.deepcopy(win_jobs)
        next(j for j in bad_win["jobs"] if j["name"] == "windows-onefile-migration")["conclusion"] = "failure"
        with self.assertRaises(ValueError):
            gate.validate_metadata(
                self.run, bad_win, win_artifacts,
                repository=self.repo, commit=self.commit, run_id=self.run_id, platforms="windows",
            )


class ArtifactEnvelopeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.archive = self.root / "envelope.zip"
        self.out = self.root / "out"
        self.out.mkdir()

    def envelope_hash(self):
        with self.archive.open("rb") as stream:
            return "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()

    def test_exact_files_are_verified_before_extraction(self):
        with ZipFile(self.archive, "w") as archive:
            archive.writestr("app.exe", b"one-file-test")
            archive.writestr("app.zip", b"portable-test")
        self.assertEqual(gate.extract_verified_artifact(
            self.archive, self.envelope_hash(), self.out, ["app.exe", "app.zip"]), ["app.exe", "app.zip"])
        self.assertEqual((self.out / "app.exe").read_bytes(), b"one-file-test")

    def test_digest_mismatch_and_extra_paths_fail_without_output(self):
        with ZipFile(self.archive, "w") as archive:
            archive.writestr("app.exe", b"one-file-test")
            archive.writestr("../escape", b"not permitted")
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            gate.extract_verified_artifact(self.archive, "sha256:" + "0" * 64, self.out, ["app.exe"])
        with self.assertRaisesRegex(ValueError, "unexpected"):
            gate.extract_verified_artifact(self.archive, self.envelope_hash(), self.out, ["app.exe"])
        self.assertEqual(list(self.out.iterdir()), [])
        self.assertFalse((self.root / "escape").exists())

    def test_symlink_and_nonempty_output_are_rejected(self):
        info = ZipInfo("app.exe")
        info.create_system = 3
        info.external_attr = 0o120777 << 16
        with ZipFile(self.archive, "w") as archive:
            archive.writestr(info, "../escape")
        with self.assertRaisesRegex(ValueError, "Unsafe artifact entry"):
            gate.extract_verified_artifact(self.archive, self.envelope_hash(), self.out, ["app.exe"])
        (self.out / "existing").write_text("keep", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "empty"):
            gate.extract_verified_artifact(self.archive, self.envelope_hash(), self.out, ["app.exe"])
        self.assertEqual((self.out / "existing").read_text(encoding="utf-8"), "keep")

    def test_extract_command_rejects_a_different_envelope(self):
        with ZipFile(self.archive, "w") as archive:
            archive.writestr("app.exe", b"one-file-test")
        command = [sys.executable, str(ROOT / "tools/release/verified_candidate.py"), "extract",
                   "--archive", str(self.archive), "--digest", self.envelope_hash(),
                   "--destination", str(self.out), "--file", "app.exe"]
        passed = subprocess.run(command, capture_output=True, text=True)
        self.assertEqual(passed.returncode, 0, passed.stderr)
        self.assertEqual((self.out / "app.exe").read_bytes(), b"one-file-test")
        (self.out / "app.exe").unlink()
        self.archive.write_bytes(b"replaced after metadata validation")
        failed = subprocess.run(command, capture_output=True, text=True)
        self.assertNotEqual(failed.returncode, 0)
        self.assertEqual(list(self.out.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
