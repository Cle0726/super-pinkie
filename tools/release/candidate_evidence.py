"""Validate package-specific migration receipts before release promotion."""
import argparse
import hashlib
import json
from pathlib import Path
import re


READOUTS = frozenset({
    "sessions.list", "chat.history", "pinkie.prefs.get", "agents.files.get",
    "pinkie.modelSetup.list", "pinkie.connectors.list", "skills list",
})
FILE_SUFFIXES = frozenset({
    "/50a1a533-2af4-487d-af44-6fc24289b005.jsonl", "/sessions.json",
    "/MEMORY.md", "/skills/k5-fixture-skill/SKILL.md", "/sessions/prefs.json",
})
ALLOWED_CONFIG = (
    {"path": "/session", "change": "added"},
    {"path": "/session/reset/mode", "change": "added"},
    # v2.5.60: setup.py raises session.maintenance retention so 30-day pruning never deletes chats (#1369),
    # and updates agents.list (update_plan deny rule #1356 and disabled-by-default phone agent #1330).
    {"path": "/session/maintenance", "change": "added"},
    {"path": "/agents/list", "change": "modified"},
)


def file_hash(path):
    path = Path(path)
    if path.is_symlink() or not path.is_file() or path.stat().st_size < 1:
        raise ValueError("Release package must be a nonempty regular file")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


PLATFORMS = frozenset({"all", "windows"})


