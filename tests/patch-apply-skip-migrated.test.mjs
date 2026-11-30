// K3-2 (PLAN.md 五、K3): patch/apply-all.mjs's loadMigratedPatches/decidePatchAction.
// Pure functions only -- no real pristine copy, no rsync, no patch execution.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {decidePatchAction, loadMigratedPatches} from '../patch/apply-all.mjs';

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const ALPHA_BODY = 'console.log("alpha");\n';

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

test('没有 pinkie-patches.json 的目标根（纯 OpenClaw 或早期内核包）：loadMigratedPatches 返回 null，decidePatchAction 对任何补丁都照旧 apply', () => {
  const root = makeRoot(undefined);
  assert.equal(loadMigratedPatches(root), null);

  const patchDir = makePatchDir();
  const decision = decidePatchAction('apply-alpha.mjs', null, patchDir);
  assert.deepEqual(decision, {action: 'apply'});
});

test('正例：名字和 sha256 都对上 -> skip（已搬进 cle-core 源码，C.le. 打包可跳过）', () => {
  const root = makeRoot([
    {name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha(ALPHA_BODY)},
  ]);
  const migrated = loadMigratedPatches(root);
  assert.ok(migrated);

  const patchDir = makePatchDir();
  const decision = decidePatchAction('apply-alpha.mjs', migrated, patchDir);
  assert.deepEqual(decision, {action: 'skip', reason: 'migrated'});
});

test('反例：名字对上但 sha256 漂移（搬完后又改过）-> 照旧 apply，并标 pending-sync', () => {
  const root = makeRoot([
    {name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha('console.log("alpha v1 (old)");\n')},
  ]);
  const migrated = loadMigratedPatches(root);

  const patchDir = makePatchDir();
  const decision = decidePatchAction('apply-alpha.mjs', migrated, patchDir);
  assert.deepEqual(decision, {action: 'apply', reason: 'pending-sync'});
});

test('反例：内核清单里没有这一条（新补丁或还没搬）-> 照旧 apply，不标任何 reason', () => {
  const root = makeRoot([
    {name: 'apply-beta', file: 'patch/apply-beta.mjs', sha256: sha('console.log("beta");\n')},
  ]);
  const migrated = loadMigratedPatches(root);

  const patchDir = makePatchDir();
  const decision = decidePatchAction('apply-alpha.mjs', migrated, patchDir);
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
  const decision = decidePatchAction('reapply-unrestricted-patch.mjs', migrated, patchDir);
  assert.deepEqual(decision, {action: 'skip', reason: 'migrated'});
});
