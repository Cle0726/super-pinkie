"""Build an opt-in phone profile. The caller owns the single atomic config write.

This module intentionally has no command-line entry point or implicit home lookup.
Old clients keep the original agent and its conversations. Never migrate memories.
"""

from pathlib import Path

PHONE_TOOLS = (
    "clekk_memory", "web_search", "web_fetch", "cron", "school_timetable",
    "daily_briefing", "phone_card", "ask_user", "pinkie_session_start",
    "pinkie_mode_ask", "pinkie_session_message", "pinkie_session_list",
)


def stage_phone_lite(config: dict, state_dir: Path, *, enabled: bool = False) -> bool:
    """Stage a private caller, never the first/default agent or a project target."""
    if not enabled:
        return False
    state_dir = Path(state_dir)
    if not state_dir.is_absolute():
        raise ValueError("手机工作区需要明确的绝对状态目录")
    agents = config.get("agents")
    if not isinstance(agents, dict):
        raise ValueError("请先安装唠嗑模式")
    entries = agents.get("entries")
    listing = agents.get("list")
    if entries is not None:
        if not isinstance(entries, dict) or listing or "main" not in entries:
            raise ValueError("无法确认唯一的主身份配置")
        existing = entries.get("phone")
        present = "phone" in entries
    else:
        if not isinstance(listing, list) or not any(isinstance(a, dict) and a.get("id") == "main" for a in listing):
            raise ValueError("请先安装唠嗑模式")
        matches = [a for a in listing if isinstance(a, dict) and a.get("id") == "phone"]
        if len(matches) > 1:
            raise ValueError("手机身份重复")
        existing = matches[0] if matches else None
        present = bool(matches)

    workspace = state_dir / "workspace-phone"
    if workspace.is_symlink() or workspace.resolve() != state_dir.resolve() / workspace.name:
        raise ValueError("手机工作区不能重定向到其他目录")
    profile = {
        "name": "手机碧琪",
        "workspace": str(workspace),
        "contextTokens": 65536,
        # The short Markdown is supplied by the phone-only prompt hook.
        "contextInjection": "never",
        "heartbeat": {"every": "0m"},
        "memorySearch": {"enabled": False},
        "skills": [],
        "tools": {"allow": list(PHONE_TOOLS)},
    }
    if entries is None:
        profile["id"] = "phone"
    if present and existing != profile:
        raise ValueError("已存在不同的 phone 身份，未覆盖")
    workspace.mkdir(mode=0o700, parents=True, exist_ok=True)
    if present:
        return False
    if entries is not None:
        entries["phone"] = profile
    else:
        listing.append(profile)
    return True
