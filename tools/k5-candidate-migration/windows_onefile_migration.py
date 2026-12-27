"""Exercise the real one-file replacer in a disposable Windows profile.

The helper is given a prepared, hash-checked EXE directly.  This verifies the
real replacement and forced rollback, not the signed update-feed UI or an
automatic downgrade offer.  Never execute this against an installed App.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import time

import windows_migration as fixture
import windows_onefile as native


OLD_COMMIT = "b0b2c7b2a6a3c395a25d1618dafa2327392ba156"
OLD_VERSION = "2.5.56"
OLD_SHA = "ecddbe60a215e2d0a15cd453b36fd975da24e4903512dea3084ef89ae179cef3"
REPO = Path(__file__).resolve().parents[2]

CALLER = r"""
import importlib.util, json, os, sys, time
from pathlib import Path
source, resources, exe, payload, digest, version, result, release = sys.argv[1:]
sys.path.insert(0, str(Path(source).resolve().parent))
spec = importlib.util.spec_from_file_location("fixture_windows_desktop", source)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
updater = module.WindowsUpdater(Path(resources), executable=Path(exe))
if updater.portable:
    raise RuntimeError("Fixture did not select the actual one-file replacer")
updater.prepared = {"payload": Path(payload), "sha256": digest, "version": version}
outcome = updater.launch_replacer()
Path(result).write_text(json.dumps(outcome, ensure_ascii=False), encoding="utf-8")
deadline = time.monotonic() + 180
while not Path(release).exists() and time.monotonic() < deadline:
    time.sleep(.2)
if not Path(release).exists():
    raise RuntimeError("Controller did not release the replacer")
