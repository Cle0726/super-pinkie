// P201 (K3 收口第三步，PLAN.md 五、K3 第 2 步): install.sh / apply-theme.sh /
// apply-theme.ps1 must consult tools/cle/patch-sync-table.mjs's --check-skip
// before running each patch/apply-*.mjs, so a C.le. target that already
// migrated a patch into its own source does not re-apply it, while a plain
// OpenClaw target (no pinkie-patches.json) keeps running every patch exactly
// as before this existed.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheckSkipCli, MANIFEST_NAME } from '../tools/cle/patch-sync-table.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const ALPHA_BODY = 'console.log("alpha");\n';

function makeRoot(manifestPatches) {
  const dir = tmp('p201-root-');
  if (manifestPatches !== undefined) {
    fs.writeFileSync(path.join(dir, MANIFEST_NAME), JSON.stringify({ schema: 1, patches: manifestPatches }));
  }
  return dir;
}

function makePatch(body = ALPHA_BODY) {
  const dir = tmp('p201-patch-');
  const file = path.join(dir, 'apply-alpha.mjs');
  fs.writeFileSync(file, body);
  return file;
}

function captured() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
    get out() { return out; },
    get err() { return err; },
  };
}

// ── CLI decision paths ──────────────────────────────────────────────────

test('--check-skip: no pinkie-patches.json at openclawRoot (plain OpenClaw target) -> apply', () => {
  const openclawRoot = makeRoot(undefined);
  const patch = makePatch();
  const cap = captured();
  const code = runCheckSkipCli([openclawRoot, patch], cap);
  assert.equal(code, 0);
  assert.equal(cap.out, 'apply\n');
});

test('--check-skip: empty openclawRoot (OPENCLAW_ROOT unset) -> apply, never touches cwd', () => {
  const patch = makePatch();
  const cap = captured();
  const code = runCheckSkipCli(['', patch], cap);
  assert.equal(code, 0);
  assert.equal(cap.out, 'apply\n');
});

test('--check-skip: name and sha256 both match -> skip (migrated into cle-core source)', () => {
  const openclawRoot = makeRoot([{ name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha(ALPHA_BODY) }]);
  const patch = makePatch();
  const cap = captured();
  const code = runCheckSkipCli([openclawRoot, patch], cap);
  assert.equal(code, 0);
  assert.equal(cap.out, 'skip\n');
});

test('--check-skip: name matches but sha256 drifted (edited after migration) -> pending-sync', () => {
  const openclawRoot = makeRoot([{ name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha('console.log("old");\n') }]);
  const patch = makePatch();
  const cap = captured();
  const code = runCheckSkipCli([openclawRoot, patch], cap);
  assert.equal(code, 0);
  assert.equal(cap.out, 'pending-sync\n');
});

test('--check-skip: patch unlisted in an otherwise-present manifest -> apply, no reason', () => {
  const openclawRoot = makeRoot([{ name: 'apply-beta', file: 'patch/apply-beta.mjs', sha256: sha('console.log("beta");\n') }]);
  const patch = makePatch();
  const cap = captured();
  const code = runCheckSkipCli([openclawRoot, patch], cap);
  assert.equal(code, 0);
  assert.equal(cap.out, 'apply\n');
});

test('--check-skip: malformed manifest (bad schema) exits non-zero and does not silently treat it as empty', () => {
  const openclawRoot = makeRoot(undefined);
  fs.writeFileSync(path.join(openclawRoot, MANIFEST_NAME), JSON.stringify({ schema: 2, patches: [] }));
  const patch = makePatch();
  const cap = captured();
  const code = runCheckSkipCli([openclawRoot, patch], cap);
  assert.equal(code, 2);
  assert.match(cap.err, /schema/);
});

test('--check-skip: missing patchFile argument exits non-zero with a usage message', () => {
  const cap = captured();
  const code = runCheckSkipCli([makeRoot(undefined)], cap);
  assert.equal(code, 2);
  assert.match(cap.err, /--check-skip/);
});

for (const [scenario, makeTarget] of [
  ['empty target root', () => ''],
  ['no manifest', () => makeRoot(undefined)],
  ['unlisted patch', () => makeRoot([])],
]) {
  test(`--check-skip: missing patch file fails with ${scenario}`, () => {
    const missingPatch = path.join(tmp('p201-missing-'), 'apply-alpha.mjs');
    const cap = captured();
    assert.equal(runCheckSkipCli([makeTarget(), missingPatch], cap), 2);
    assert.equal(cap.out, '');
    assert.match(cap.err, /补丁文件不存在/);
  });
}

test('--check-skip: patch listed and name matches but the patch file itself is missing exits non-zero', () => {
  const openclawRoot = makeRoot([{ name: 'apply-alpha', file: 'patch/apply-alpha.mjs', sha256: sha(ALPHA_BODY) }]);
  const missingPatch = path.join(tmp('p201-missing-'), 'apply-alpha.mjs');
  const cap = captured();
  const code = runCheckSkipCli([openclawRoot, missingPatch], cap);
  assert.equal(code, 2);
  assert.match(cap.err, /不存在/);
});

