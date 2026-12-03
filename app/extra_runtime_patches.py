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


def _patch_output_files(root, stdout):
    """解析补丁 JSON 输出（file / files），返回 (目标路径, 越界/可疑原始路径)。"""
    text = (stdout or "").strip()
    if not text:
        return [], []
    payloads = []
    try:
        payloads.append(json.loads(text))
    except ValueError:
        # 非 JSON 或多行 JSON：逐行尝试，坏行直接忽略（补丁日志可能混在里面）。
        for line in text.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                payloads.append(json.loads(line))
            except ValueError:
                continue
    names = []
    for payload in payloads:
        if not isinstance(payload, dict):
            continue
        if isinstance(payload.get("file"), str):
            names.append(payload["file"])
        files = payload.get("files")
        if isinstance(files, list):
            names.extend(item for item in files if isinstance(item, str))
    dist = Path(root) / "dist"
    targets = []
    escapes = []
    for name in names:
        if not name.lower().endswith((".js", ".mjs")):
            continue
        relative = name.replace("\\", "/")
        if ".." in Path(relative).parts:
            # 含 .. 的相对路径可能是 root 外逃逸，交给调用方 fail-closed。
            escapes.append(name)
            continue
        if Path(name).is_absolute():
            # 绝对路径由调用方用 root 边界校验决定是否允许。
            target = Path(name)
        elif relative.startswith("dist/"):
            target = Path(root) / relative
        else:
            # lib-apply-dist 等补丁只输出 dist 内的文件名。
            target = dist / relative
        if target not in targets:
            targets.append(target)
    return targets, escapes


def _is_within_root(root_resolved, resolved):
    """resolved 必须落在 root_resolved 之内；兼容没有 is_relative_to 的旧 Python。"""
    try:
        return resolved.is_relative_to(root_resolved)
    except AttributeError:
        try:
            resolved.relative_to(root_resolved)
            return True
        except ValueError:
            return False


def _syntax_check_command(node_command, target):
    """构造 node --check；兼容只接受一个脚本参数的 node_command 调用方。"""
    try:
        return list(node_command("--check", str(target)))
    except TypeError:
        base = list(node_command(str(target)))
        return base[:-1] + ["--check", str(target)]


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
            root_resolved = Path(root).resolve()
            targets, escapes = _patch_output_files(root, result.stdout)
            for escape in escapes:
                log(f"  补丁扩展 {name}: 产物路径越界，拒绝检查 {escape}")
                return False
            for target in targets:
                # 只检查 root 内的真实文件；越界路径一律 fail-closed。
                resolved = target.resolve()
                if not _is_within_root(root_resolved, resolved):
                    log(f"  补丁扩展 {name}: 产物路径越界，拒绝检查 {target}")
                    return False
                if not resolved.is_file():
                    continue
                check = subprocess.run(_syntax_check_command(node_command, resolved), capture_output=True,
                                       text=True, timeout=60, env=env, **hidden_kwargs)
                if check.returncode:
                    detail = (check.stderr or check.stdout or "").strip().splitlines()
                    reason = detail[0] if detail else f"exit {check.returncode}"
                    log(f"  补丁扩展 {name}: 产物语法检查失败 {resolved}: {reason}")
                    return False
            log(f"  补丁扩展 {name}: 已应用")
        return True
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        log(f"  补丁扩展检查失败: {type(exc).__name__}")
        return False