"""


def controlled_roots(root, target):
    """Reject anything except a dedicated test App below the runner temp."""
    runner = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    root, target = Path(root).resolve(), Path(target).resolve()
    if os.name != "nt" or os.environ.get("GITHUB_ACTIONS") != "true":
        raise RuntimeError("One-file migration requires a disposable Windows Actions runner")
    if root == runner or not root.is_relative_to(runner) or not target.is_relative_to(root):
        raise RuntimeError("Migration target must be inside the dedicated runner fixture")
    return root, target


def find_target_processes(target):
    import psutil
    target = Path(target).resolve()
    found = []
    for process in psutil.process_iter(["pid", "exe"]):
        try:
            exe = process.info.get("exe")
            if exe and Path(exe).resolve() == target:
                found.append(process.pid)
        except (OSError, psutil.Error):
            continue
    return found


def stop_target(target):
    """Kill only process trees whose executable is the isolated target."""
    for pid in find_target_processes(target):
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, check=False)
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        if not find_target_processes(target) and not native.ready():
            return
        time.sleep(1)
    raise RuntimeError("Fixture App or its gateway did not stop")


def wait_ready(target, expected_sha, timeout=600):
    deadline = time.monotonic() + timeout
    # Hash once while the one-file runtime is extracting, not twice in
    # succession during the first few seconds that the gateway answers.
    # read_phase independently rechecks the bytes both before and after use.
    matched = False
    while time.monotonic() < deadline:
        try:
            if target.is_file() and find_target_processes(target):
                if not matched:
                    matched = native.digest(target) == expected_sha
                if matched and native.ready():
                    return
        except OSError:
            pass
        time.sleep(2)
    raise RuntimeError("Expected one-file package did not start with a ready gateway")


def configure_webview(env):
    """Expose only this disposable packaged WebView2 to the local test runner."""
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={port}"
    # pywebview supplies AdditionalBrowserArguments itself. The packaged
    # launcher reads this endpoint to set its own REMOTE_DEBUGGING_PORT.
    env["PINKIE_SMOKE_WEBVIEW_CDP"] = f"http://127.0.0.1:{port}"
    return env["PINKIE_SMOKE_WEBVIEW_CDP"]


# A mounted sidebar alone is not proof that a freshly replaced WebView
# has completed its gateway handshake. Match the desktop's connection badge
# and wait for any initial home-composer navigation to settle before reading.
NATIVE_UI_READY = """() => {
    const shell = document.querySelector('openclaw-app-shell');
    const snapshot = shell?.context?.gateway?.snapshot;
    const connected = shell?.gatewayConnected === true || shell?.state?.gatewayConnected === true
        || snapshot?.connected === true || snapshot?.phase === 'connected'
        || !!document.querySelector('.sidebar-connection-status--online');
    const home = window.__laolaoStartupHome?.status?.();
    const draftState = home?.draft?.state;
    return connected && typeof window.__laolaoSidebar?.gwRequest === 'function'
        && !!document.querySelector('.laolao-mode-switcher') && !document.getElementById('laolao-splash')
        && (!home?.active || draftState === 'ready' || draftState === 'failed');
}"""


NATIVE_UI_DIAGNOSTIC = """() => {
    const shell = document.querySelector('openclaw-app-shell');
    const snapshot = shell?.context?.gateway?.snapshot;
    const home = window.__laolaoStartupHome?.status?.();
    const draft = home?.draft?.state;
    return {
        connected: shell?.gatewayConnected === true || shell?.state?.gatewayConnected === true
            || snapshot?.connected === true || snapshot?.phase === 'connected'
            || !!document.querySelector('.sidebar-connection-status--online'),
        sidebar: typeof window.__laolaoSidebar?.gwRequest === 'function',
        mode_switcher: !!document.querySelector('.laolao-mode-switcher'),
        splash: !!document.getElementById('laolao-splash'),
        home_active: home?.active === true,
        draft: ['pending','ready','failed'].includes(draft) ? draft : 'none',
    };
}"""


def rpc_error_category(error):
    """Never put raw protocol replies or WebView URLs in an uploaded receipt."""
    message = str(error).lower()
    for label in ("gateway socket unavailable", "gateway timeout", "execution context was destroyed",
                  "has been closed", "history is rebuilding", "projection is rebuilding"):
        if label in message:
            return label
    return "other"


def native_readouts(endpoint, cli, state):
    """Use the packaged desktop's own authenticated gateway connection; no external browser."""
    from playwright.sync_api import sync_playwright
    if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{2,5}", endpoint):
        raise ValueError("Invalid isolated WebView2 endpoint")
    state["step"] = "connect-webview"
    with sync_playwright() as playwright:
        browser = None
        page = None
        deadline = time.monotonic() + 240
        while time.monotonic() < deadline:
            try:
                if not browser or not browser.is_connected():
                    browser = playwright.chromium.connect_over_cdp(endpoint, timeout=5000)
                state["cdp_connected"] = True
                # Live evaluation also dispatches pending WebView navigation events.
                page = next((p for ctx in browser.contexts for p in ctx.pages
                             if p.evaluate("origin => location.origin === origin",
                                           f"http://127.0.0.1:{native.PORT}")), None)
                if page is not None:
                    break
            except Exception as error:
                state["last_cdp_error"] = type(error).__name__
                browser = None
            time.sleep(.5)
        if page is None:
            raise RuntimeError("No native desktop page in the isolated WebView2")
        state["step"] = "wait-ui"
        # The homepage can navigate after mounting its sidebar, even after the
        # first connection event. Observe stability before the first read;
        # never retry or forgive an RPC which actually fails.
        deadline, stable = time.monotonic() + 120, None
        while time.monotonic() < deadline:
            try:
                current = page.evaluate(NATIVE_UI_DIAGNOSTIC)
                history = state.setdefault("ui_wait", [])
                if not history or history[-1] != current:
                    if len(history) < 12:
                        history.append(current)
                if page.evaluate(NATIVE_UI_READY):
                    stable = stable or time.monotonic()
                    if time.monotonic() - stable >= 5:
                        break
                else:
                    stable = None
            except Exception as error:
                state["last_wait_error"] = rpc_error_category(error)
                stable = None
            time.sleep(.25)
        else:
            raise RuntimeError("Native desktop did not settle before data reads")
        def rpc(method, params):
            state["step"] = method
            try:
                return page.evaluate("""([method, params]) =>
                    window.__laolaoSidebar.gwRequest(method, params, 90000)""", [method, params])
            except Exception as error:
                state["rpc_error"] = rpc_error_category(error)
                raise RuntimeError(f"Native desktop RPC failed: {method} ({type(error).__name__})") from None
        state["native_ui_ready"] = True
        result = native.synthetic_readouts(cli, webview_rpc=rpc)
        state["readouts"] = result
        state["step"] = "reads-complete"
        return result


