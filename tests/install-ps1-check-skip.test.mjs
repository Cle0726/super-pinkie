// K3 §4.4：根目录 install.ps1 曾直接 node 跑 8 个后端补丁，没有 install.sh
// run_patch 的 pinkie-patches.json 跳过守卫；在 c.4+ 内核上会把已搬进内核的
// 补丁再打一遍（#786 类）。这里锁住修复，并顺带锁住 desktop/macos/build.sh
// 与 build-win.ps1 对齐的 verify-cle-patches 语法防线。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

// 8 条已搬进内核、install.sh 用 run_patch 包起来守卫的后端补丁。
const GUARDED = [
  'apply-context-budget.mjs',
  'apply-compaction-boundary-recovery.mjs',
  'apply-same-session-recovery.mjs',
  'apply-steer-fallback-wait.mjs',
  'apply-retry-single-user.mjs',
  'apply-noop-write-continue.mjs',
  'apply-loopback-model-reliability.mjs',
  'apply-local-unrestricted-policy.mjs',
];

test('install.ps1 用 --check-skip 守卫覆盖 8 条已搬进内核的后端补丁', () => {
  const ps1 = read('install.ps1');
  // helper 存在且真的调用共享对照表。
  assert.match(ps1, /function Invoke-CleAwarePatch\b/, 'install.ps1 缺少 Invoke-CleAwarePatch helper');
  assert.match(ps1, /patch-sync-table\.mjs/, 'install.ps1 没有调用 tools/cle/patch-sync-table.mjs');
  assert.match(ps1, /--check-skip\s+\$targetRoot\s+\$PatchFile/, 'install.ps1 的 --check-skip 没有传目标根目录和补丁文件');
  for (const name of GUARDED) {
    assert.match(ps1, new RegExp(`Invoke-CleAwarePatch \\(Join-Path \\$RepoDir "patch\\\\${name.replace(/\./g, '\\.')}"\\)`),
      `${name} 没有经过 Invoke-CleAwarePatch 守卫`);
  }
});

test('install.ps1 保留纯 OpenClaw 回退：没有 pinkie-patches.json 时照常执行', () => {
  const ps1 = read('install.ps1');
  // 找 pinkie-patches.json，找不到返回空串 -> 跳过对照表、直接 node 跑补丁。
  assert.match(ps1, /pinkie-patches\.json/, 'install.ps1 没有探测 pinkie-patches.json');
  const helper = ps1.slice(ps1.indexOf('function Resolve-PatchTargetRoot'));
  assert.match(helper, /return ""/, 'Resolve-PatchTargetRoot 找不到清单时没有返回空串（应照常执行）');
  assert.match(ps1, /if \(\$targetRoot\) \{/, 'Invoke-CleAwarePatch 没有按目标根目录是否存在分叉');
  // 未知状态必须中止，不能悄悄跳过或照打。
  assert.match(ps1, /default \{ throw ".*unknown decision/, '未知 --check-skip 结果没有 throw');
});

test('install.ps1 的 reapply-unrestricted-patch 按设计不进内核，保持照常执行', () => {
  const ps1 = read('install.ps1');
  // 直接 node 调用，而不是包进 Invoke-CleAwarePatch。
  assert.match(ps1, /node \$PatchScript\s*\r?\nif \(\$LASTEXITCODE -ne 0\) \{ throw "Transport patch failed" \}/,
    'reapply-unrestricted-patch 的照常执行逻辑被改掉了');
  assert.doesNotMatch(ps1, /Invoke-CleAwarePatch[^\n]*reapply-unrestricted-patch/,
    'reapply-unrestricted-patch 不该进 --check-skip 守卫');
});

test('desktop/macos/build.sh 与 build-win.ps1 对齐：补丁前快照、补丁后 node --check', () => {
  const build = read('desktop/macos/build.sh');
  const snapshotOut = build.indexOf('--snapshot-out "$RUNTIME_ROOT/pinkie-syntax-before.json"');
  const checkSnapshot = build.indexOf('--check-snapshot "$RUNTIME_ROOT/pinkie-syntax-before.json"');
  assert.ok(snapshotOut > 0, 'build.sh 缺少 --snapshot-out');
  assert.ok(checkSnapshot > snapshotOut, 'build.sh 缺少 --check-snapshot 或顺序颠倒');
  assert.match(build, /verify-cle-patches\.mjs/, 'build.sh 没有调用 tools/core/verify-cle-patches.mjs');
  // 快照必须在拷入内核之后、apply-theme.sh 之前。
  const ditto = build.indexOf('ditto --norsrc --noextattr "$OPENCLAW_ROOT" "$RUNTIME_ROOT/openclaw"');
  const theme = build.indexOf('/bin/bash "$REPO_ROOT/installer/macos/apply-theme.sh"');
  assert.ok(ditto > 0 && theme > ditto, 'build.sh 结构已变：找不到内核拷贝/apply-theme.sh');
  assert.ok(ditto < snapshotOut && snapshotOut < theme, '--snapshot-out 必须在内核拷入之后、apply-theme.sh 之前');
  // 检查必须在内置技能补丁之后、check_runtime.py 之前，并清理快照。
  const managed = build.indexOf('apply-pinkie-managed-skills.mjs');
  const checkRuntime = build.indexOf('check_runtime.py');
  assert.ok(managed > 0 && checkRuntime > managed, 'build.sh 结构已变：找不到内置技能补丁/check_runtime.py');
  assert.ok(managed < checkSnapshot && checkSnapshot < checkRuntime, '--check-snapshot 必须在内置技能补丁之后、check_runtime.py 之前');
  assert.ok(build.indexOf('rm -f "$RUNTIME_ROOT/pinkie-syntax-before.json"') > checkSnapshot, '--check-snapshot 之后没有删除快照');
  // #763 在 build.sh 里改的是 services 拷贝循环，本改动不能动它。
  assert.match(build, /for service in party roundtable tts; do/, 'build.sh 的 services 拷贝循环被改掉了（与 #763 冲突）');
});