def package_names(version, platforms="all"):
    if platforms not in PLATFORMS:
        raise ValueError("Invalid release platforms")
    if not isinstance(version, str) or not re.fullmatch(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", version):
        raise ValueError("Invalid release version")
    names = {
        "windows_portable": f"super-pinkie-windows-{version}-portable.zip",
        "windows_onefile": f"super-pinkie-windows-{version}.exe",
        "windows_setup": f"SuperPinkie-Setup-{version}-win64.zip",
    }
    if platforms == "all":
        names["macos"] = f"super-pinkie-macos-{version}.zip"
    return names


def validate_migration(report, kind, digest, commit, previous_commit):
    if kind not in ("windows_portable", "windows_onefile", "macos") or not isinstance(report, dict):
        raise ValueError("Unknown or missing migration report")
    candidate = (report.get("package_sha256") or {}).get("candidate") if kind == "macos" else report.get("candidate_sha256")
    if candidate != digest:
        raise ValueError(f"{kind}: tested executable or archive differs from release asset")
    if kind == "macos" and report.get("status") != "passed_isolated_candidate_migration":
        raise ValueError("Mac migration did not finish successfully")
    if kind == "windows_onefile" and report.get("status") != "passed_onefile_migration":
        raise ValueError("One-file startup preflight is not an upgrade and rollback proof")
    fingerprints = []
    for phase, expected in (("old", previous_commit), ("new", commit), ("restored", previous_commit)):
        item = report.get(phase)
        if not isinstance(item, dict) or item.get("commit") != expected:
            raise ValueError(f"{kind}: wrong {phase} package identity")
        if phase == "new" and item.get("core") != "cle":
            raise ValueError(f"{kind}: new package does not use the expected core")
        readouts, hashes = item.get("readouts"), item.get("hashes")
        if (not isinstance(readouts, dict) or set(readouts) != READOUTS
                or any(value is not True for value in readouts.values())):
            raise ValueError(f"{kind}: {phase} is missing one of seven successful data reads")
        if (not isinstance(hashes, dict) or len(hashes) < len(FILE_SUFFIXES)
                or any(not isinstance(k, str) or not isinstance(v, str)
                       or not re.fullmatch(r"[0-9a-f]{64}", v) for k, v in hashes.items())):
            raise ValueError(f"{kind}: {phase} has invalid data fingerprints")
        paths = ["/" + name.replace("\\", "/").lstrip("/") for name in hashes]
        if any(sum(path.endswith(suffix) for path in paths) != 1 for suffix in FILE_SUFFIXES):
            raise ValueError(f"{kind}: {phase} lacks one of the five user-data fingerprints")
        if kind == "windows_onefile":
            native = report.get("native", {}).get(phase, {})
            healthy = {"ready": True, "status": 200}
            if (native.get("native_ui_ready") is not True or native.get("input_matches") is not True
                    or native.get("process_alive") is not True or native.get("initial_health") != healthy
                    or native.get("final_health") != healthy or native.get("readouts") != readouts):
                raise ValueError(f"One-file {phase} did not pass native UI, data and health checks")
        fingerprints.append(hashes)
    if fingerprints[0] != fingerprints[1] or fingerprints[0] != fingerprints[2]:
        raise ValueError(f"{kind}: synthetic user data differs after upgrade or rollback")
    for stage in ("old->new", "old->restored"):
        diff = report.get(stage)
        if not isinstance(diff, dict) or diff.get("data_hashes_equal") is not True:
            raise ValueError(f"{kind}: {stage} did not preserve user data")
        changes = diff.get("config_diff")
        if not isinstance(changes, list) or any(change not in ALLOWED_CONFIG for change in changes):
            raise ValueError(f"{kind}: {stage} has unreviewed configuration changes")
        if kind == "windows_portable" and stage == "old->restored" and changes:
            raise ValueError("Windows portable rollback did not restore the original configuration")
        if kind == "macos" and diff.get("models_connectors_same") is not True:
            raise ValueError(f"Mac {stage} changed models or connectors")


def validate_startup(report, digest, commit):
    if (not isinstance(report, dict) or report.get("passed") is not True or report.get("playing") is not True
            or report.get("candidate_sha256") != digest or report.get("commit") != commit):
        raise ValueError("Windows startup did not exercise the signed portable ZIP while playing")
    if report.get("handoff_process_exit", "missing") is not None or report.get("handoff_health") != {"ready": True, "status": 200}:
        raise ValueError("Windows startup did not end with a live process and healthy gateway")
    for key in ("before", "after", "handoff", "work"):
        rect = report.get(key)
        if not isinstance(rect, list) or len(rect) != 4 or not all(type(v) is int for v in rect):
            raise ValueError("Missing Windows startup geometry")
    left, top, right, bottom = report["work"]
    x, y, end_x, end_y = report["before"]
    if (not (left <= x < end_x <= right and top <= y < end_y <= bottom)
            or abs(x + end_x - left - right) > 2 or abs(y + end_y - top - bottom) > 2):
        raise ValueError("Windows startup window is not centered in its work area")
    expected = [x + 48, y + 28, end_x + 48, end_y + 28]
    if (report["after"] != report["handoff"]
            or any(abs(actual - target) > 3 for actual, target in zip(report["after"], expected))):
        raise ValueError("Windows startup window did not retain the drag at handoff")


SETUP_CHECKS = frozenset({
    "fresh_install", "reinstall_over_older_running_copy", "changed_persona_blocked", "missing_signature_blocked",
    "changed_checker_blocked", "reinstall_after_block", "user_data_kept", "uninstall",
    "untouched_package_not_blocked", "outside_settings_ignored", "changed_node_blocked", "changed_kernel_blocked",
    "changed_package_signature_blocked", "added_code_blocked",
})


def validate_setup(report, digest, portable, commit):
    """The downloadable setup carries the tested portable ZIP and was clicked through on Windows."""
    if (not isinstance(report, dict) or report.get("status") != "passed" or report.get("commit") != commit
            or report.get("candidate_sha256") != digest or report.get("portable_sha256") != portable):
        raise ValueError("Windows setup test did not exercise this exact installer and portable ZIP")
    checks = report.get("checks")
    if not isinstance(checks, dict) or set(checks) != SETUP_CHECKS or any(value is not True for value in checks.values()):
        raise ValueError("Windows setup test is missing a passing install, block, reinstall or uninstall check")


def validate_mac_native(report, digest):
    if not isinstance(report, dict) or report.get("status") != "passed":
        raise ValueError("Mac native smoke did not pass")
    if report.get("candidate_sha256") != digest:
        raise ValueError("Mac native test did not exercise the exact release archive")
    phases = report.get("phases")
    if not isinstance(phases, list) or [item.get("phase") for item in phases] != ["fresh", "upgrade-old", "upgrade"]:
        raise ValueError("Mac native smoke lacks the fresh and upgraded profiles")
    for phase in phases:
        if ("launcher_exit" not in phase or phase.get("launcher_exit") is not None or phase.get("gateway_ready") is not True
                or phase.get("gateway_listening") is not True
                or type(phase.get("authorized_timeout_used")) is not bool):
            raise ValueError("Mac native smoke did not finish in a healthy state")
    if phases[1]["authorized_timeout_used"] or sum(item["authorized_timeout_used"] for item in phases) > 1:
        raise ValueError("Mac native timeout allowance exceeded or used on the old baseline")


def validate_reports(reports, asset_hashes, commit, previous_commit, platforms="all"):
    if platforms not in PLATFORMS:
        raise ValueError("Invalid release platforms")
    kinds = ("windows_portable", "windows_onefile", "macos") if platforms == "all" else ("windows_portable", "windows_onefile")
    required = set(kinds) | {"windows_startup", "windows_setup"} | ({"mac_native"} if platforms == "all" else set())
    if not isinstance(reports, dict) or set(reports) != required:
        raise ValueError("Acceptance requires all platform migrations and native smoke reports")
    if (not re.fullmatch(r"[0-9a-f]{40}", commit)
            or not re.fullmatch(r"[0-9a-f]{40}", previous_commit) or commit == previous_commit):
        raise ValueError("Candidate and baseline commits must be distinct full hashes")
    if not isinstance(asset_hashes, dict) or set(asset_hashes) != {*kinds, "windows_setup"}:
        raise ValueError("Expected exact release-package hashes for target platforms")
    for kind, sha in asset_hashes.items():
        if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha):
            raise ValueError(f"Invalid {kind} package digest")
    for kind in kinds:
        validate_migration(reports[kind], kind, asset_hashes[kind], commit, previous_commit)
    validate_startup(reports["windows_startup"], asset_hashes["windows_portable"], commit)
    validate_setup(reports["windows_setup"], asset_hashes["windows_setup"], asset_hashes["windows_portable"], commit)
    if platforms == "all":
        validate_mac_native(reports["mac_native"], asset_hashes["macos"])