def index_snapshot(profile, report, stage):
    """Describe changes without recording session identifiers or values."""
    index = profile.cfg / "agents/main/sessions/sessions.json"
    data = fixture.json_read(index)
    if stage == "seed":
        profile.seed_index = data
    if stage == "old-read":
        profile.old_index = data
    baseline = profile.seed_index[fixture.KEY]
    record = data.get(fixture.KEY, {})
    fields = ("sessionId", "updatedAt", "sessionFile", "model", "channel", "label", "lastChannel",
              "origin", "deliveryContext", "systemSent", "skillsSnapshot", "abortedLastRun")
    changed = [k if k in fields else "other" for k in sorted(set(baseline) | set(record))
               if k not in baseline or k not in record or baseline[k] != record[k]]
    report.setdefault("index", {})[stage] = {
        "sha256": native.digest(index), "entries": len(data),
        "dashboard_blanks": sum(key.startswith("agent:main:dashboard:") and
                                  bool(re.fullmatch(r"新会话(?: [0-9]+)?", str(item.get("label"))))
                                  for key, item in data.items()),
        "old_history_same": (profile.old_index.get(fixture.KEY) == record
                             if hasattr(profile, "old_index") else None),
        "default": "agent:main:main" in data, "fixture_unchanged": record == baseline,
        "fixture_fields_changed": changed, "same_contents": data == profile.seed_index,
    }


def resource_snapshot(target):
    """Only aggregate this isolated EXE's process tree; never record command lines."""
    try:
        import psutil
        processes = {}
        for pid in find_target_processes(target):
            root = psutil.Process(pid)
            for process in [root, *root.children(recursive=True)]:
                processes[process.pid] = process
        totals = {"count": 0, "cpu_seconds": 0.0, "rss_bytes": 0, "threads": 0}
        for process in processes.values():
            try:
                cpu = process.cpu_times()
                totals["count"] += 1
                totals["cpu_seconds"] += cpu.user + cpu.system
                totals["rss_bytes"] += process.memory_info().rss
                totals["threads"] += process.num_threads()
            except (psutil.Error, OSError):
                continue
        totals["cpu_seconds"] = round(totals["cpu_seconds"], 3)
        return totals
    except Exception as error:
        return {"unavailable": type(error).__name__}


