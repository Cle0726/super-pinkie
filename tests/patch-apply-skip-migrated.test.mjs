// K3-2 (PLAN.md 五、K3): tools/cle/patch-sync-table.mjs 的 parsePinkiePatches/decideSkipAction
// （apply-all.mjs 的 loadMigratedPatches/decidePatchAction 已随 34 个迁移补丁一起删除，K5-5 起
// 由 patch-sync-table.mjs 的同款逻辑统一承担，装机脚本的 --check-skip 就是走这两个函数）。
// 纯函数测试：没有真实 pristine copy、没有 rsync、没有补丁执行。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {decideSkipAction, parsePinkiePatches} from '../tools/cle/patch-sync-table.mjs';

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const ALPHA_BODY = 'console.log("alpha");\n';

// 和 installer 里 run_runtime_patch / Invoke-RuntimePatch 读取 manifest 的方式一致：
// 根目录没有 pinkie-patches.json 时返回 null，而不是空清单。
function loadMigratedPatches(root) {
  const manifestPath = path.join(root, 'pinkie-patches.json');
  return fs.existsSync(manifestPath) ? parsePinkiePatches(fs.readFileSync(manifestPath, 'utf8'), manifestPath) : null;
}

function makeRoot(manifestPatches) {
  const root = tmp('b192-root-');
  if (manifestPatches !== undefined) {
    fs.writeFileSync(path.join(root, 'pinkie-patches.json'), JSON.stringify({
      schema: 1,
      patches: manifestPatches,
    }));
  }
  return root;
}

function makePatchDir() {
  const dir = tmp('b192-patch-');
  fs.writeFileSync(path.join(dir, 'apply-alpha.mjs'), ALPHA_BODY);
  return dir;
}

test('没有 pinkie-patches.json 的目标根（纯 OpenClaw 或早期内核包）：loadMigratedPatches 返回 null，decideSkipAction 对任何补丁都照旧 apply', () => {
  const root = makeRoot(undefined);
  assert.equal(loadMigratedPatches(root), null);

  const patchDir = makePatchDir();
  const decision = decideSkipAction(path.join(patchDir, 'apply-alpha.mjs'), null);
  assert.deepEqual(decision, {action: 'apply'});
});

test('正例：名字和 sha256 都对上 -> skip（已搬进 cle-core 源码，C.le. 打包可跳过）', () => {
  const root = makeRoot([
    {name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha(ALPHA_BODY)},
  ]);
  const migrated = loadMigratedPatches(root);
  assert.ok(migrated);

  const patchDir = makePatchDir();
  const decision = decideSkipAction(path.join(patchDir, 'apply-alpha.mjs'), migrated);
  assert.deepEqual(decision, {action: 'skip', reason: 'migrated'});
});

test('反例：名字对上但 sha256 漂移（搬完后又改过）-> 照旧 apply，并标 pending-sync', () => {
  const root = makeRoot([
    {name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha('console.log("alpha v1 (old)");\n')},
  ]);
  const migrated = loadMigratedPatches(root);

  const patchDir = makePatchDir();
  const decision = decideSkipAction(path.join(patchDir, 'apply-alpha.mjs'), migrated);
  assert.deepEqual(decision, {action: 'apply', reason: 'pending-sync'});
});

test('反例：内核清单里没有这一条（新补丁或还没搬）-> 照旧 apply，不标任何 reason', () => {
  const root = makeRoot([
    {name: 'apply-beta', file: 'patch/apply-beta.mjs', sha256: sha('console.log("beta");\n')},
  ]);
  const migrated = loadMigratedPatches(root);

  const patchDir = makePatchDir();
  const decision = decideSkipAction(path.join(patchDir, 'apply-alpha.mjs'), migrated);
  assert.deepEqual(decision, {action: 'apply'});
});

test('畸形 pinkie-patches.json（schema 错误）在读取时直接抛错，不吞异常、不悄悄当空清单', () => {
  const root = tmp('b192-bad-root-');
  fs.writeFileSync(path.join(root, 'pinkie-patches.json'), JSON.stringify({schema: 2, patches: []}));
  assert.throws(() => loadMigratedPatches(root), /schema/);
});

test('reapply-*.mjs（非 apply- 前缀）一样走同一套名字匹配逻辑：去掉 .mjs 后缀即为清单里的 name', () => {
  const root = makeRoot([
    {name: 'reapply-unrestricted-patch', file: 'patch/reapply-unrestricted-patch.mjs', sha256: sha('console.log("unrestricted");\n')},
  ]);
  const migrated = loadMigratedPatches(root);

  const patchDir = tmp('b192-reapply-dir-');
  fs.writeFileSync(path.join(patchDir, 'reapply-unrestricted-patch.mjs'), 'console.log("unrestricted");\n');
  const decision = decideSkipAction(path.join(patchDir, 'reapply-unrestricted-patch.mjs'), migrated);
  assert.deepEqual(decision, {action: 'skip', reason: 'migrated'});
});