// ── Installer wiring ────────────────────────────────────────────────────
// Each installer must call patch-sync-table.mjs --check-skip before every
// patch/apply-*.mjs invocation it runs, through a shared helper, rather than
// invoking node directly (which would silently re-apply a migrated patch).

test('install.sh: every patch invocation goes through run_patch, which calls --check-skip', () => {
  const src = read('install.sh');
  assert.match(src, /run_patch\(\)\s*\{/u, 'install.sh no longer defines run_patch()');
  assert.match(src, /patch-sync-table\.mjs["']?\s+--check-skip/u, 'run_patch does not call patch-sync-table --check-skip');
  const bareNodeCalls = [...src.matchAll(/^\s*(?:OPENCLAW_ROOT="[^"]*"\s+)?node\s+"\$(?:REPO_DIR|PATCH_SCRIPT)[^"]*patch\/[^"]*\.mjs"/gmu)];
  assert.deepEqual(bareNodeCalls.map((m) => m[0]), [], `install.sh still calls a patch via bare node, bypassing run_patch: ${bareNodeCalls.map((m) => m[0]).join(' | ')}`);
  const runCalls = [...src.matchAll(/run_patch\s+"\$(?:REPO_DIR|PATCH_SCRIPT)\/?[^"]*patch\/[^"]*\.mjs"|run_patch\s+"\$PATCH_SCRIPT"/gu)];
  assert.ok(runCalls.length >= 1, `expected >=1 run_patch calls in install.sh, found ${runCalls.length}`);
});

test('installer/macos/apply-theme.sh: every patch invocation goes through run_runtime_patch, which calls --check-skip', () => {
  const src = read('installer/macos/apply-theme.sh');
  assert.match(src, /run_runtime_patch\(\)\s*\{/u, 'apply-theme.sh no longer defines run_runtime_patch()');
  assert.match(src, /patch-sync-table\.mjs["']?\s+--check-skip/u, 'run_runtime_patch does not call patch-sync-table --check-skip');
  const bareNodeCalls = [...src.matchAll(/^\s*(?:if\s+)?!?\s*OPENCLAW_ROOT="\$OPENCLAW_ROOT"\s+"\$CONTEXT_NODE"\s+"\$REPO_ROOT\/patch\/[^"]*\.mjs"/gmu)];
  assert.deepEqual(bareNodeCalls.map((m) => m[0]), [], `apply-theme.sh still calls a patch via bare $CONTEXT_NODE, bypassing run_runtime_patch: ${bareNodeCalls.map((m) => m[0]).join(' | ')}`);
  const runCalls = [...src.matchAll(/run_runtime_patch\s+"\$REPO_ROOT\/patch\/[^"]*\.mjs"/gu)];
  assert.ok(runCalls.length >= 1, `expected >=1 run_runtime_patch calls in apply-theme.sh, found ${runCalls.length}`);
});

test('installer/windows/apply-theme.ps1: runtime patches run through Invoke-RuntimePatch, which calls --check-skip', () => {
  const src = read('installer/windows/apply-theme.ps1');
  assert.match(src, /function Invoke-RuntimePatch/u, 'apply-theme.ps1 no longer defines Invoke-RuntimePatch');
  assert.match(src, /patch-sync-table\.mjs['"]?\)?\s+--check-skip/u, 'Invoke-RuntimePatch does not call patch-sync-table --check-skip');
  assert.match(src, /foreach\s*\(\$runtimePatch in \$runtimePatches\)\s*\{\s*\n\s*Invoke-RuntimePatch \$node\.Source \$runtimePatch/u, 'apply-theme.ps1 no longer routes the runtime-patch loop through Invoke-RuntimePatch');
  assert.doesNotMatch(src, /foreach\s*\(\$runtimePatch in \$runtimePatches\)\s*\{\s*\n\s*&\s*\$node\.Source\s+\$runtimePatch/u, 'apply-theme.ps1 still invokes a runtime patch directly, bypassing Invoke-RuntimePatch');
});

// Each installer's helper must fall back to "apply" with no cle manifest, so
// a plain OpenClaw target is unaffected — assert each helper body threads
// $OPENCLAW_ROOT (or its PowerShell equivalent) through to --check-skip
// rather than hardcoding a root, which would break that fallback silently.
test('each installer helper passes its own OPENCLAW_ROOT value through to --check-skip, not a hardcoded root', () => {
  const sh = read('install.sh');
  assert.match(sh, /--check-skip\s+"\$\{OPENCLAW_ROOT:-\}"/u);
  const mac = read('installer/macos/apply-theme.sh');
  assert.match(mac, /--check-skip\s+"\$\{OPENCLAW_ROOT:-\}"/u);
  const win = read('installer/windows/apply-theme.ps1');
  assert.match(win, /--check-skip\s+\$env:OPENCLAW_ROOT/u);
});
