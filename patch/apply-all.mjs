#!/usr/bin/env node
// Apply every patch in the installer order (installer/macos/apply-theme.sh)
// on a clean copy, then verify syntax and precompressed twins.
//   node patch/apply-all.mjs [--keep]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {TRY, freshCopy, hashes, diffHashes, spawnSync} from './trial-run.mjs';
import {MANIFEST_NAME, parsePinkiePatches, sha256OfFile} from '../tools/cle/patch-sync-table.mjs';

const __filename = fileURLToPath(import.meta.url);
const here = path.dirname(__filename);
const keep = process.argv.includes('--keep');
// Order taken from installer/macos/apply-theme.sh.
const ORDER = [
  'apply-chat-timeline.mjs',
  'apply-chat-math.mjs',
  'apply-chat-linebreaks.mjs',
  'apply-composer-drafts.mjs',
  'apply-context-budget.mjs',
  'apply-history-image-thumbnails.mjs',
  'apply-compaction-boundary-recovery.mjs',
  'apply-preflight-compaction-events.mjs',
  'apply-overflow-compaction-events.mjs',
  'apply-loopback-model-reliability.mjs',
  'apply-work-thinking.mjs',
  'apply-thinking-capabilities.mjs',
  'apply-image-access.mjs',
  'apply-control-ui-workspace-media.mjs',
  'apply-control-ui-file-delivery.mjs',
  'apply-material-preview-csp.mjs',
  'apply-control-ui-cache.mjs',
  'apply-local-unrestricted-policy.mjs',
  'apply-computer-v2.mjs',
  'apply-stream-survive-steer.mjs',
  // install.sh (unrestricted kit), after the theme runtime patches.
  'reapply-unrestricted-patch.mjs',
  'apply-same-session-recovery.mjs',
  'apply-steer-fallback-wait.mjs',
  'apply-retry-single-user.mjs',
  'apply-noop-write-continue.mjs',
  'apply-retry-user-preservation.mjs',
  'apply-steer-images.mjs',
  'apply-work-first-media-gate.mjs',
  'apply-fake-ip-benchmark-v6.mjs',
  'apply-metre-lock.mjs',
  // build.sh, after apply-theme.sh.
  'apply-pinkie-managed-skills.mjs',
];

// apply-theme.sh wraps these in `if ! ...; then echo warning` and carries on.
const OPTIONAL = new Set(['apply-computer-v2.mjs']);
// These patch node_modules/@openclaw/ai. A bare `npm pack openclaw` pristine has
// no node_modules, so they throw and their dist/ edits are never written either.
const NEEDS_SDK = [
  'apply-loopback-model-reliability.mjs',
  'apply-work-thinking.mjs',
  'apply-thinking-capabilities.mjs',
];

// K3 (PLAN.md 五、K3-2): when the target root already ships a pinkie-patches.json
// (i.e. it was built from a cle-core release that records which patches were
// migrated into its source), a patch whose name *and* sha256 match an entry is
// already baked into that source. A name match with a different sha256 means
// Pinkie edited the patch after it was migrated, so it must still be applied
// and is flagged pending-sync. No pinkie-patches.json at all (a plain OpenClaw
// target, or a cle-core release that predates this manifest) means nothing
// changes here: every patch in ORDER still runs exactly as before.
export function loadMigratedPatches(root) {
  const manifestPath = path.join(root, MANIFEST_NAME);
  if (!fs.existsSync(manifestPath)) return null;
  return parsePinkiePatches(fs.readFileSync(manifestPath, 'utf8'), manifestPath);
}

// Pure decision for one patch file name against an (optional) migrated-patch
// map. `patchDir` is where the patch's own .mjs lives (defaults to this
// script's directory); tests pass a fixture directory instead.
export function decidePatchAction(name, migrated, patchDir = here) {
  if (!migrated) return {action: 'apply'};
  const patchName = name.replace(/\.mjs$/, '');
  const entry = migrated.get(patchName);
  if (!entry) return {action: 'apply'};
  const sha256 = sha256OfFile(path.join(patchDir, name));
  if (entry.sha256 === sha256) return {action: 'skip', reason: 'migrated'};
  return {action: 'apply', reason: 'pending-sync'};
}

