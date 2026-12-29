"""Fail-closed identity checks for promoting an already-verified candidate.

This module is deliberately offline: the calling workflow obtains GitHub API
responses with its read-only Actions token, downloads the selected immutable
artifacts, and separately validates the acceptance receipt and package hashes.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import stat
from zipfile import ZipFile


REQUIRED_JOBS = frozenset({
    "verify / verify", "notes", "macos-release-package", "windows",
    "windows-smoke / smoke", "windows-legacy-smoke / smoke",
    "windows-in-place-update / probe", "windows-live-channel-update / probe",
    "ui-parity", "windows-data-migration", "macos-data-migration",
    "windows-onefile-migration", "windows-setup / setup", "candidate-evidence",
})
MACOS_OPTIONAL_JOBS = frozenset({
    "macos-release-package", "macos-data-migration", "ui-parity",
})
WINDOWS_REQUIRED_JOBS = REQUIRED_JOBS - MACOS_OPTIONAL_JOBS
REQUIRED_ARTIFACTS = frozenset({"windows-release", "macos-release", "release-acceptance"})
WINDOWS_REQUIRED_ARTIFACTS = frozenset({"windows-release", "release-acceptance"})
PLATFORMS = frozenset({"all", "windows"})


def parse_tag_annotation(object_type, text):
    if object_type != "tag":
        raise ValueError("Release requires an annotated tag naming one exact candidate run")
    lines = [line for line in text.splitlines() if line.strip().lower().startswith("candidate-run:")]
    if len(lines) != 1:
        raise ValueError("Tag must contain exactly one Candidate-Run line")
    match = re.fullmatch(r"Candidate-Run: ([1-9][0-9]{0,18})", lines[0])
    if not match:
        raise ValueError("Invalid Candidate-Run value")
    return int(match.group(1))


def parse_tag_platforms(object_type, text):
    if object_type != "tag":
        raise ValueError("Release requires an annotated tag naming one exact candidate run")
    lines = [line for line in text.splitlines() if line.strip().lower().startswith("candidate-platforms:")]
    if not lines:
        return "all"
    if len(lines) != 1:
        raise ValueError("Tag must contain at most one Candidate-Platforms line")
    match = re.fullmatch(r"Candidate-Platforms: (all|windows)", lines[0])
    if not match:
        raise ValueError("Invalid Candidate-Platforms value")
    return match.group(1)


def validate_metadata(run, jobs, artifacts, *, repository, commit, run_id, platforms="all"):
    if platforms not in PLATFORMS:
        raise ValueError("Invalid candidate platforms")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise ValueError("Invalid repository")
    if not re.fullmatch(r"[0-9a-f]{40}", commit) or type(run_id) is not int or run_id < 1:
        raise ValueError("Invalid commit or run id")
    if not isinstance(run, dict) or (
        run.get("id") != run_id
        or run.get("path") != ".github/workflows/release-candidate.yml"
        or run.get("event") != "workflow_dispatch"
        or run.get("head_branch") != "main"
        or run.get("head_sha") != commit
        or run.get("run_attempt") != 1
        or run.get("status") != "completed"
        or run.get("conclusion") != "success"
        or (run.get("repository") or {}).get("full_name") != repository
        or (run.get("head_repository") or {}).get("full_name") != repository
    ):
        raise ValueError("Candidate run is not a successful first-attempt main build of this exact commit")
    repo_id = run["repository"].get("id")
    if type(repo_id) is not int or repo_id < 1 or run["head_repository"].get("id") != repo_id:
        raise ValueError("Candidate repository identity mismatch")
    if not isinstance(jobs, dict) or not isinstance(jobs.get("jobs"), list):
        raise ValueError("Missing candidate jobs")
    if jobs.get("total_count") != len(jobs["jobs"]):
        raise ValueError("Incomplete candidate jobs response")
    if platforms == "all":
        for name in REQUIRED_JOBS:
            matches = [job for job in jobs["jobs"] if job.get("name") == name]
            if len(matches) != 1 or matches[0].get("status") != "completed" or matches[0].get("conclusion") != "success":
                raise ValueError(f"Required candidate job did not uniquely pass: {name}")
    else:
        for name in WINDOWS_REQUIRED_JOBS:
            matches = [job for job in jobs["jobs"] if job.get("name") == name]
            if len(matches) != 1 or matches[0].get("status") != "completed" or matches[0].get("conclusion") != "success":
                raise ValueError(f"Required candidate job did not uniquely pass: {name}")
        for name in MACOS_OPTIONAL_JOBS:
            matches = [job for job in jobs["jobs"] if job.get("name") == name]
            if any(job.get("status") != "completed" or job.get("conclusion") != "skipped" for job in matches):
                raise ValueError(f"Skipped Mac job has unexpected status in windows-only run: {name}")
    if not isinstance(artifacts, dict) or not isinstance(artifacts.get("artifacts"), list):
        raise ValueError("Missing candidate artifacts")
    if artifacts.get("total_count") != len(artifacts["artifacts"]):
        raise ValueError("Incomplete candidate artifacts response")
    if platforms == "windows" and any(a.get("name") == "macos-release" for a in artifacts["artifacts"]):
        raise ValueError("Windows-only candidate must not contain macos-release artifact")
    selected = {}
    required_artifacts = REQUIRED_ARTIFACTS if platforms == "all" else WINDOWS_REQUIRED_ARTIFACTS
    for name in required_artifacts:
        matches = [artifact for artifact in artifacts["artifacts"] if artifact.get("name") == name]
        if len(matches) != 1:
            raise ValueError(f"Required artifact is missing or ambiguous: {name}")
        artifact = matches[0]
        origin = artifact.get("workflow_run") or {}
        digest = artifact.get("digest")
        if (type(artifact.get("id")) is not int or artifact["id"] < 1
                or artifact.get("expired") is not False
                or type(artifact.get("size_in_bytes")) is not int or artifact["size_in_bytes"] < 1
                or not isinstance(digest, str) or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest)
                or origin.get("id") != run_id or origin.get("head_sha") != commit
                or origin.get("head_branch") != "main" or origin.get("repository_id") != repo_id
                or origin.get("head_repository_id") != repo_id):
            raise ValueError(f"Candidate artifact provenance is invalid: {name}")
        selected[name] = {"id": artifact["id"], "digest": digest}
    if len({item["id"] for item in selected.values()}) != len(selected):
        raise ValueError("Candidate artifact identifiers must be distinct")
    return {"run_id": run_id, "commit": commit, "repository": repository, "platforms": platforms, "artifacts": selected}


def extract_verified_artifact(archive, expected_digest, destination, expected_files):
    """Verify the GitHub artifact envelope, then extract only exact flat files."""
    if not isinstance(expected_digest, str) or not re.fullmatch(r"sha256:[0-9a-f]{64}", expected_digest):
        raise ValueError("Invalid artifact envelope digest")
    archive = Path(archive)
    with archive.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    if "sha256:" + actual != expected_digest:
        raise ValueError("Artifact envelope digest mismatch")
    if not isinstance(expected_files, (list, tuple)) or any(not isinstance(name, str) for name in expected_files):
        raise ValueError("Unsafe expected artifact names")
    names = set(expected_files)
    if (not names or len(names) != len(expected_files)
            or any(not re.fullmatch(r"[A-Za-z0-9_.-]+", name) or name in {".", ".."} for name in names)):
        raise ValueError("Unsafe expected artifact names")
    destination = Path(destination)
    if not destination.is_dir() or destination.is_symlink() or any(destination.iterdir()):
        raise ValueError("Artifact extraction requires an empty, non-symlink directory")
    made = []
    try:
        with ZipFile(archive) as package:
            infos = package.infolist()
            if len(infos) != len(names) or {info.filename for info in infos} != names:
                raise ValueError("Artifact has unexpected, missing, or duplicate entries")
            for info in infos:
                mode = info.external_attr >> 16
                if info.is_dir() or stat.S_ISLNK(mode) or info.file_size < 1 or info.file_size > 10 * 1024**3:
                    raise ValueError("Unsafe artifact entry")
                target = destination / info.filename
                with package.open(info) as source, target.open("xb") as output:
                    made.append(target)
                    shutil.copyfileobj(source, output, length=1024 * 1024)
    except Exception:
        for path in made:
            path.unlink(missing_ok=True)
        raise
    return sorted(names)


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="action", required=True)
    metadata = commands.add_parser("metadata")
    metadata.add_argument("--tag-type", required=True)
    metadata.add_argument("--tag-message", type=Path, required=True)
    metadata.add_argument("--run", type=Path, required=True)
    metadata.add_argument("--jobs", type=Path, required=True)
    metadata.add_argument("--artifacts", type=Path, required=True)
    metadata.add_argument("--repository", required=True)
    metadata.add_argument("--commit", required=True)
    metadata.add_argument("--out", type=Path, required=True)
    extract = commands.add_parser("extract")
    extract.add_argument("--archive", type=Path, required=True)
    extract.add_argument("--digest", required=True)
    extract.add_argument("--destination", type=Path, required=True)
    extract.add_argument("--file", action="append", required=True)
    args = parser.parse_args()
    if args.action == "extract":
        result = extract_verified_artifact(args.archive, args.digest, args.destination, args.file)
        print(f"Verified and extracted {len(result)} expected artifact files")
        return
    tag_text = args.tag_message.read_text(encoding="utf-8")
    run_id = parse_tag_annotation(args.tag_type, tag_text)
    platforms = parse_tag_platforms(args.tag_type, tag_text)
    def read(path):
        return json.loads(path.read_text(encoding="utf-8"))
    selected = validate_metadata(read(args.run), read(args.jobs), read(args.artifacts),
                                 repository=args.repository, commit=args.commit, run_id=run_id,
                                 platforms=platforms)
    args.out.write_text(json.dumps(selected, indent=2) + "\n", encoding="utf-8")
    print(f"Selected verified candidate run {run_id} for {args.commit}")


if __name__ == "__main__":
    main()
