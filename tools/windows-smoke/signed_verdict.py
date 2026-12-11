"""Offline verdict renderer for a minimized #937 signed-smoke projection.

Accepts only a closed JSON schema of fixed structural keys, bool predicates and
one Windows process exit code. Not a reader for raw smoke summaries or logs.
"""
from __future__ import annotations

import json
import sys
from typing import Final

MAX_BYTES: Final = 32 * 1024
PHASES: Final = ("fresh", "upstream_probe", "upgrade")  # smoke.py run order
LABELS: Final = {"fresh": "FRESH", "upstream_probe": "UPSTREAM", "upgrade": "UPGRADE"}
PUBLIC: Final = {"fresh": "fresh", "upstream_probe": "upstream", "upgrade": "upgrade"}
COMMON: Final = (
    "gateway_ready",
    "release_package",
    "activation",
    "feedback_prompt",
    "agents_present",
    "log_checks",
    "native_ui",
    "mode_count",
    "modes",
    "plugin_methods_present",
    "plugin_methods",
    "party_health",
    "roundtable_health",
    "page_errors_absent",
    "console_errors_absent",
)
UPSTREAM_CHECKS: Final = (
    "gateway_ready",
    "release_build",
    "case_count",
    "disconnect",
    "not_found",
    "proxy_down",
    "disconnect_action",
    "bad_config",
)
ORDER: Final = {
    "fresh": COMMON[:5] + ("mode_identities",) + COMMON[5:],
    "upgrade": COMMON,
    "upstream_probe": UPSTREAM_CHECKS,
}
INPUT_IDS: Final = frozenset((
    "SUMMARY_MISSING",
    "INPUT_TOO_LARGE",
    "INPUT_INVALID",
    "SCHEMA_UNKNOWN_KEY",
    "INPUT_DUPLICATE_KEY",
    "INPUT_INCONSISTENT",
    "EXIT_CODE_MISSING",
    "EXIT_ZERO_WITH_NONPASS",
    "NONZERO_OUTSIDE_SUMMARY",
))
STAGE_IDS: Final = frozenset(
    f"{LABELS[name]}_{suffix}"
    for name in PHASES
    for suffix in (*map(str.upper, ORDER[name]), "EVIDENCE_MISSING", "UNATTRIBUTED")
)
IDS: Final = INPUT_IDS | STAGE_IDS
STATES: Final = frozenset(("pass", "fail", "unknown"))
UNREAD = object()


class ClosedInput(ValueError):
    """Its single argument is always one fixed input-error ID."""


def closed(reason):
    assert reason in INPUT_IDS
    raise ClosedInput(reason)


def object_with(value, allowed):
    if type(value) is not dict:
        closed("INPUT_INVALID")
    if not value.keys() <= set(allowed):
        closed("SCHEMA_UNKNOWN_KEY")
    return value


def valid_exit(value):
    # Preserve signed and unsigned representations of 32-bit Windows statuses.
    if type(value) is not int or not -(2**31) <= value <= 2**32 - 1:
        return None
    return value


def stage_id(name, suffix):
    result = f"{LABELS[name]}_{suffix}"
    assert result in STAGE_IDS
    return result


def render(code, stages, first):
    assert first is None or first in IDS
    assert all(state in STATES for state in stages.values())
    return {
        "exit_code": code,
        "fresh": stages["fresh"],
        "upgrade": stages["upgrade"],
        "upstream": stages["upstream_probe"],
        "first_failure": first,
    }


def closed_receipt(code, reason):
    return render(code, {name: "unknown" for name in PHASES}, reason)


def inspect_stage(name, item):
    if item is UNREAD:
        return "unknown", stage_id(name, "EVIDENCE_MISSING")

    view = object_with(item, ("passed", "checks"))
    aggregate = view.get("passed", UNREAD)
    if aggregate is not UNREAD and type(aggregate) is not bool:
        closed("INPUT_INVALID")
    checks = object_with(view.get("checks", {}), ORDER[name])
    if any(type(value) is not bool for value in checks.values()):
        closed("INPUT_INVALID")

    if aggregate is UNREAD:
        # Exact upstream_probe.run:918–920 returns early with no passed key.
        if name == "upstream_probe" and checks == {"gateway_ready": False}:
            return "fail", stage_id(name, "GATEWAY_READY")
        return "unknown", stage_id(name, "EVIDENCE_MISSING")

    if aggregate is True:
        if any(not value for value in checks.values()):
            closed("INPUT_INCONSISTENT")
        if any(key not in checks for key in ORDER[name]):
            return "unknown", stage_id(name, "EVIDENCE_MISSING")
        return "pass", None

    for key in ORDER[name]:
        result = checks.get(key, UNREAD)
        if result is UNREAD:
            # A later false cannot be named as first when an earlier predicate
            # wasn't carried in the minimized projection.
            return "fail", stage_id(name, "UNATTRIBUTED")
        if result is False:
            return "fail", stage_id(name, key.upper())
    closed("INPUT_INCONSISTENT")


def classify(document):
    """Classify a synthetic/minimized mapping, not the full summary.json."""
    code = valid_exit(document.get("exit_code")) if type(document) is dict else None
    try:
        root = object_with(document, ("exit_code", "summary"))
        supplied_code = root.get("exit_code")
        if supplied_code is not None and code is None:
            closed("INPUT_INVALID")
        if root.get("summary") is None:
            closed("SUMMARY_MISSING")
        summary = object_with(root["summary"], PHASES)
        assessed = {name: inspect_stage(name, summary.get(name, UNREAD)) for name in PHASES}
        stages = {name: pair[0] for name, pair in assessed.items()}
        first = next((pair[1] for pair in assessed.values() if pair[1] is not None), None)
        if code is None:
            return render(None, stages, "EXIT_CODE_MISSING")
        if code == 0 and first is not None:
            return render(code, stages, "EXIT_ZERO_WITH_NONPASS")
        if code != 0 and first is None:
            return render(code, stages, "NONZERO_OUTSIDE_SUMMARY")
        return render(code, stages, first)
    except ClosedInput as exc:
        return closed_receipt(code, exc.args[0])


def duplicate_guard(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            closed("INPUT_DUPLICATE_KEY")
        result[key] = value
    return result


def constant_guard(_):
    closed("INPUT_INVALID")


def from_bytes(data):
    if len(data) > MAX_BYTES:
        return closed_receipt(None, "INPUT_TOO_LARGE")
    try:
        document = json.loads(data.decode("utf-8"), object_pairs_hook=duplicate_guard,
                              parse_constant=constant_guard)
    except ClosedInput as exc:
        return closed_receipt(None, exc.args[0])
    except (UnicodeError, ValueError, RecursionError):
        return closed_receipt(None, "INPUT_INVALID")
    return classify(document)


def main():
    try:
        data = sys.stdin.buffer.read(MAX_BYTES + 1)
    except OSError:
        result = closed_receipt(None, "INPUT_INVALID")
    else:
        result = from_bytes(data)
    print(json.dumps(result, ensure_ascii=True, separators=(",", ":")))
    # Diagnostic status only. Original Python exit_code is preserved in the
    # receipt and must remain the gate in any later runner integration.
    return 0 if result["exit_code"] == 0 and result["first_failure"] is None else 1


if __name__ == "__main__":
    sys.exit(main())