def read_phase(profile, target, temp, label, commit, version, expected_sha, core, report):
    print(f"Checking {label} EXE, native UI and data", flush=True)
    state = report.setdefault("native", {}).setdefault(label, {})
    # Sample readiness directly at the phase boundary, not at an arbitrary
    # time set by hashing a large executable on this runner's filesystem.
    started = time.monotonic()
    state["initial_health"] = native.health_sample()
    state["initial_health_seconds"] = round(time.monotonic() - started, 3)
    state["input_matches"] = native.digest(target) == expected_sha
    state["process_alive"] = bool(find_target_processes(target))
    if not state["input_matches"] or not state["initial_health"]["ready"] or not state["process_alive"]:
        # These are observations only. A later recovery cannot turn a
        # failed check into a pass, and no raw reply or token is kept.
        state["resources_before"] = resource_snapshot(target)
        state["after_failure"] = [native.health_sample() for _ in range(3)]
        state["resources_after"] = resource_snapshot(target)
        raise RuntimeError(f"{label}: installed EXE or gateway is not healthy")
    index_snapshot(profile, report, label + "-ready")
    resources, info = native.find_resources(temp, commit, version)
    if label == "new":
        native.validate_package_identity(
            info, core, core_version=fixture.NEW_CORE_VERSION, core_sha256=fixture.NEW_CORE
        )
    else:
        native.validate_package_identity(info, core)
    node = resources / "runtime/bin/node.exe"
    entry = resources / "runtime/node_modules/openclaw/openclaw.mjs"
    if not node.is_file() or not entry.is_file():
        raise RuntimeError(f"{label}: bundled runtime missing")
    verify = ("import {pathToFileURL} from 'node:url';"
              "const [file,dir,commit,version]=process.argv.slice(1);process.argv[1]='-e';"
              "const {bundleTrust}=await import(pathToFileURL(file).href);"
              "const r=bundleTrust(dir,{});"
              "if(!r.ok || r.how!=='manifest' || r.manifest.commit!==commit"
              " || r.manifest.version!==version)process.exit(1);")
    subprocess.run([str(node), "--input-type=module", "-e", verify, str(REPO / "installer/guard/guard.mjs"),
                    str(resources), commit, version], env=profile.env, cwd=profile.home,
                   check=True, timeout=90, capture_output=True)
    env = dict(profile.env, PINKIE_NODE_BIN=str(node), PINKIE_OPENCLAW_ENTRY=str(entry),
               OPENCLAW_ROOT=str(entry.parent), PINKIE_MANAGED_SKILLS_DIR=str(resources / "bundled-skills"))
    def cli(arguments):
        result = subprocess.run([str(node), str(entry), *arguments], cwd=profile.home, env=env,
                                timeout=185, capture_output=True, encoding="utf-8", errors="replace")
        if result.returncode:
            report["cli_failure"] = native.summarize_cli_failure(arguments, result)
            raise RuntimeError(f"{label}: bundled gateway read failed")
        return result.stdout
    readouts = native_readouts(profile.endpoint, cli, state)
    state["final_health"] = native.health_sample()
    if (not all(readouts.values()) or not state["final_health"]["ready"]
            or native.digest(target) != expected_sha or not find_target_processes(target)):
        raise RuntimeError(f"{label}: a synthetic data read or final health check failed")
    index_snapshot(profile, report, label + "-read")
    hashes = {str(path.relative_to(profile.home.parent)): native.digest(path) for path in profile.data.files}
    report[label] = {"commit": commit, "version": version, "core": info.get("core"),
                     "hashes": hashes, "readouts": readouts}
    return resources


