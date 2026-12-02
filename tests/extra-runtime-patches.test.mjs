import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

test('legacy panel skips exact migrated patches but applies pending and fails closed', () => {
  const script = String.raw`
import hashlib, json, tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from app.extra_runtime_patches import apply_extra_runtime_patches

with tempfile.TemporaryDirectory() as directory:
    base = Path(directory)
    root, patches = base / 'runtime', base / 'patch'
    root.mkdir(); patches.mkdir()
    names = ['apply-context-budget.mjs', 'apply-image-access.mjs', 'apply-metre-lock.mjs']
    for name in names: (patches / name).write_text(name, encoding='utf-8')
    digest = lambda name: hashlib.sha256((patches / name).read_bytes()).hexdigest()
    manifest = root / 'pinkie-patches.json'
    manifest.write_text(json.dumps({'schema':1, 'patches':[
        {'name':names[0][:-4], 'sha256':digest(names[0])},
        {'name':names[1][:-4], 'sha256':'0'*64},
        {'name':names[2][:-4], 'sha256':digest(names[2])}]}), encoding='utf-8')
    resource = lambda *parts: base.joinpath(*parts)
    command = lambda p: ['node', p]
    ok = SimpleNamespace(returncode=0, stdout='')
    with patch('app.extra_runtime_patches.subprocess.run', return_value=ok) as run:
        assert apply_extra_runtime_patches(root, resource, command, {}, lambda _: None)
        assert run.call_count == 1
        assert run.call_args.args[0][-1].endswith(names[1])
        assert run.call_args.kwargs['env']['OPENCLAW_ROOT'] == str(root)
    manifest.write_text('{broken', encoding='utf-8')
    with patch('app.extra_runtime_patches.subprocess.run') as run:
        assert not apply_extra_runtime_patches(root, resource, command, {}, lambda _: None)
        run.assert_not_called()
    manifest.unlink()
    with patch('app.extra_runtime_patches.subprocess.run', return_value=SimpleNamespace(returncode=1, stdout='')) as run:
        assert not apply_extra_runtime_patches(root, resource, command, {}, lambda _: None)
        assert run.call_count == 1
    with patch('app.extra_runtime_patches.subprocess.run', return_value=ok) as run:
        assert apply_extra_runtime_patches(root, resource, command, {}, lambda _: None)
        assert run.call_count == 3
`;
  const result = spawnSync(PYTHON, ['-c', script], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

// 补丁输出是外部输入：绝对路径或 `../../` 越界路径绝不能拿来跑 node --check。
// 越界一律 fail-closed（返回 False），且不执行任何检查子进程。
test('extra runtime patches reject artifact paths that escape root', () => {
  const script = String.raw`
import json, subprocess, tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from app.extra_runtime_patches import apply_extra_runtime_patches

REAL_RUN = subprocess.run

def run_patch_then_check(output):
    def fake(cmd, **kwargs):
        if '--check' in cmd:
            return REAL_RUN(cmd, **kwargs)
        return SimpleNamespace(returncode=0, stdout=output, stderr='')
    return fake

with tempfile.TemporaryDirectory() as directory:
    base = Path(directory)
    root, patches = base / 'runtime', base / 'patch'
    (root / 'dist').mkdir(parents=True); patches.mkdir()
    names = ['apply-context-budget.mjs', 'apply-image-access.mjs', 'apply-metre-lock.mjs']
    for name in names: (patches / name).write_text(name, encoding='utf-8')
    resource = lambda *parts: base.joinpath(*parts)
    command = lambda p: ['node', p]
    messages = []
    log = messages.append

    # root 外真实存在的合法 JS，也不许检查（防越权读外部文件）。
    outside = base / 'outside.js'
    outside.write_text('var ok = 1;\n', encoding='utf-8')
    # 绝对路径（root 外）与含 .. 的越界相对路径都必须拒绝。
    for bad_name in (str(outside), '../outside.js', '../../outside.js'):
        messages.clear()
        output = json.dumps({'changed': True, 'files': [bad_name]})
        calls = []
        def counting(cmd, **kwargs):
            calls.append(cmd)
            return run_patch_then_check(output)(cmd, **kwargs)
        with patch('app.extra_runtime_patches.subprocess.run', side_effect=counting):
            assert not apply_extra_runtime_patches(root, resource, command, {}, log), bad_name
        assert any('越界' in m for m in messages), (bad_name, messages)
        assert not any('--check' in c for c in calls), (bad_name, calls)
`;
  const result = spawnSync(PYTHON, ['-c', script], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

// 运行时补丁退出码 0 也可能写出坏 JS（#786：重复 `import os`）。补丁输出里
// 声明的每个 .js/.mjs 产物都要过一遍 `node --check`，失败即返回 False。
test('extra runtime patches run node --check on reported artifacts', () => {
  const script = String.raw`
import json, subprocess, tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from app.extra_runtime_patches import apply_extra_runtime_patches

REAL_RUN = subprocess.run

def run_patch_then_check(output, log):
    # 补丁本体只返回 JSON；之后的 node --check 走真实 node，验证真语法。
    def fake(cmd, **kwargs):
        if '--check' in cmd:
            return REAL_RUN(cmd, **kwargs)
        return SimpleNamespace(returncode=0, stdout=output, stderr='')
    return fake

with tempfile.TemporaryDirectory() as directory:
    base = Path(directory)
    root, patches = base / 'runtime', base / 'patch'
    (root / 'dist').mkdir(parents=True); patches.mkdir()
    names = ['apply-context-budget.mjs', 'apply-image-access.mjs', 'apply-metre-lock.mjs']
    for name in names: (patches / name).write_text(name, encoding='utf-8')
    resource = lambda *parts: base.joinpath(*parts)
    command = lambda p: ['node', p]  # 单参数调用方：必须向后兼容
    messages = []
    log = messages.append

    # 正例：合法产物（file / files / dist 相对路径 / 绝对路径 / 多行 JSON）全部通过。
    good = root / 'dist' / 'good.js'
    # .js 用 CJS 安全写法，不依赖 Node 的模块语法探测。
    good.write_text('var ok = 1;\n', encoding='utf-8')
    extra = root / 'dist' / 'extra.mjs'
    extra.write_text('export const more = 2;\n', encoding='utf-8')
    output = json.dumps({'changed': True, 'file': 'good.js'}) + '\n' \
        + json.dumps({'files': ['dist/extra.mjs', str(good)]})
    with patch('app.extra_runtime_patches.subprocess.run', side_effect=run_patch_then_check(output, log)):
        assert apply_extra_runtime_patches(root, resource, command, {}, log), messages
    assert any('已应用' in m for m in messages), messages

    # 反例：补丁返回 0 但写出重复声明 -> node --check 失败 -> 返回 False。
    bad = root / 'dist' / 'bad.mjs'
    bad.write_text('import os from "node:os";\nimport os from "node:os";\n', encoding='utf-8')
    output = json.dumps({'changed': True, 'file': 'bad.mjs'})
    messages.clear()
    with patch('app.extra_runtime_patches.subprocess.run', side_effect=run_patch_then_check(output, log)):
        assert not apply_extra_runtime_patches(root, resource, command, {}, log)
    assert any('语法检查失败' in m and 'bad.mjs' in m for m in messages), messages
`;
  const result = spawnSync(PYTHON, ['-c', script], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});
