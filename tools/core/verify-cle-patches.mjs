#!/usr/bin/env node
// Applies Pinkie's runtime patches against an isolated OPENCLAW_ROOT (either
// npm openclaw or cle-core) and prints a structured JSON summary of each
// patch's result (applied / already / failed). Used by K2-4 equivalence checks,
// super-pinkie CI (cle-core-checks), and cle-core reverse CI (C7).
//
// K3-2 (PLAN.md 五、K3): when openclawRoot ships a pinkie-patches.json (a
// cle-core release that records which patches were migrated into its own
// source), a patch whose basename and file sha256 both match an entry is
// already baked into that source and is skipped here (status: 'migrated').
// A name match with a different sha256 means Pinkie edited the patch after
// migration, so it is still applied and flagged `pendingSync: true`. No
// pinkie-patches.json at all (plain OpenClaw, or an older cle-core release)
// leaves every patch running exactly as before.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST_NAME, parsePinkiePatches, sha256OfFile } from '../cle/patch-sync-table.mjs';
import { hashes, diffHashes } from '../../patch/trial-run.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

// Patches that operate purely on OPENCLAW_ROOT (package files + dist/control-ui)
// without touching ~/.openclaw or host services.
const RUNTIME_PATCHES = [
  'patch/reapply-unrestricted-patch.mjs',
  'patch/apply-context-budget.mjs',
  'patch/apply-image-access.mjs',
  'patch/apply-history-image-thumbnails.mjs',
  'patch/apply-compaction-boundary-recovery.mjs',
  'patch/apply-same-session-recovery.mjs',
  'patch/apply-steer-fallback-wait.mjs',
  'patch/apply-retry-single-user.mjs',
  'patch/apply-noop-write-continue.mjs',
  'patch/apply-loopback-model-reliability.mjs',
  'patch/apply-local-unrestricted-policy.mjs',
  'patch/apply-work-thinking.mjs',
  'patch/apply-chat-linebreaks.mjs',
  'patch/apply-chat-timeline.mjs',
  'patch/apply-composer-drafts.mjs',
  'patch/apply-control-ui-cache.mjs',
  'patch/apply-control-ui-file-delivery.mjs',
  'patch/apply-pinkie-managed-skills.mjs',
];

function classifyStatus(exitCode, stdout, stderr) {
  if (exitCode !== 0) return 'failed';
  const combined = `${stdout}\n${stderr}`.toLowerCase();
  if (combined.includes('already') || combined.includes('unchanged') || combined.includes('up to date') || combined.includes('skip')) {
    return 'already';
  }
  return 'applied';
}

// Reads <openclawRoot>/pinkie-patches.json if present; returns null when it
// does not exist (plain OpenClaw target, or a cle-core release predating this
// manifest). A present-but-malformed manifest throws (parsePinkiePatches),
// which is intentional: we never silently treat a bad manifest as empty.
export function loadMigratedPatches(openclawRoot) {
  const manifestPath = path.join(openclawRoot, MANIFEST_NAME);
  if (!fs.existsSync(manifestPath)) return null;
  return parsePinkiePatches(fs.readFileSync(manifestPath, 'utf8'), manifestPath);
}

// Pure decision for one patch (given as a repo-relative path like
// 'patch/apply-foo.mjs') against an (optional) migrated-patch map.
// `repoRoot` defaults to this script's own repo root; tests pass a fixture
// directory instead so they never touch the real patch/ tree.
export function decidePatchAction(relPatch, migrated, repoRoot = REPO_ROOT) {
  if (!migrated) return { action: 'apply' };
  const patchName = path.basename(relPatch).replace(/\.mjs$/, '');
  const entry = migrated.get(patchName);
  if (!entry) return { action: 'apply' };
  const sha256 = sha256OfFile(path.join(repoRoot, relPatch));
  if (entry.sha256 === sha256) return { action: 'skip', reason: 'migrated' };
  return { action: 'apply', reason: 'pending-sync' };
}

// Check all changed or added dist JavaScript, not just files reported by patch
// scripts. A patch can touch several files or return an incomplete file list.
export function checkChangedDistSyntax(root, before) {
  const diff = diffHashes(before, hashes(root));
  const files = [...diff.changed, ...diff.added].filter((rel) =>
    rel.split(path.sep)[0] === 'dist' && /\.(?:m?js)$/u.test(rel));
  return files.flatMap((rel) => {
    const result = spawnSync(process.execPath, ['--check', path.join(root, rel)], {encoding: 'utf8'});
    return result.status === 0 ? [] : [{file: rel, error: (result.stderr || result.error?.message || 'node --check failed').trim()}];
  });
}

