"""Native, isolated preflight of a signed Windows one-file candidate.

This proves startup and synthetic-data reads only; it is NOT an upgrade or
rollback test.  The caller retains the input EXE and this file's SHA-256.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
from types import SimpleNamespace
from urllib.request import ProxyHandler, build_opener

import windows_migration as fixture


PORT = 18789  # Only on a disposable Actions runner, never on a real desktop.
HTTP = build_opener(ProxyHandler({}))
REPO = Path(__file__).resolve().parents[2]


def digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def startup_timeout(seconds):
    if type(seconds) is not int or not 30 <= seconds <= 1200:
        raise ValueError("Startup observation limit must be between 30 and 1200 seconds")
    return seconds


def isolated_root(root):
    if os.name != "nt" or os.environ.get("GITHUB_ACTIONS") != "true":
        raise RuntimeError("One-file native probe requires a disposable Windows Actions runner")
    runner = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    root = Path(root).resolve()
    if root == runner or not root.is_relative_to(runner):
        raise RuntimeError("Fixture must be a dedicated child of RUNNER_TEMP")
    root.mkdir(parents=True, exist_ok=False)
    return root


def ensure_empty_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", PORT))


def prepare_profile(root):
    """Use the same LOCALAPPDATA-derived app state as a normal Windows start."""
    root = Path(root)
    home, local, roaming, temp = [root / name for name in ("home", "local", "roaming", "temp")]
    for directory in (home, local, roaming, temp):
        directory.mkdir(parents=True, exist_ok=False)
    state = local / "SuperPinkie"
    state.mkdir()
    cfg = home / ".openclaw"
    data = SimpleNamespace(cfg=cfg, config=cfg / "openclaw.json", state=state)
    fixture.PORT = PORT
    fixture.Probe.seed(data)
    env = {key: os.environ[key] for key in ("SYSTEMROOT", "WINDIR", "COMSPEC", "PATH", "PATHEXT", "ProgramFiles")
           if key in os.environ}
    env.update(USERPROFILE=str(home), HOME=str(home), LOCALAPPDATA=str(local), APPDATA=str(roaming),
               TEMP=str(temp), TMP=str(temp), OPENCLAW_STATE_DIR=str(cfg),
               OPENCLAW_CONFIG_PATH=str(data.config), OPENCLAW_GATEWAY_PORT=str(PORT),
               PINKIE_GATEWAY_URL=f"http://127.0.0.1:{PORT}/", PYTHONUTF8="1", NO_PROXY="*",
               OPENCLAW_NO_AUTO_UPDATE="1", OPENCLAW_SKIP_CHANNELS="1",
               OPENCLAW_DISABLE_BONJOUR="1", PINKIE_MANAGED_GATEWAY="1")
    return SimpleNamespace(home=home, local=local, temp=temp, state=state, cfg=cfg, data=data, env=env)


def health_sample():
    try:
        with HTTP.open(f"http://127.0.0.1:{PORT}/readyz", timeout=2) as response:
            value = json.load(response)
            return {"ready": response.status == 200 and isinstance(value, dict) and value.get("ready") is True,
                    "status": response.status}
    except (OSError, ValueError) as error:
        return {"ready": False, "status": getattr(error, "code", None),
                "type": type(getattr(error, "reason", error)).__name__}


def ready():
    return health_sample()["ready"]


def summarize_log(path, root):
    """Only log presence and coarse markers; never copy credentials or contents."""
    path = Path(path)
    if not path.is_file() or path.is_symlink():
        return None
    markers = ("error", "failed", "failure", "traceback", "exception", "timeout", "permission",
               "denied", "signature", "tamper", "guard", "alert", "counter", "module",
               "gateway", "ready", "listening", "enoent")
    size = path.stat().st_size
    with path.open("rb") as stream:
        stream.seek(max(0, size - 2_000_000))
        original = stream.read().decode("utf-8", errors="replace")
        tail = original.lower()
    return {"path": str(path.relative_to(root)), "bytes": size,
            "markers": [marker for marker in markers if marker in tail],
            "exception_types": sorted(set(re.findall(r"\b([A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception)):", original)))[:20],
            "missing_modules": sorted(set(re.findall(r"No module named ['\"]([A-Za-z0-9_.]+)['\"]", original)))[:20]}


def summarize_cli_failure(arguments, result):
    text = (result.stdout + "\n" + result.stderr).lower()
    markers = ("unauthorized", "unauthenticated", "authentication", "token", "pairing", "scope",
               "forbidden", "denied", "timeout", "connect", "closed", "method", "device", "protocol",
               "invalid", "missing", "error", "identity required", "device identity mismatch",
               "metadata", "approval", "nonce", "signature", "expired", "1006", "1008", "1013")
    return {"method": arguments[2] if len(arguments) > 2 and arguments[0:2] == ["gateway", "call"] else arguments[0],
            "returncode": result.returncode, "stdout_bytes": len(result.stdout.encode("utf-8")),
            "stderr_bytes": len(result.stderr.encode("utf-8")),
            "markers": [marker for marker in markers if marker in text]}


def diagnostic_snapshot(root, temp, process, started):
    """Keep bounded observations from the synthetic fixture, not raw logs."""
    snapshot = {"elapsed_seconds": round(time.monotonic() - started, 1),
                "launcher_exitcode": process.poll() if process else None,
                "gateway_ready": ready(), "gateway_listening": False,
                "extractions": [], "extraction_dir_count": len(list(Path(temp).glob("_MEI*"))),
                "children": [], "logs": []}
    with socket.socket() as connection:
        connection.settimeout(1)
        snapshot["gateway_listening"] = connection.connect_ex(("127.0.0.1", PORT)) == 0
    for info_file in Path(temp).glob("_MEI*/build-info.json"):
        try:
            info = json.loads(info_file.read_text(encoding="utf-8-sig"))
            snapshot["extractions"].append({key: info.get(key) for key in ("version", "commit", "guard", "core")})
        except (OSError, ValueError):
            snapshot["extractions"].append({"invalid_build_info": True})
    state = Path(root) / "local/SuperPinkie"
    cfg = Path(root) / "home/.openclaw"
    snapshot["device_files"] = {name: (cfg / name).is_file() for name in
                                ("identity/device.json", "identity/device-auth.json",
                                 "devices/paired.json", "devices/pending.json")}
    guard_dir = state / "guard"
    counter = guard_dir / "counter.json"
    status = guard_dir / "status.json"
    guard_receipt = Path(root) / "home/.openclaw/guard-receipt.json"
    snapshot["guard"] = {"counter_present": counter.is_file(), "status_present": status.is_file(),
                         "receipt_present": guard_receipt.is_file()}
    try:
        config = json.loads((Path(root) / "home/.openclaw/openclaw.json").read_text(encoding="utf-8-sig"))
        gateway = config.get("gateway") if isinstance(config, dict) else {}
        auth = gateway.get("auth") if isinstance(gateway, dict) else {}
        snapshot["gateway_config"] = {
            "port_matches_fixture": isinstance(gateway, dict) and gateway.get("port") == PORT,
            "mode_is_local": isinstance(gateway, dict) and gateway.get("mode") == "local",
            "auth_mode_is_token": isinstance(auth, dict) and auth.get("mode") == "token",
            "token_matches_fixture": isinstance(auth, dict) and auth.get("token") == fixture.TOK,
        }
    except (OSError, ValueError, TypeError):
        snapshot["gateway_config"] = {"unreadable": True}
    extracted = list(Path(temp).glob("_MEI*/build-info.json"))
    if len(extracted) == 1:
        try:
            sys.path.insert(0, str(REPO))
            from app.windows_update_guard import guard_bundle_identity, has_guard_receipt, verify_guard_counter
            resources = extracted[0].parent
            identity = guard_bundle_identity(resources)
            snapshot["guard"]["python_counter_valid"] = verify_guard_counter(resources, state)
            snapshot["guard"]["python_receipt_matches"] = has_guard_receipt(
                state, Path(root) / "home/.openclaw",
                identity["version"], identity["commit"], identity["manifestSha"])
        except Exception as error:
            snapshot["guard"]["inspection_error"] = type(error).__name__
    if process:
        try:
            import psutil
            snapshot["children"] = [{"name": child.name(), "status": child.status()}
                                    for child in psutil.Process(process.pid).children(recursive=True)]
        except Exception as error:
            snapshot["children_error"] = type(error).__name__
    paths = [Path(root) / "process-output.log"]
    for directory in (Path(root) / "state/logs", Path(root) / "local/SuperPinkie/logs",
                      Path(root) / "home/.openclaw/logs"):
        if directory.is_dir():
            paths.extend(directory.glob("*.log"))
    for path in paths[:30]:
        item = summarize_log(path, root)
        if item:
            snapshot["logs"].append(item)
    try:
        from PIL import ImageGrab
        ImageGrab.grab(all_screens=True).save(Path(root) / "failure-desktop.png")
        snapshot["failure_desktop_captured"] = True
    except Exception as error:
        snapshot["failure_desktop_captured"] = False
        snapshot["failure_desktop_error"] = type(error).__name__
    return snapshot


def find_resources(temp, expected_commit, expected_version):
    """Find the running PyInstaller extraction without following an outside link."""
    temp = Path(temp).resolve(strict=True)
    matches = []
    for info_file in temp.glob("_MEI*/build-info.json"):
        directory = info_file.parent
        if directory.is_symlink() or not directory.resolve().is_relative_to(temp):
            continue
        try:
            info = json.loads(info_file.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            continue
        if info.get("commit") == expected_commit and info.get("version") == expected_version:
            matches.append((directory, info))
    if len(matches) != 1:
        raise RuntimeError(f"Expected one running extraction for this commit, found {len(matches)}")
    return matches[0]


def validate_package_identity(info, expected_core):
    if not isinstance(info, dict) or info.get("guard") is not True or info.get("channel") != "release":
        raise RuntimeError("One-file package is not signed for the release channel")
    if expected_core == "cle":
        if not (info.get("core") == "cle" and info.get("coreVersion") == "2027.1.1"
                and info.get("coreSha256") == fixture.CORE):
            raise RuntimeError("One-file package has an unexpected C.le. core")
    elif expected_core == "upstream":
        if "core" in info:
            raise RuntimeError("Old control package is not the expected upstream-core release")
    else:
        raise ValueError("Unknown core target")


def synthetic_readouts(run_cli, *, webview_rpc=None):
    """Compare every requested readout, not just process exit or port readiness."""
    calls = [
        ("sessions.list", {}, [fixture.KEY]),
        ("chat.history", {"sessionKey": fixture.KEY}, [fixture.TEXT]),
        ("pinkie.prefs.get", {}, ["concise", fixture.STYLE]),
        ("agents.files.get", {"agentId": "main", "name": "MEMORY.md"}, [fixture.MEMORY]),
        ("pinkie.modelSetup.list", {}, ["k5fixture", "k5-model"]),
        ("pinkie.connectors.list", {}, [fixture.CONNECTOR, "streamable-http"]),
    ]
    result = {}
    for method, params, needles in calls:
        # Use the isolated profile's configured local address and token, as
        # the existing packaged native-smoke pairing probe does.
        if webview_rpc is not None:
            output = json.dumps(webview_rpc(method, params), ensure_ascii=False)
        else:
            output = run_cli(["gateway", "call", method, "--params", json.dumps(params),
                              "--timeout", "90000", "--json"])
        result[method] = all(needle in output for needle in needles)
    result["skills list"] = fixture.SKILL in run_cli(["skills", "list", "--json"])
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--startup-timeout", type=int, default=600)
    parser.add_argument("--expected-core", choices=("cle", "upstream"), default="cle")
    args = parser.parse_args()
    limit = startup_timeout(args.startup_timeout)
    if not re.fullmatch(r"[0-9a-f]{64}", args.sha256) or not re.fullmatch(r"[0-9a-f]{40}", args.commit):
        raise RuntimeError("Candidate digest and source commit must be full lowercase hashes")
    candidate = args.candidate.resolve(strict=True)
    if digest(candidate) != args.sha256:
        raise RuntimeError("Input executable checksum mismatch")
    root = isolated_root(args.root)
    ensure_empty_port()
    profile = prepare_profile(root)
    home, temp, state, data, env = profile.home, profile.temp, profile.state, profile.data, profile.env
    report = {"status": "running", "candidate_sha256": args.sha256, "commit": args.commit,
              "version": args.version, "scope": "startup-and-readouts-only",
              "startup_timeout_seconds": limit, "expected_core": args.expected_core}
    receipt = root / "onefile-preflight.json"
    process = None
    output = None
    started = time.monotonic()
    try:
        output = (root / "process-output.log").open("wb")
        process = subprocess.Popen([str(candidate)], cwd=str(root), env=env, stdout=output, stderr=output)
        deadline = time.monotonic() + limit
        while time.monotonic() < deadline and process.poll() is None and not ready():
            time.sleep(2)
        if process.poll() is not None or not ready():
            raise RuntimeError("One-file launcher did not remain alive with a ready gateway")
        resources, info = find_resources(temp, args.commit, args.version)
        validate_package_identity(info, args.expected_core)
        node = resources / "runtime/bin/node.exe"
        entry = resources / "runtime/node_modules/openclaw/openclaw.mjs"
        if not node.is_file() or not entry.is_file():
            raise RuntimeError("Bundled gateway entry was not extracted")
        guard = REPO / "installer/guard/guard.mjs"
        verify = ("import {pathToFileURL} from 'node:url';"
                  "const [file,dir,commit,version]=process.argv.slice(1);process.argv[1]='-e';"
                  "const {bundleTrust}=await import(pathToFileURL(file).href);"
                  "const r=bundleTrust(dir,{});"
                  "if(!r.ok || r.how!=='manifest' || r.manifest.commit!==commit"
                  " || r.manifest.version!==version)process.exit(1);")
        subprocess.run([str(node), "--input-type=module", "-e", verify, str(guard), str(resources),
                        args.commit, args.version],
                       cwd=root, env=env, timeout=90, check=True, capture_output=True)
        def cli(arguments):
            completed = subprocess.run([str(node), str(entry), *arguments], cwd=root, env=env,
                                       timeout=185, capture_output=True, encoding="utf-8", errors="replace")
            if completed.returncode:
                report["cli_failure"] = summarize_cli_failure(arguments, completed)
                raise RuntimeError(f"Bundled CLI failed: {arguments[0]}")
            return completed.stdout
        report["readouts"] = synthetic_readouts(cli)
        if (not all(report["readouts"].values()) or process.poll() is not None
                or not ready() or digest(candidate) != args.sha256):
            raise RuntimeError("One-file synthetic data or final gateway check failed")
        report["data_hashes"] = {str(path.relative_to(root)): digest(path) for path in data.files}
        report["status"] = "passed-preflight-not-migration"
    except Exception as error:
        report["status"] = "failed"
        report["error"] = f"{type(error).__name__}: {error}"
        report["diagnostics"] = diagnostic_snapshot(root, temp, process, started)
        raise
    finally:
        receipt.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if process is not None and process.poll() is None:
            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True, check=False)
        if output is not None:
            output.close()
    print(json.dumps(report, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