function runApplyAll() {
  freshCopy();
  if (!fs.existsSync(path.join(TRY, 'node_modules/@openclaw/ai/package.json'))) {
    console.error(`missing dependency: ${path.join(TRY, 'node_modules/@openclaw/ai')}`);
    console.error(`these patches cannot run without it: ${NEEDS_SDK.join(', ')}`);
    console.error('unpack the matching @openclaw/ai tarball into <pristine>/node_modules/@openclaw/ai and rerun');
    process.exit(2);
  }
  const backups = path.join(os.tmpdir(), 'pinkie-apply-all-backups');
  fs.rmSync(backups, {recursive: true, force: true});
  const migrated = loadMigratedPatches(TRY);
  const before = hashes(TRY);
  let failed = 0;
  let skipped = 0;
  console.log('# apply order');
  for (const name of ORDER) {
    const decision = decidePatchAction(name, migrated);
    if (decision.action === 'skip') {
      skipped += 1;
      console.log(`migrated ${name}  already in cle-core source (sha256 match), skipped for C.le. builds`);
      continue;
    }
    if (decision.reason === 'pending-sync') {
      console.log(`note     ${name}  listed in core manifest but sha256 differs (edited since migration), applying and flagging pending-sync`);
    }
    const run = spawnSync(process.execPath, [path.join(here, name)], {
      env: {...process.env, OPENCLAW_ROOT: TRY, PINKIE_PATCH_BACKUP_ROOT: backups, PINKIE_PATCH_BACKUP: backups, UR_PROMPTS_DIR: backups},
      encoding: 'utf8',
      timeout: 180000,
    });
    if (run.status !== 0 && !OPTIONAL.has(name)) failed += 1;
    const line = (run.stdout || '').trim().split('\n').filter(Boolean).slice(0, 2).join(' | ');
    console.log(`${run.status === 0 ? 'ok  ' : OPTIONAL.has(name) ? 'skip' : 'FAIL'} ${name}  ${line}`);
    if (run.status !== 0) console.log((run.stderr || '').trim().split('\n').slice(0, 4).join('\n'));
  }
  console.log('\n# changed files');
  const diff = diffHashes(before, hashes(TRY));
  for (const file of diff.changed) console.log('changed', file);
  for (const file of diff.added) console.log('added  ', file);
  for (const file of diff.removed) console.log('removed', file);

  // node --check every changed/added .js/.mjs file.
  console.log('\n# node --check');
  let checkFailed = 0;
  for (const rel of [...diff.changed, ...diff.added]) {
    if (!/\.(?:m?js)$/u.test(rel)) continue;
    const run = spawnSync(process.execPath, ['--check', path.join(TRY, rel)], {encoding: 'utf8'});
    if (run.status !== 0) { checkFailed += 1; console.log('FAIL', rel, (run.stderr || '').split('\n').slice(0, 3).join(' ')); }
  }
  console.log(checkFailed ? `${checkFailed} files failed node --check` : 'all changed .js/.mjs pass node --check');

  // Precompressed twins must decompress to the patched file, and the manifest
  // must still describe all three.
  console.log('\n# precompressed twins');
  const twins = [];
  const manifestPath = path.join(TRY, 'dist/control-ui/asset-manifest.json');
  // Runtimes without asset-manifest.json (2026.7.x) ship no .br/.gz either; any
  // twin that does exist must still decompress to the patched file.
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
  if (!manifest) console.log('runtime ships no dist/control-ui/asset-manifest.json');
  const manifestByPath = new Map((manifest ? manifest.assets : []).map((asset) => [asset.path, asset]));
  for (const rel of diff.changed) {
    if (!rel.startsWith('dist/control-ui/assets/') || !rel.endsWith('.js')) continue;
    const file = path.join(TRY, rel);
    const source = fs.readFileSync(file);
    for (const [suffix, decode] of [['.br', zlib.brotliDecompressSync], ['.gz', zlib.gunzipSync]]) {
      const twin = file + suffix;
      if (!fs.existsSync(twin)) { if (manifest) twins.push(`MISSING ${rel}${suffix}`); continue; }
      const ok = decode(fs.readFileSync(twin)).equals(source);
      twins.push(`${ok ? 'ok  ' : 'BAD '} ${rel}${suffix}`);
      const entry = manifestByPath.get(rel.split(path.sep).join('/') + suffix);
      const sha = entry ? entry.sha256 : '';
      if (entry) {
        const actual = crypto.createHash('sha256').update(fs.readFileSync(twin)).digest('hex');
        twins.push(`${actual === sha ? 'ok  ' : 'BAD '} manifest ${rel.split(path.sep).join('/')}${suffix}`);
      }
    }
  }
  const jsEntries = (manifest ? manifest.assets : []).filter((asset) => /^assets\/[^/]+\.js$/u.test(asset.path));
  for (const entry of jsEntries) {
    const file = path.join(TRY, 'dist/control-ui', entry.path);
    const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (actual !== entry.sha256) twins.push(`BAD manifest ${entry.path}`);
  }
  console.log(twins.join('\n') || 'no patched Control UI assets');

  console.log(`\npatches failed: ${failed}`);
  if (migrated) console.log(`patches skipped (already migrated to cle-core): ${skipped}`);
  if (!keep) freshCopy();
  process.exit(failed || checkFailed || twins.some((line) => /^BAD|^MISSING/u.test(line)) ? 1 : 0);
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(__filename);
  } catch {
    return false;
  }
}

if (isDirectRun()) runApplyAll();
