"""Publish an already-prepared release in one step.

  python tools/release/publish_ready.py             # is this version ready?
  python tools/release/publish_ready.py --publish   # tag it; release.yml promotes the tested packages

Reads GitHub only, so the state of the local checkout does not matter. Nothing
is built or tested here: without a passing candidate it stops and says why.
Only use --publish after the user has said to release.
"""
import argparse
import json
import subprocess
import sys

if __package__:
    from . import phone_packages, verified_candidate
else:
    import phone_packages
    import verified_candidate

REPOSITORY = "Cle0726/super-pinkie"


def gh(*args, payload=None):
    result = subprocess.run(["gh", "api", *args], input=payload, check=True, capture_output=True,
                            text=True, encoding="utf-8", timeout=90)
    return result.stdout


def pick_candidate(runs, version_at, version):
    """Newest first-attempt main candidate of this VERSION, whatever its outcome."""
    for run in sorted(runs, key=lambda run: run["id"], reverse=True):
        if (run.get("event") == "workflow_dispatch" and run.get("head_branch") == "main"
                and run.get("conclusion") != "cancelled" and version_at(run["head_sha"]) == version):
            return run
    return None


def readiness(run, version):
    if run is None:
        return "missing", f"v{version} 还没有候选包：合并时应当自动开始，请看 release-prepare 的运行记录。"
    link = f"候选包 {run['id']}（{run['head_sha'][:9]}）"
    if run["status"] != "completed":
        return "running", f"v{version} 正在准备：{link}还在跑。"
    if run["conclusion"] != "success" or run.get("run_attempt") != 1:
        return "failed", f"v{version} 没准备好：{link}没有一次通过，修好后重新起一个候选包。"
    return "ready", f"v{version} 可以发布：{link}已全部通过。"


def phone_status(run, built):
    """Phone packages never hold a release back, so say plainly what will and will not go out."""
    if run is None:
        return "手机包：还没有开始打（release-phone.yml）。现在发布只有电脑版。"
    if run["status"] != "completed":
        return f"手机包：还在打（运行 {run['id']}）。现在发布只有电脑版。"
    if "phone-release" not in built:
        return f"手机包：没有打出来（运行 {run['id']}）。"
    labels = [label for name, label in (("phone-android", "安卓"), ("phone-ios", "苹果")) if name in built]
    missing = [label for name, label in (("phone-android", "安卓"), ("phone-ios", "苹果")) if name not in built]
    note = f"；{'和'.join(missing)}没打出来，看运行 {run['id']}" if missing else ""
    return f"手机包：{'和'.join(labels)}{note}。"


def phone_line(base, commit):
    """Never stops the computer release, not even when the phone run cannot be read."""
    try:
        runs = json.loads(gh(f"{base}/actions/workflows/release-phone.yml/runs?head_sha={commit}&per_page=30"))
        run = phone_packages.latest_run(runs["workflow_runs"], commit)
        built = set()
        if run and run["status"] == "completed":
            listed = json.loads(gh(f"{base}/actions/runs/{run['id']}/artifacts?per_page=100"))
            built = {item["name"] for item in listed["artifacts"]}
    except (subprocess.SubprocessError, ValueError, KeyError) as error:
        return f"手机包：状态读不到（{type(error).__name__}）。"
    return phone_status(run, built)


def tag_message(version, run_id, platforms):
    return f"Super Pinkie v{version}\n\nCandidate-Run: {run_id}\nCandidate-Platforms: {platforms}\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--publish", action="store_true", help="create the release tag (user approval required)")
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    base = f"repos/{REPOSITORY}"

    def version_at(ref):
        return gh(f"{base}/contents/VERSION?ref={ref}", "-H", "Accept: application/vnd.github.raw").strip()

    version = version_at("main")
    if json.loads(gh(f"{base}/git/matching-refs/tags/v{version}")):
        print(f"v{version} 已经打过发布标签，不能重复发布。")
        return 1
    runs = json.loads(gh(f"{base}/actions/workflows/release-candidate.yml/runs?per_page=30"))["workflow_runs"]
    run = pick_candidate(runs, version_at, version)
    state, text = readiness(run, version)
    print(text)
    if state != "ready":
        return 1
    # The same check release.yml makes, before a tag exists.
    jobs = json.loads(gh(f"{base}/actions/runs/{run['id']}/jobs?per_page=100"))
    artifacts = json.loads(gh(f"{base}/actions/runs/{run['id']}/artifacts?per_page=100"))
    mac = any(item["name"] == "macos-release" for item in artifacts["artifacts"])
    platforms = "all" if mac else "windows"
    verified_candidate.validate_metadata(run, jobs, artifacts, repository=REPOSITORY, commit=run["head_sha"],
                                         run_id=run["id"], platforms=platforms)
    print("平台：" + ("Windows 和 Mac" if mac else "只有 Windows"))
    print(phone_line(base, run["head_sha"]))
    if not args.publish:
        return 0
    tag = json.loads(gh(f"{base}/git/tags", "--input", "-", payload=json.dumps({
        "tag": f"v{version}", "message": tag_message(version, run["id"], platforms),
        "object": run["head_sha"], "type": "commit"})))
    gh(f"{base}/git/refs", "--input", "-", payload=json.dumps({"ref": f"refs/tags/v{version}", "sha": tag["sha"]}))
    print(f"已打标签 v{version}，release.yml 正在发布这份候选包。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
