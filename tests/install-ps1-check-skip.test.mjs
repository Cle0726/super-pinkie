// K3 §4.4（K5-5 更新）：根目录 install.ps1 曾直接 node 跑 8 个已搬进内核的后端
// 补丁，没有 install.sh run_patch 的 pinkie-patches.json 跳过守卫，会在 c.4+
// 内核上把已搬进内核的补丁再打一遍（#786 类）。K5-5 清理把这 8 个补丁文件连同
// 搬运目标 apply-pinkie-managed-skills.mjs、校验脚本 verify-cle-patches.mjs
// 一并删除（迁移逻辑已落进 cle-core，碧琪不再需要運行时二次校验），这里改为
// 锁住“已删除的迁移补丁不会被调用、reapply-unrestricted-patch.mjs 仍照常执行”。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

// K5-5 删除的 8 条已搬进内核的后端补丁；install.ps1 不应再调用它们。
const DELETED_MIGRATED = [
  'apply-context-budget.mjs',
  'apply-compaction-boundary-recovery.mjs',
  'apply-same-session-recovery.mjs',
  'apply-steer-fallback-wait.mjs',
  'apply-retry-single-user.mjs',
  'apply-noop-write-continue.mjs',
  'apply-loopback-model-reliability.mjs',
  'apply-local-unrestricted-policy.mjs',
];

test('install.ps1 不调用任何已删除的迁移补丁，reapply-unrestricted-patch.mjs 仍照常执行', () => {
  const ps1 = read('install.ps1');
  for (const name of DELETED_MIGRATED) {
    assert.doesNotMatch(ps1, new RegExp(name.replace(/\./g, '\\.')),
      `install.ps1 仍引用了已删除的迁移补丁 ${name}`);
    assert.ok(!fs.existsSync(path.join(root, 'patch', name)), `patch/${name} 应已删除`);
  }
  // reapply-unrestricted-patch 不是迁移补丁，必须保留并照常执行。
  assert.match(ps1, /\$PatchScript\s*=\s*Join-Path\s+\$RepoDir\s+"patch\\reapply-unrestricted-patch\.mjs"/,
    'install.ps1 不再定义 $PatchScript -> reapply-unrestricted-patch.mjs');
  assert.match(ps1, /node\s+\$PatchScript\s*\r?\nif\s+\(\$LASTEXITCODE\s+-ne\s+0\)\s+\{\s+throw\s+"Transport patch failed"\s+\}/,
    'install.ps1 不再直接 node 运行 reapply-unrestricted-patch.mjs');
  assert.ok(fs.existsSync(path.join(root, 'patch', 'reapply-unrestricted-patch.mjs')), 'patch/reapply-unrestricted-patch.mjs 应保留');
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

test('desktop/macos/build.sh 已移除已退休的 verify-cle-patches 与 managed-skills 补丁，并保留核心拷贝顺序', () => {
  const build = read('desktop/macos/build.sh');
  assert.doesNotMatch(build, /verify-cle-patches\.mjs/, 'K5-5 后 build.sh 不再调用已删除的 verify-cle-patches.mjs');
  assert.doesNotMatch(build, /apply-pinkie-managed-skills\.mjs/, 'K5-5 后 build.sh 不再调用已删除的 apply-pinkie-managed-skills.mjs');
  const ditto = build.indexOf('ditto --norsrc --noextattr "$OPENCLAW_ROOT" "$RUNTIME_ROOT/openclaw"');
  const theme = build.indexOf('/bin/bash "$REPO_ROOT/installer/macos/apply-theme.sh"');
  const checkRuntime = build.indexOf('check_runtime.py');
  assert.ok(ditto > 0 && theme > ditto && checkRuntime > theme, 'build.sh 保持 内核拷贝 -> apply-theme.sh -> check_runtime.py 顺序');
  // #763 在 build.sh 里改的是 services 拷贝循环，本改动不能动它。
  assert.match(build, /for service in party roundtable tts; do/, 'build.sh 的 services 拷贝循环被改掉了（与 #763 冲突）');
});
