"""Stage the exact accepted Actions artifacts; never publish or create tags."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

if __package__:
    from . import candidate_evidence, verified_candidate
else:  # Invoked as python tools/release/stage_candidate.py in the tag workflow.
    import candidate_evidence
    import verified_candidate


def prepare_stage(*, run, jobs, artifacts, repository, commit, run_id, version,
                  work, fetch_archive, resolve_previous):
    selected = verified_candidate.validate_metadata(
        run, jobs, artifacts, repository=repository, commit=commit, run_id=run_id)
    names = candidate_evidence.package_names(version)
    work = Path(work)
    work.mkdir(parents=True, exist_ok=False)
    for label in ("windows", "macos", "acceptance", "assets", "stage"):
        (work / label).mkdir()
    packages = (
        ("windows-release", "windows", [names["windows_portable"], names["windows_onefile"]]),
        ("macos-release", "macos", [names["macos"]]),
        ("release-acceptance", "acceptance", ["release-acceptance.json"]),
    )
    for artifact_name, folder, expected_files in packages:
        artifact = selected["artifacts"][artifact_name]
        archive = work / (folder + ".artifact.zip")
        fetch_archive(artifact["id"], archive)
        verified_candidate.extract_verified_artifact(
            archive, artifact["digest"], work / folder, expected_files)
    receipt_path = work / "acceptance/release-acceptance.json"
    if receipt_path.stat().st_size > 4 * 1024 * 1024:
        raise ValueError("Acceptance receipt is unexpectedly large")
    receipt = json.loads(receipt_path.read_text(encoding="utf-8-sig"))
    previous_version = receipt.get("previous_version") if isinstance(receipt, dict) else None
    candidate_evidence.package_names(previous_version)
    previous_commit = resolve_previous(previous_version)
    if not isinstance(previous_commit, str) or not re.fullmatch(r"[0-9a-f]{40}", previous_commit):
        raise ValueError("Cannot resolve the reviewed previous release tag")
    originals = {
        "windows_portable": work / "windows" / names["windows_portable"],
        "windows_onefile": work / "windows" / names["windows_onefile"],
        "macos": work / "macos" / names["macos"],
    }
    candidate_evidence.verify_receipt(receipt, paths=originals, run_id=run_id,
                                      commit=commit, version=version, previous_commit=previous_commit)
    # The stage artifact is flat, so its own ZIP envelope can be verified
    # against the upload action's digest before the final publish job uses it.
    staged = {kind: work / "stage" / name for kind, name in names.items()}
    for kind, source in originals.items():
        shutil.copyfile(source, staged[kind])
    shutil.copyfile(receipt_path, work / "stage/release-acceptance.json")
    candidate_evidence.verify_receipt(receipt, paths=staged, run_id=run_id,
                                      commit=commit, version=version, previous_commit=previous_commit)
    return {"run_id": run_id, "version": version, "commit": commit,
            "previous_commit": previous_commit, "stage": str(work / "stage")}


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True,
                          text=True, encoding="utf-8", timeout=90).stdout.strip()


def api_json(repository, endpoint):
    result = subprocess.run(["gh", "api", f"repos/{repository}/{endpoint}"], check=True,
                            capture_output=True, timeout=120)
    return json.loads(result.stdout)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repository", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--work", type=Path, required=True)
    args = parser.parse_args()
    if os.environ.get("GITHUB_ACTIONS") != "true" or not os.environ.get("GH_TOKEN"):
        raise RuntimeError("Release staging requires a disposable Actions runner and read-only Actions token")
    runner = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    work = args.work.resolve()
    if work == runner or not work.is_relative_to(runner):
        raise RuntimeError("Release staging must be a dedicated child of RUNNER_TEMP")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", args.repository):
        raise ValueError("Invalid repository")
    if not args.tag.startswith("v"):
        raise ValueError("Versioned tag required")
    version = args.tag[1:]
    candidate_evidence.package_names(version)
    ref = "refs/tags/" + args.tag
    if git("rev-parse", "HEAD") != args.commit or git("rev-parse", "--verify", ref + "^{commit}") != args.commit:
        raise ValueError("Tag, checkout and candidate commit must match")
    object_type = git("cat-file", "-t", ref)
    annotation = git("for-each-ref", "--format=%(contents)", ref)
    run_id = verified_candidate.parse_tag_annotation(object_type, annotation)
    run = api_json(args.repository, f"actions/runs/{run_id}")
    jobs = api_json(args.repository, f"actions/runs/{run_id}/jobs?per_page=100")
    artifacts = api_json(args.repository, f"actions/runs/{run_id}/artifacts?per_page=100")
    def fetch(artifact_id, target):
        with target.open("xb") as output:
            subprocess.run(["gh", "api", f"repos/{args.repository}/actions/artifacts/{artifact_id}/zip"],
                           stdout=output, check=True, timeout=1200)
    result = prepare_stage(
        run=run, jobs=jobs, artifacts=artifacts, repository=args.repository, commit=args.commit,
        run_id=run_id, version=version, work=work, fetch_archive=fetch,
        resolve_previous=lambda previous: git("rev-parse", "--verify", "refs/tags/v" + previous + "^{commit}"),
    )
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
