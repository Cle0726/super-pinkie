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


def ready():
    try:
        with HTTP.open(f"http://127.0.0.1:{PORT}/readyz", timeout=2) as response:
            value = json.load(response)
            return response.status == 200 and isinstance(value, dict) and value.get("ready") is True
    except (OSError, ValueError):
        return False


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


def synthetic_readouts(run_cli):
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
        output = run_cli(["gateway", "call", method, "--url", f"ws://127.0.0.1:{PORT}",
                          "--token", fixture.TOK, "--params", json.dumps(params),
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
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{64}", args.sha256) or not re.fullmatch(r"[0-9a-f]{40}", args.commit):
        raise RuntimeError("Candidate digest and source commit must be full lowercase hashes")
    candidate = args.candidate.resolve(strict=True)
    if digest(candidate) != args.sha256:
        raise RuntimeError("Input executable checksum mismatch")
    root = isolated_root(args.root)
    ensure_empty_port()
    home, local, roaming, temp, state = [root / name for name in ("home", "local", "roaming", "temp", "state")]
    for directory in (home, local, roaming, temp, state):
        directory.mkdir()
    cfg = home / ".openclaw"
    data = SimpleNamespace(cfg=cfg, config=cfg / "openclaw.json", state=state)
    fixture.PORT = PORT
    fixture.Probe.seed(data)
    env = {key: os.environ[key] for key in ("SYSTEMROOT", "WINDIR", "COMSPEC", "PATH", "PATHEXT", "ProgramFiles")
           if key in os.environ}
    env.update(USERPROFILE=str(home), HOME=str(home), LOCALAPPDATA=str(local), APPDATA=str(roaming),
               TEMP=str(temp), TMP=str(temp), PINKIE_STATE_ROOT=str(state), OPENCLAW_STATE_DIR=str(cfg),
               OPENCLAW_CONFIG_PATH=str(data.config), OPENCLAW_GATEWAY_PORT=str(PORT),
               PINKIE_GATEWAY_URL=f"http://127.0.0.1:{PORT}/", PYTHONUTF8="1", NO_PROXY="*",
               OPENCLAW_NO_AUTO_UPDATE="1", OPENCLAW_SKIP_CHANNELS="1",
               OPENCLAW_DISABLE_BONJOUR="1", PINKIE_MANAGED_GATEWAY="1")
    report = {"status": "running", "candidate_sha256": args.sha256, "commit": args.commit,
              "version": args.version, "scope": "startup-and-readouts-only"}
    receipt = root / "onefile-preflight.json"
    process = None
    try:
        process = subprocess.Popen([str(candidate)], cwd=str(root), env=env)
        deadline = time.monotonic() + 600
        while time.monotonic() < deadline and process.poll() is None and not ready():
            time.sleep(2)
        if process.poll() is not None or not ready():
            raise RuntimeError("One-file launcher did not remain alive with a ready gateway")
        resources, info = find_resources(temp, args.commit, args.version)
        if not (info.get("guard") is True and info.get("channel") == "release"
                and info.get("core") == "cle" and info.get("coreVersion") == "2027.1.1"
                and info.get("coreSha256") == fixture.CORE):
            raise RuntimeError("One-file package identity does not match the signed release candidate")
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
        raise
    finally:
        receipt.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if process is not None and process.poll() is None:
            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True, check=False)
    print(json.dumps(report, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
