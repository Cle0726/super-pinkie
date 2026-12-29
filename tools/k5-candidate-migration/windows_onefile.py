"""Shared profile, identity and readout checks for isolated Windows package tests."""
import hashlib
import json
import os
from pathlib import Path
import socket
from types import SimpleNamespace
from urllib.request import ProxyHandler, build_opener

import windows_migration as fixture


PORT = 18789  # Only on a disposable Actions runner, never on a real desktop.
HTTP = build_opener(ProxyHandler({}))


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
    fixture.Probe.seed(data, port=PORT)
    # Seed the reusable empty composer draft used by laolao-startup-home.js so
    # old/new/restored reuse it deterministically instead of racing to create one.
    index_path = cfg / "agents/main/sessions/sessions.json"
    sessions = fixture.json_read(index_path)
    sessions["agent:main:dashboard:8c7a4941-7daf-4ef5-9a1d-ed7981002f15"] = {
        "sessionId": "fb8e5855-6111-4632-8096-d33c3a18ec38",
        "updatedAt": sessions[fixture.KEY]["updatedAt"] - 1,
        "label": "新会话",
    }
    fixture.put_json(index_path, sessions)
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


def validate_package_identity(info, expected_core, *, core_version=None, core_sha256=None):
    if not isinstance(info, dict) or info.get("guard") is not True or info.get("channel") != "release":
        raise RuntimeError("One-file package is not signed for the release channel")
    if expected_core == "cle":
        want_version = fixture.OLD_CORE_VERSION if core_version is None else core_version
        want_sha = fixture.CORE if core_sha256 is None else core_sha256
        if not (info.get("core") == "cle" and info.get("coreVersion") == want_version
                and info.get("coreSha256") == want_sha):
            raise RuntimeError("One-file package has an unexpected C.le. core")
    elif expected_core == "upstream":
        if "core" in info:
            raise RuntimeError("Old control package is not the expected upstream-core release")
    else:
        raise ValueError("Unknown core target")


def synthetic_readouts(run_cli, *, webview_rpc):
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
        # Use the packaged WebView's normal connection for every RPC.
        # The separate skills command does not connect to the gateway.
        output = json.dumps(webview_rpc(method, params), ensure_ascii=False)
        result[method] = all(needle in output for needle in needles)
    result["skills list"] = fixture.SKILL in run_cli(["skills", "list", "--json"])
    return result