function main() {
  const args = process.argv.slice(2);
  let openclawRoot = process.env.OPENCLAW_ROOT || '';
  let jsonOut = '';
  let snapshotOut = '';
  let checkSnapshot = '';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--openclaw-root' && args[i + 1]) {
      openclawRoot = path.resolve(args[i + 1]);
      i += 1;
    } else if (args[i] === '--snapshot-out' && args[i + 1]) {
      snapshotOut = path.resolve(args[++i]);
    } else if (args[i] === '--check-snapshot' && args[i + 1]) {
      checkSnapshot = path.resolve(args[++i]);
    } else if (args[i] === '--json-out' && args[i + 1]) {
      jsonOut = path.resolve(args[i + 1]);
      i += 1;
    }
  }
  if (!openclawRoot || !fs.existsSync(path.join(openclawRoot, 'openclaw.mjs'))) {
    console.error(`[verify-cle-patches] Invalid --openclaw-root: ${openclawRoot}`);
    process.exit(1);
  }

  if (snapshotOut) {
    fs.writeFileSync(snapshotOut, JSON.stringify([...hashes(openclawRoot)]), 'utf8');
    return;
  }
  if (checkSnapshot) {
    const before = new Map(JSON.parse(fs.readFileSync(checkSnapshot, 'utf8')));
    const errors = checkChangedDistSyntax(openclawRoot, before);
    for (const error of errors) console.error(`[verify-cle-patches] syntax error in ${error.file}:\n${error.error}`);
    if (errors.length) process.exitCode = 1;
    else console.log('[verify-cle-patches] changed dist JavaScript passes node --check');
    return;
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(openclawRoot, 'package.json'), 'utf8'));
  const backupRoot = process.env.PINKIE_PATCH_BACKUP_ROOT
    || fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-verify-patch-backups-'));
  const migrated = loadMigratedPatches(openclawRoot);
  const results = [];
  const before = hashes(openclawRoot);
  let failed = 0;
  let migratedCount = 0;

  for (const relPatch of RUNTIME_PATCHES) {
    const absPatch = path.join(REPO_ROOT, relPatch);
    if (!fs.existsSync(absPatch)) continue;

    const decision = decidePatchAction(relPatch, migrated);
    if (decision.action === 'skip') {
      migratedCount += 1;
      results.push({
        patch: relPatch,
        exitCode: 0,
        status: 'migrated',
        stdout: '',
        stderr: '',
      });
      continue;
    }

    const res = spawnSync(process.execPath, [absPatch], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        OPENCLAW_ROOT: openclawRoot,
        PINKIE_SKIP_APP_BUNDLES: '1',
        PINKIE_PATCH_BACKUP_ROOT: backupRoot,
      },
      encoding: 'utf8',
      timeout: 60000,
    });
    const exitCode = res.status ?? 1;
    const status = classifyStatus(exitCode, res.stdout || '', res.stderr || '');
    if (exitCode !== 0) failed += 1;
    const entry = {
      patch: relPatch,
      exitCode,
      status,
      stdout: (res.stdout || '').trim().slice(0, 300),
      stderr: (res.stderr || '').trim().slice(0, 300),
    };
    if (decision.reason === 'pending-sync') entry.pendingSync = true;
    results.push(entry);
  }

  const syntaxErrors = checkChangedDistSyntax(openclawRoot, before);
  for (const error of syntaxErrors) console.error(`[verify-cle-patches] syntax error in ${error.file}:\n${error.error}`);
  failed += syntaxErrors.length;

  const report = {
    openclawRoot,
    packageName: pkg.name,
    packageVersion: pkg.version,
    total: results.length,
    failed,
    migrated: migratedCount,
    syntaxErrors,
    results,
  };

  const payload = JSON.stringify(report, null, 2);
  if (jsonOut) {
    fs.mkdirSync(path.dirname(jsonOut), { recursive: true });
    fs.writeFileSync(jsonOut, payload, 'utf8');
  }
  console.log(payload);
  if (failed > 0) process.exit(1);
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(__filename);
  } catch {
    return false;
  }
}

if (isDirectRun()) main();
