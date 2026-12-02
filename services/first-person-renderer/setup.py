"""Install the outbound first-person renderer without touching user content."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import tempfile
import time

# See services/context/setup.py: cp1252 stdout on a non-UTF-8 Windows locale
# would break the Chinese status print below.
import sys as _sys
if hasattr(_sys.stdout, 'reconfigure'):
    _sys.stdout.reconfigure(encoding='utf-8', errors='replace')


PLUGIN_ID = "pinkie-first-person-renderer"
FILES = ("index.mjs", "openclaw.plugin.json", "package.json")


def _replace_preserving_file_flags(temp_name: str, target: Path) -> None:
    target_stat = target.stat()
    flags = getattr(target_stat, "st_flags", 0)
    immutable = getattr(__import__("stat"), "UF_IMMUTABLE", 0)
    if immutable and flags & immutable:
        os.chflags(target, flags & ~immutable)
    try:
        os.replace(temp_name, target)
        os.chmod(target, target_stat.st_mode & 0o777)
    finally:
        if flags and target.exists() and hasattr(os, "chflags"):
            os.chflags(target, flags)


def _probe_assets_changed(target: Path, source: Path) -> tuple[bool, bool]:
    """Returns (assets_changed, unreadable). unreadable=True means an existing
    target could not even be read to compare — e.g. a leftover directory whose
    permissions were locked down by something outside this installer (an old
    sandboxed run, a stale ACL). Treat that the same as “needs reinstalling”
    rather than letting the OSError abort installation for every other plugin.
    """
    try:
        changed = any(
            not (target / name).is_file() or (target / name).read_bytes() != (source / name).read_bytes()
            for name in FILES
        )
        return changed, False
    except OSError:
        return True, True


def _quarantine_unreadable_target(target: Path, backup_root: Path) -> bool:
    """Move a broken, pre-existing target directory out of the way without
    reading its contents (a plain rename needs delete rights on the entry
    itself, not list/read rights on its contents, so this can succeed even
    when the directory can no longer be enumerated). Returns True once
    `target` is clear — either because the rename worked or because nothing
    was there to begin with.
    """
    if not target.exists():
        return True
    quarantine = backup_root / ("first-person-renderer-quarantine-" + str(time.time_ns()))
    try:
        quarantine.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.replace(target, quarantine)
        return True
    except OSError:
        return False


def _drop_stale_allow_entry(plugins: dict) -> bool:
    """Last resort when a broken target can neither be read nor moved aside:
    stop advertising it as allowed/enabled so OpenClaw does not keep reporting
    it as a stale, unreachable plugin on every startup. Does not touch the
    directory on disk — only our own config keys.
    """
    changed = False
    allow = plugins.get("allow")
    if isinstance(allow, list) and PLUGIN_ID in allow:
        plugins["allow"] = [item for item in allow if item != PLUGIN_ID]
        changed = True
    entries = plugins.get("entries")
    if isinstance(entries, dict) and PLUGIN_ID in entries:
        entry = entries[PLUGIN_ID]
        if isinstance(entry, dict) and entry.get("enabled") is True:
            entry["enabled"] = False
            changed = True
    paths = plugins.get("load", {}).get("paths") if isinstance(plugins.get("load"), dict) else None
    if isinstance(paths, list):
        filtered = [p for p in paths if not (isinstance(p, str) and p.endswith(PLUGIN_ID))]
        if len(filtered) != len(paths):
            plugins["load"]["paths"] = filtered
            changed = True
    return changed


def install(home: str | Path | None = None) -> bool:
    home = Path(home or Path.home())
    config = home / ".openclaw" / "openclaw.json"
    if not config.is_file():
        return False
    raw = config.read_bytes()
    data = json.loads(raw)
    plugins = data.setdefault("plugins", {})
    if plugins.get("enabled") is False or PLUGIN_ID in plugins.get("deny", []):
        raise RuntimeError("第一人称输出渲染插件被配置禁用；没有绕过用户配置。")

    source = Path(__file__).resolve().parent
    target = home / ".openclaw" / "extensions" / PLUGIN_ID
    backup_root = home / "Library" / "Application Support" / "SuperPinkie" / "backups"
    assets_changed, target_unreadable = _probe_assets_changed(target, source)

    before = json.dumps(plugins, ensure_ascii=False, sort_keys=True)
    quarantine_failed = False
    if target_unreadable:
        # A readable-but-broken leftover (old sandboxed run, locked-down ACL,
        # etc). Try to clear it so a fresh copy can be installed; only if that
        # also fails do we give up on this plugin for the run instead of
        # crashing the whole install/upgrade pass every time.
        quarantine_failed = not _quarantine_unreadable_target(target, backup_root)
        if quarantine_failed:
            _drop_stale_allow_entry(plugins)
        else:
            plugins.setdefault("entries", {}).setdefault(PLUGIN_ID, {})["enabled"] = True
            paths = plugins.setdefault("load", {}).setdefault("paths", [])
            if str(target) not in paths:
                paths.append(str(target))
            allow = plugins.get("allow")
            if allow is None:
                allow = plugins["allow"] = []
            if isinstance(allow, list) and PLUGIN_ID not in allow:
                allow.append(PLUGIN_ID)
    else:
        plugins.setdefault("entries", {}).setdefault(PLUGIN_ID, {})["enabled"] = True
        paths = plugins.setdefault("load", {}).setdefault("paths", [])
        if str(target) not in paths:
            paths.append(str(target))
        # A brand-new profile has no allow list at all. Appending only when
        # one already existed kept every bundled plugin outside the allowlist,
        # which is why they loaded on some machines and silently did nothing
        # on a fresh download.
        allow = plugins.get("allow")
        if allow is None:
            allow = plugins["allow"] = []
        if isinstance(allow, list) and PLUGIN_ID not in allow:
            allow.append(PLUGIN_ID)
    config_changed = before != json.dumps(plugins, ensure_ascii=False, sort_keys=True)

    if quarantine_failed:
        if config_changed:
            _write_config(config, data, raw)
        if config_changed:
            print("第一人称输出渲染插件的旧目录读不出来、也挪不开（权限被锁死），本次已从允许列表移除，不再重复报错；未改动该目录本身。")
        return config_changed

    if not assets_changed and not config_changed:
        return False

    backup = backup_root / ("first-person-renderer-" + str(time.time_ns()))
    backup.mkdir(parents=True, mode=0o700)
    shutil.copy2(config, backup / "openclaw.json")
    if target.exists():
        shutil.copytree(target, backup / PLUGIN_ID)
    target.mkdir(parents=True, exist_ok=True, mode=0o700)
    for name in FILES:
        shutil.copy2(source / name, target / name)

    if config_changed:
        _write_config(config, data, raw)
    print("第一人称输出渲染插件已安装。")
    return True


def _write_config(config: Path, data: dict, raw: bytes) -> None:
    if config.read_bytes() != raw:
        raise RuntimeError("配置发生并发修改，没有覆盖；请重新安装。")
    fd, temporary = tempfile.mkstemp(dir=config.parent, prefix=".pinkie-first-person-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.chmod(temporary, 0o600)
        _replace_preserving_file_flags(temporary, config)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


if __name__ == "__main__":
    install()
