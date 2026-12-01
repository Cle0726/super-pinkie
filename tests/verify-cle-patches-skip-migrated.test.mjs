// K3-2 (PLAN.md 五、K3，P200)：tools/core/verify-cle-patches.mjs 的
// loadMigratedPatches/decidePatchAction 单测。纯函数，不跑真实补丁、不起子进程、
// 不碰 ~/.openclaw。
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {decidePatchAction, loadMigratedPatches} from '../tools/core/verify-cle-patches.mjs';

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const ALPHA_BODY = 'console.log("alpha");\n';

function makeOpenclawRoot(manifestPatches) {
  const root = tmp('p200-root-');
  if (manifestPatches !== undefined) {
    fs.writeFileSync(path.join(root, 'pinkie-patches.json'), JSON.stringify({
      schema: 1,
      patches: manifestPatches,
    }));
  }
  return root;
}

function makeRepoRoot() {
  const root = tmp('p200-repo-');
  fs.mkdirSync(path.join(root, 'patch'), {recursive: true});
  fs.writeFileSync(path.join(root, 'patch/apply-alpha.mjs'), ALPHA_BODY);
  return root;
}

test('缺少 pinkie-patches.json（纯 OpenClaw 目标，或更早的内核包）：loadMigratedPatches 返回 null，decidePatchAction 对任何补丁都照旧 apply', () => {
  const root = makeOpenclawRoot(undefined);
  assert.equal(loadMigratedPatches(root), null);

  const repoRoot = makeRepoRoot();
  const decision = decidePatchAction('patch/apply-alpha.mjs', null, repoRoot);
  assert.deepEqual(decision, {action: 'apply'});
});

test('正例：名字和 sha256 都对上 -> skip/migrated（已搬进 cle-core 源码，不用再跑这个补丁）', () => {
  const root = makeOpenclawRoot([
    {name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha(ALPHA_BODY)},
  ]);
  const migrated = loadMigratedPatches(root);
  assert.ok(migrated);

  const repoRoot = makeRepoRoot();
  const decision = decidePatchAction('patch/apply-alpha.mjs', migrated, repoRoot);
  assert.deepEqual(decision, {action: 'skip', reason: 'migrated'});
});

test('反例：名字对上但 sha256 漂移（搬完后又改过）-> 照旧 apply，并标 pending-sync', () => {
  const root = makeOpenclawRoot([
    {name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha('console.log("alpha v1 (old)");\n')},
  ]);
  const migrated = loadMigratedPatches(root);

  const repoRoot = makeRepoRoot();
  const decision = decidePatchAction('patch/apply-alpha.mjs', migrated, repoRoot);
  assert.deepEqual(decision, {action: 'apply', reason: 'pending-sync'});
});

test('反例：内核清单里没有登记这一条（新补丁或还没搬）-> 照旧 apply，不标任何 reason', () => {
  const root = makeOpenclawRoot([
    {name: 'apply-beta', file: 'patch/apply-beta.mjs', sha256: sha('console.log("beta");\n')},
  ]);
  const migrated = loadMigratedPatches(root);

  const repoRoot = makeRepoRoot();
  const decision = decidePatchAction('patch/apply-alpha.mjs', migrated, repoRoot);
  assert.deepEqual(decision, {action: 'apply'});
});

test('畸形 pinkie-patches.json（schema 错误）在读取时直接抛错，不吞异常、不悄悄当空清单处理', () => {
  const root = tmp('p200-bad-root-');
  fs.writeFileSync(path.join(root, 'pinkie-patches.json'), JSON.stringify({schema: 2, patches: []}));
  assert.throws(() => loadMigratedPatches(root), /schema/);
});

test('reapply-*.mjs（非 apply- 前缀）一样走同一套「去掉 .mjs 后缀即为清单里的 name」匹配逻辑', () => {
  const root = makeOpenclawRoot([
    {name: 'reapply-unrestricted-patch', file: 'patch/reapply-unrestricted-patch.mjs', sha256: sha('console.log("unrestricted");\n')},
  ]);
  const migrated = loadMigratedPatches(root);

  const repoRoot = tmp('p200-reapply-repo-');
  fs.mkdirSync(path.join(repoRoot, 'patch'), {recursive: true});
  fs.writeFileSync(path.join(repoRoot, 'patch/reapply-unrestricted-patch.mjs'), 'console.log("unrestricted");\n');
  const decision = decidePatchAction('patch/reapply-unrestricted-patch.mjs', migrated, repoRoot);
  assert.deepEqual(decision, {action: 'skip', reason: 'migrated'});
});

test('导入这个模块本身不会跑 CLI 的 main()（没有 --openclaw-root 也不会 process.exit）', () => {
  // 纯粹能成功 import 并拿到两个具名导出，且上面几条用例全程没有任何一次
  // 子进程/控制台输出来自 main()，就足以证明 direct-run guard 生效。
  assert.equal(typeof loadMigratedPatches, 'function');
  assert.equal(typeof decidePatchAction, 'function');
});
import {hashes} from '../patch/trial-run.mjs';
import {checkChangedDistSyntax} from '../tools/core/verify-cle-patches.mjs';

test('syntax guard catches duplicate imports in changed and added dist files',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-syntax-'));
  try {
    const dist=path.join(root,'dist');fs.mkdirSync(dist);
    const file=path.join(dist,'local-media-access-test.mjs');
    fs.writeFileSync(file,'import os from "node:os";\n');
    const before=hashes(root);
    fs.appendFileSync(file,'import os from "node:os";\n');
    fs.writeFileSync(path.join(dist,'valid.mjs'),'export const ok = true;\n');
    const errors=checkChangedDistSyntax(root,before);
    assert.equal(errors.length,1);
    assert.equal(errors[0].file,path.join('dist','local-media-access-test.mjs'));
    assert.match(errors[0].error,/already been declared/);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('packaging syntax CLI exits nonzero and names duplicate import',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-syntax-cli-'));
  try {
    fs.mkdirSync(path.join(root,'dist'));
    fs.writeFileSync(path.join(root,'openclaw.mjs'),'');
    const file=path.join(root,'dist','broken.mjs'), snapshot=path.join(root,'before.json');
    fs.writeFileSync(file,'import os from "node:os";\n');
    const cli=path.resolve('tools/core/verify-cle-patches.mjs');
    const args=['--openclaw-root',root];
    assert.equal(spawnSync(process.execPath,[cli,...args,'--snapshot-out',snapshot]).status,0);
    fs.appendFileSync(file,'import os from "node:os";\n');
    const check=spawnSync(process.execPath,[cli,...args,'--check-snapshot',snapshot],{encoding:'utf8'});
    assert.equal(check.status,1);
    assert.match(check.stderr,/broken\.mjs/);
    assert.match(check.stderr,/already been declared/);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