def assemble_receipt(*, paths, reports, run_id, commit, version, previous_commit, previous_version, platforms="all"):
    names = package_names(version, platforms=platforms)
    package_names(previous_version, platforms=platforms)
    if tuple(map(int, previous_version.split("."))) >= tuple(map(int, version.split("."))):
        raise ValueError("Previous release must have an older version")
    if type(run_id) is not int or run_id < 1 or not isinstance(paths, dict) or set(paths) != set(names):
        raise ValueError("A candidate run and exact target package paths are required")
    assets = {}
    for kind, name in names.items():
        path = Path(paths[kind])
        if path.name != name:
            raise ValueError(f"{kind}: unexpected release asset name")
        assets[kind] = {"name": name, "sha256": file_hash(path), "size": path.stat().st_size}
    validate_reports(reports, {kind: item["sha256"] for kind, item in assets.items()},
                     commit, previous_commit, platforms=platforms)
    receipt = {
        "schema": 1, "run_id": run_id, "commit": commit, "version": version,
        "previous_commit": previous_commit, "previous_version": previous_version,
        "assets": assets, "reports": reports,
    }
    if platforms != "all":
        receipt["platforms"] = platforms
    return receipt


def verify_receipt(receipt, *, paths, run_id, commit, version, previous_commit, platforms="all"):
    if not isinstance(receipt, dict) or not isinstance(receipt.get("previous_version"), str):
        raise ValueError("Invalid acceptance receipt")
    if receipt.get("platforms", "all") != platforms:
        raise ValueError("Acceptance receipt platform scope mismatch")
    expected = assemble_receipt(
        paths=paths, reports=receipt.get("reports"), run_id=run_id,
        commit=commit, version=version, previous_commit=previous_commit,
        previous_version=receipt["previous_version"], platforms=platforms,
    )
    if receipt != expected:
        raise ValueError("Acceptance receipt identity or package bytes do not match")
    return expected


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("create", "verify"))
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--receipt", type=Path, required=True)
    parser.add_argument("--run-id", type=int, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--previous-commit", required=True)
    parser.add_argument("--previous-version")
    parser.add_argument("--reports", type=Path)
    parser.add_argument("--platforms", choices=("all", "windows"), default="all")
    args = parser.parse_args()
    names = package_names(args.version, platforms=args.platforms)
    if (args.assets.is_symlink() or not args.assets.is_dir()
            or {p.name for p in args.assets.iterdir()} != set(names.values())):
        raise ValueError("Asset directory must contain only the exact target package names")
    paths = {kind: args.assets / name for kind, name in names.items()}
    if args.action == "create":
        if args.reports is None or args.previous_version is None or args.receipt.exists():
            raise ValueError("Create requires reports, previous version, and a new receipt path")
        def read(name):
            path = args.reports / name
            if path.is_symlink() or not path.is_file():
                raise ValueError("Missing or unsafe migration report")
            return json.loads(path.read_text(encoding="utf-8-sig"))
        reports = {
            "windows_portable": read("windows-portable.json"),
            "windows_onefile": read("windows-onefile.json"),
            "windows_startup": read("windows-startup.json"),
            "windows_setup": read("windows-setup.json"),
        }
        if args.platforms == "all":
            reports["macos"] = read("macos-migration.json")
            reports["mac_native"] = read("macos-native.json")
        receipt = assemble_receipt(paths=paths, reports=reports, run_id=args.run_id,
                                   commit=args.commit, version=args.version,
                                   previous_commit=args.previous_commit, previous_version=args.previous_version,
                                   platforms=args.platforms)
        with args.receipt.open("x", encoding="utf-8") as stream:
            json.dump(receipt, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
    else:
        if args.receipt.is_symlink() or not args.receipt.is_file():
            raise ValueError("Missing or unsafe acceptance receipt")
        receipt = json.loads(args.receipt.read_text(encoding="utf-8-sig"))
        if args.previous_version is not None and receipt.get("previous_version") != args.previous_version:
            raise ValueError("Acceptance baseline version mismatch")
        verify_receipt(receipt, paths=paths, run_id=args.run_id, commit=args.commit,
                       version=args.version, previous_commit=args.previous_commit,
                       platforms=args.platforms)
    print(f"{len(names)} exact release packages and migration receipts verified for run {args.run_id} ({args.platforms})")


if __name__ == "__main__":
    main()
