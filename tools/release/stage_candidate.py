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
                  work, fetch_archive, resolve_previous, platforms="all"):
    selected = verified_candidate.validate_metadata(
        run, jobs, artifacts, repository=repository, commit=commit, run_id=run_id, platforms=platforms)
    names = candidate_evidence.package_names(version, platforms=platforms)
    work = Path(work)
    work.mkdir(parents=True, exist_ok=False)
    for label in ("windows", "macos", "acceptance", "assets", "stage"):
        (work / label).mkdir()
    packages = [
        ("windows-release", "windows", [names["windows_portable"], names["windows_onefile"], names["windows_setup"]]),
    ]
    if platforms == "all":
        packages.append(("macos-release", "macos", [names["macos"]]))
    packages.append(("release-acceptance", "acceptance", ["release-acceptance.json"]))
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
    candidate_evidence.package_names(previous_version, platforms=platforms)
    previous_commit = resolve_previous(previous_version)
    if not isinstance(previous_commit, str) or not re.fullmatch(r"[0-9a-f]{40}", previous_commit):
        raise ValueError("Cannot resolve the reviewed previous release tag")
    originals = {
        "windows_portable": work / "windows" / names["windows_portable"],
        "windows_onefile": work / "windows" / names["windows_onefile"],
        "windows_setup": work / "windows" / names["windows_setup"],
    }
    if platforms == "all":
        originals["macos"] = work / "macos" / names["macos"]
    candidate_evidence.verify_receipt(receipt, paths=originals, run_id=run_id,
                                      commit=commit, version=version, previous_commit=previous_commit,
                                      platforms=platforms)
    # The stage artifact is flat, so its own ZIP envelope can be verified
    # against the upload action's digest before the final publish job uses it.
    staged = {kind: work / "stage" / name for kind, name in names.items()}
    for kind, source in originals.items():
        shutil.copyfile(source, staged[kind])
    shutil.copyfile(receipt_path, work / "stage/release-acceptance.json")
    candidate_evidence.verify_receipt(receipt, paths=staged, run_id=run_id,
                                      commit=commit, version=version, previous_commit=previous_commit,
                                      platforms=platforms)
    return {"run_id": run_id, "version": version, "commit": commit,
            "previous_commit": previous_commit, "platforms": platforms, "stage": str(work / "stage")}


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True,
                          text=True, encoding="utf-8", timeout=90).stdout.strip()


def api_json(repository, endpoint):
    result = subprocess.run(["gh", "api", f"repos/{repository}/{endpoint}"], check=True,
                            capture_output=True, timeout=120)
    return json.loads(result.stdout)


def resolve_annotated_tag(repository, tag, commit, fetch_json=api_json,
                          parser=verified_candidate.parse_tag_annotation):
    """Read the genuine annotated tag object from GitHub instead of checkout's clobbered ref.

    actions/checkout@v4 rewrites local refs/tags/<tag> to the target commit SHA on
    tag-triggered runs, turning an annotated tag into a lightweight ref locally.
    """
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise ValueError("Invalid repository")
    if not isinstance(tag, str) or not re.fullmatch(r"v[0-9]+(?:\.[0-9]+)+", tag):
        raise ValueError("Versioned tag required")
    if not isinstance(commit, str) or not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Invalid commit")
    ref_data = fetch_json(repository, f"git/ref/tags/{tag}")
    obj = ref_data.get("object") if isinstance(ref_data, dict) else None
    if not isinstance(obj, dict) or ref_data.get("ref") != f"refs/tags/{tag}":
        raise ValueError("Remote tag ref identity mismatch")
    obj_type = obj.get("type")
    if obj_type != "tag":
        return parser(obj_type or "", "")
    tag_sha = obj.get("sha")
    if not isinstance(tag_sha, str) or not re.fullmatch(r"[0-9a-f]{40}", tag_sha):
        raise ValueError("Invalid remote annotated tag SHA")
    tag_data = fetch_json(repository, f"git/tags/{tag_sha}")
    target = tag_data.get("object") if isinstance(tag_data, dict) else None
    if (not isinstance(tag_data, dict) or tag_data.get("tag") != tag
            or not isinstance(target, dict) or target.get("type") != "commit"
            or target.get("sha") != commit):
        raise ValueError("Remote annotated tag does not point to the exact release commit")
    return parser("tag", tag_data.get("message") or "")


def resolve_annotated_tag_info(repository, tag, commit, fetch_json=api_json):
    return resolve_annotated_tag(
        repository, tag, commit, fetch_json=fetch_json,
        parser=lambda obj_type, text: (
            verified_candidate.parse_tag_annotation(obj_type, text),
            verified_candidate.parse_tag_platforms(obj_type, text),
        ),
    )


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
    run_id, platforms = resolve_annotated_tag_info(args.repository, args.tag, args.commit)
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
        platforms=platforms,
    )
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
