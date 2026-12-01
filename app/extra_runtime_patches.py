"""Run legacy panel extras without reapplying patches migrated into C.le."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess


def migrated_patches(root):
    manifest = Path(root) / "pinkie-patches.json"
    if not manifest.exists():
        return {}
    data = json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema") != 1 or not isinstance(data.get("patches"), list):
        raise ValueError("内核补丁清单格式错误")
    result = {}
    for item in data["patches"]:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str):
            raise ValueError("内核补丁清单条目错误")
        name = item["name"].strip()
        sha = item.get("sha256")
        if not name or name in result or not isinstance(sha, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", sha):
            raise ValueError("内核补丁清单条目错误")
        if "file" in item and str(item["file"]).replace("\\", "/").split("/")[-1] != name + ".mjs":
            raise ValueError("内核补丁清单文件名不匹配")
        result[name] = sha.lower()
    return result


def apply_extra_runtime_patches(root, resource_path, node_command, hidden_kwargs, log):
    try:
        migrated = migrated_patches(root)
        for name in ("apply-context-budget.mjs", "apply-image-access.mjs", "apply-metre-lock.mjs"):
            patch = resource_path("patch", name)
            if not patch.exists():
                continue
            digest = hashlib.sha256(patch.read_bytes()).hexdigest()
            if migrated.get(patch.stem) == digest:
                log(f"  补丁扩展 {name}: 内核已包含，跳过")
                continue
            env = {**os.environ, "OPENCLAW_ROOT": str(root)}
            result = subprocess.run(node_command(str(patch)), capture_output=True, text=True,
                                    timeout=60, env=env, **hidden_kwargs)
            if result.returncode:
                log(f"  补丁扩展 {name}: 失败")
                return False
            log(f"  补丁扩展 {name}: 已应用")
        return True
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        log(f"  补丁扩展检查失败: {type(exc).__name__}")
        return False
