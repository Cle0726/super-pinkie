"""Build only bounded boolean observations from exact signed smoke in-memory state."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

from signed_verdict import classify

FILENAME = "signed-smoke-verdict.json"
MAX_BYTES = 1024
RELEASE_METHODS = {"usage", "workbench", "model_setup", "learning_desk", "metre_board"}
RELEASE_CASES = {
    "disconnect": "disconnect",
    "not-found": "not_found",
    "proxy-down": "proxy_down",
    "disconnect-action": "disconnect_action",
    "bad-config": "bad_config",
}


def obj(value):
    return value if type(value) is dict else {}


def copy_bool(target, key, source, member):
    value = source.get(member)
    if type(value) is bool:
        target[key] = value


def empty_list(target, key, value):
    if type(value) is list:
        target[key] = not value


def all_ok(target, key, items):
    if items and all(type(item) is dict and type(item.get("ok")) is bool
                     for item in items.values()):
        target[key] = all(item["ok"] for item in items.values())


def scenario_view(raw, label, identities_ok, expected_modes):
    checks = {}
    view = {"checks": checks}
    copy_bool(view, "passed", raw, "passed")
    copy_bool(checks, "gateway_ready", raw, "gateway_ready")
    copy_bool(checks, "release_package", obj(raw.get("release")), "passed")
    copy_bool(checks, "activation", obj(raw.get("activation")), "ok")
    ui = obj(raw.get("ui"))
    copy_bool(checks, "feedback_prompt", obj(ui.get("feedback_prompt")), "ok")
    agents = obj(raw.get("agents"))
    empty_list(checks, "agents_present", agents.get("missing"))
    if label == "fresh" and type(agents.get("identities")) is dict:
        checked = identities_ok(label, agents)
        if type(checked) is bool:
            checks["mode_identities"] = checked
    empty_list(checks, "log_checks", obj(raw.get("files")).get("log_problems"))
    copy_bool(checks, "native_ui", obj(raw.get("native_ui")), "passed")
    modes = ui.get("modes")
    if type(modes) is dict:
        checks["mode_count"] = len(modes) == expected_modes
        all_ok(checks, "modes", modes)
    plugins = ui.get("plugin_methods")
    if type(plugins) is dict:
        checks["plugin_methods_present"] = set(plugins) == RELEASE_METHODS
        all_ok(checks, "plugin_methods", plugins)
    health = obj(raw.get("service_health"))
    copy_bool(checks, "party_health", health, "party")
    copy_bool(checks, "roundtable_health", health, "roundtable")
    empty_list(checks, "page_errors_absent", ui.get("page_errors"))
    console = ui.get("console_errors")
    if type(console) is list and all(type(item) is dict and type(item.get("type")) is str
                                     for item in console):
        checks["console_errors_absent"] = not any(item["type"] == "error" for item in console)
    return view


def upstream_view(raw):
    checks = {}
    view = {"checks": checks}
    copy_bool(view, "passed", raw, "passed")
    copy_bool(checks, "gateway_ready", raw, "gateway_ready")
    copy_bool(checks, "release_build", raw, "release")
    cases = raw.get("cases")
    if (checks == {"gateway_ready": False} and "passed" not in view
            and type(cases) is dict and not cases):
        # Exact upstream_probe.run early return. Do not make a false case_count.
        return view
    if "passed" not in view and type(cases) is not dict:
        checks.pop("gateway_ready", None)
    if type(cases) is dict:
        checks["case_count"] = set(cases) == set(RELEASE_CASES)
        for private_key, public_key in RELEASE_CASES.items():
            empty_list(checks, public_key, obj(cases.get(private_key)).get("problems"))
    return view


def project(summaries, exit_code, identities_ok, expected_modes):
    """Read existing in-memory predicates; never copy strings, lists or raw summaries."""
    views = {}
    root = obj(summaries)
    for name in ("fresh", "upstream_probe", "upgrade"):
        raw = root.get(name)
        if type(raw) is dict:
            views[name] = (upstream_view(raw) if name == "upstream_probe"
                           else scenario_view(raw, name, identities_ok, expected_modes))
    return {"exit_code": exit_code, "summary": views or None}


def encode_receipt(summaries, exit_code, identities_ok, expected_modes):
    view = project(summaries, exit_code, identities_ok, expected_modes)
    result = classify(view)
    data = (json.dumps(result, separators=(",", ":"), ensure_ascii=True) + "\n").encode("ascii")
    if len(data) > MAX_BYTES:
        raise ValueError("receipt oversize")
    return data


def write_receipt(out, summaries, exit_code, identities_ok, expected_modes):
    """Atomic fixed-name receipt in the existing isolated output dir; no stdout."""
    data = encode_receipt(summaries, exit_code, identities_ok, expected_modes)
    try:
        with tempfile.NamedTemporaryFile(mode="wb", prefix=".signed-smoke-verdict-",
                                         suffix=".tmp", dir=out, delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(data)
        os.replace(temporary, Path(out) / FILENAME)
    finally:
        if "temporary" in locals():
            temporary.unlink(missing_ok=True)