def replace(profile, root, target, source, resources, payload, expected_sha, version, temp, label, report):
    """Use the outgoing version's actual WindowsUpdater and health handshake."""
    print(f"Starting real one-file updater: {label}", flush=True)
    profile.endpoint = configure_webview(profile.env)
    env = dict(profile.env, TEMP=str(temp), TMP=str(temp))
    system = Path(os.environ.get("SystemRoot", r"C:\Windows"))
    env["PSModulePath"] = str(system / "System32/WindowsPowerShell/v1.0/Modules")
    caller = root / (label + "-caller.py")
    result = root / (label + "-result.json")
    release = root / (label + "-release")
    caller.write_text(CALLER, encoding="utf-8")
    updater_log = profile.state / "logs/updater.log"
    before = (updater_log.read_text(encoding="utf-8", errors="replace").count("update completed")
              if updater_log.is_file() else 0)
    # The genuine helper consumes its payload by moving it. Keep both
    # downloaded originals intact even when testing a failed replacement.
    staged = root / (label + "-payload.exe")
    shutil.copyfile(payload, staged)
    if native.digest(staged) != expected_sha:
        raise RuntimeError(f"{label}: staged payload hash mismatch")
    proc = subprocess.Popen([sys.executable, str(caller), str(source), str(resources), str(target),
                             str(staged), expected_sha, version, str(result), str(release)],
                            cwd=root, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 180
        while not result.is_file() and proc.poll() is None and time.monotonic() < deadline:
            time.sleep(.2)
        if not result.is_file() or json.loads(result.read_text(encoding="utf-8")).get("started") is not True:
            raise RuntimeError(f"{label}: real one-file replacer did not start")
        stop_target(target)
        index_snapshot(profile, report, label + "-stopped")
        release.write_text("continue", encoding="utf-8")
        if proc.wait(timeout=45) != 0:
            raise RuntimeError(f"{label}: replacer controller failed")
        print(f"{label}: outgoing updater started, awaiting replacement health", flush=True)
        wait_ready(target, expected_sha, timeout=900)
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            text = updater_log.read_text(encoding="utf-8", errors="replace") if updater_log.is_file() else ""
            if text.count("update completed") > before and not list((profile.state / "updates").glob("apply-*.ps1")):
                return
            time.sleep(2)
        raise RuntimeError(f"{label}: replacement health handshake did not complete")
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--old", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--candidate-sha", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--old-source", type=Path, required=True)
    parser.add_argument("--root", type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{64}", args.candidate_sha) or not re.fullmatch(r"[0-9a-f]{40}", args.commit):
        raise ValueError("An immutable signed candidate SHA and source commit are required")
    old, candidate = args.old.resolve(strict=True), args.candidate.resolve(strict=True)
    if native.digest(old) != OLD_SHA or native.digest(candidate) != args.candidate_sha:
        raise ValueError("One-file input digest mismatch")
    root = native.isolated_root(args.root)
    target = root / "install/超級碧琪.exe"
    controlled_roots(root, target)
    target.parent.mkdir()
    native.ensure_empty_port()
    shutil.copyfile(old, target)
    profile = native.prepare_profile(root / "profile")
    profile.endpoint = configure_webview(profile.env)
    temps = [root / ("extract-" + label) for label in ("old", "new", "restored")]
    for temp in temps:
        temp.mkdir()
    old_env = dict(profile.env, TEMP=str(temps[0]), TMP=str(temps[0]))
    report = {"status": "running", "candidate_sha256": args.candidate_sha,
              "scope": "prepared one-file updater upgrade and forced rollback"}
    receipt = root / "onefile-migration.json"
    try:
        index_snapshot(profile, report, "seed")
        subprocess.Popen([str(target)], cwd=target.parent, env=old_env,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        print("Waiting for the published executable", flush=True)
        wait_ready(target, OLD_SHA)
        original_config = json.loads(profile.data.config.read_text(encoding="utf-8-sig"))
        resources = read_phase(profile, target, temps[0], "old", OLD_COMMIT, OLD_VERSION, OLD_SHA, "cle", report)
        replace(profile, root, target, args.old_source.resolve(strict=True), resources,
                candidate, args.candidate_sha, args.version, temps[1], "upgrade", report)
        resources = read_phase(profile, target, temps[1], "new", args.commit, args.version, args.candidate_sha, "cle", report)
        new_config = json.loads(profile.data.config.read_text(encoding="utf-8-sig"))
        report["old->new"] = {"data_hashes_equal": report["old"]["hashes"] == report["new"]["hashes"],
                              "config_diff": fixture.structural_diff(original_config, new_config)}
        replace(profile, root, target, REPO / "app/windows_desktop.py", resources,
                old, OLD_SHA, OLD_VERSION, temps[2], "rollback", report)
        read_phase(profile, target, temps[2], "restored", OLD_COMMIT, OLD_VERSION, OLD_SHA, "cle", report)
        restored_config = json.loads(profile.data.config.read_text(encoding="utf-8-sig"))
        for phase, config in (("new", new_config), ("restored", restored_config)):
            report["old->" + phase] = {
                "data_hashes_equal": report["old"]["hashes"] == report[phase]["hashes"],
                "config_diff": fixture.structural_diff(original_config, config),
            }
            if not report["old->" + phase]["data_hashes_equal"]:
                raise RuntimeError(f"{phase}: synthetic user files changed")
        report["status"] = "passed_onefile_migration"
    except Exception as error:
        report["status"] = "failed"
        report["error"] = f"{type(error).__name__}: {error}"
        log = profile.state / "logs/updater.log"
        if log.exists():
            text = log.read_text(encoding="utf-8", errors="replace").lower()
            report["updater_log_counts"] = {name: text.count(name) for name in
                ("new version started", "update completed", "update failed", "rollback failed",
                 "new version did not start", "checksum mismatch", "old process did not exit")}
        report["temps"] = [len(list(folder.glob("_MEI*/build-info.json"))) for folder in temps]
        raise
    finally:
        try:
            stop_target(target)
        except Exception as error:
            report["cleanup_error"] = type(error).__name__
            if report["status"] == "passed_onefile_migration":
                report["status"] = "failed"
                receipt.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                raise RuntimeError("Isolated one-file process cleanup failed") from error
        receipt.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("one-file upgrade and forced rollback data checks passed", flush=True)


if __name__ == "__main__":
    main()
