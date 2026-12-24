import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DEFAULT_REPO_ROOT, loadCoreManifest, resolveCoreSelection, verifyTarballSha256} from '../../../tools/core/manifest.mjs';

// The browser harness must use the selected Core even without a local-tarball
// override. Populate this cache with `tools/core/manifest.mjs fetch-cle` first.
// Fail closed on a missing/corrupt archive rather than packing ordinary npm
// OpenClaw with the compatibility runtime version from another manifest.
export function resolveCleCoreTarball({repoRoot = DEFAULT_REPO_ROOT, env = process.env} = {}) {
  const raw = String(env.PINKIE_CLE_CORE_TARBALL || '').trim();
  if (raw) {
    // Historical synthetic/local fixture override; the actual install CLI
    // separately requires that an override match the manifest pin.
    const resolved = path.resolve(raw);
    if (!fs.existsSync(resolved)) throw new Error(`PINKIE_CLE_CORE_TARBALL does not exist: ${resolved}`);
    const sha = crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex').slice(0, 12);
    return {path: resolved, sha};
  }
  const selected = resolveCoreSelection(loadCoreManifest(repoRoot), env.PINKIE_CORE);
  if (selected.core !== 'cle') return null;
  const spec = selected.spec;
  const cacheDir = env.PINKIE_CORE_CACHE_DIR || path.join(os.tmpdir(), 'pinkie-core-cache');
  const cachePath = path.join(cacheDir, spec.asset || `cle-core-v${spec.version}.tgz`);
  if (!fs.existsSync(cachePath)) {
    throw new Error(`Verified C.le. Core cache missing: ${cachePath}; run node tools/core/manifest.mjs fetch-cle --cache-dir ${cacheDir}`);
  }
  const digest = verifyTarballSha256(cachePath, spec.sha256, `C.le. Core ${spec.version}`);
  return {path: path.resolve(cachePath), sha: digest.slice(0, 12), digest, version: spec.version};
}

export function ensureCleCoreControlUi(cleTarball, {extractNpmTarball, isValidControlUi}) {
  const cacheRoot = process.env.PINKIE_REAL_OPENCLAW_CACHE
    || path.join(os.tmpdir(), 'pinkie-real-ui-cache', `cle-core-${cleTarball.sha}`);
  const marker = '.pinkie-core-sha256';
  const validCache = dir => {
    if (!isValidControlUi(dir, cleTarball.version)) return false;
    if (!cleTarball.digest) return true;
    try {
      return fs.readFileSync(path.join(dir, marker), 'utf8').trim() === cleTarball.digest;
    } catch { return false; }
  };
  if (validCache(cacheRoot)) return cacheRoot;
  fs.mkdirSync(path.dirname(cacheRoot), {recursive: true});
  const stageRoot = fs.mkdtempSync(path.join(path.dirname(cacheRoot), `cle-core-${cleTarball.sha}-stage-`));
  const extractDir = path.join(stageRoot, 'extracted');
  fs.mkdirSync(extractDir, {recursive: true});
  try {
    extractNpmTarball(cleTarball.path, extractDir, {include: ['package.json', 'dist/control-ui', 'pinkie-patches.json']});
    if (!isValidControlUi(extractDir, cleTarball.version)) {
      throw new Error(`Extracted C.le. core tarball ${cleTarball.path} is missing package.json or dist/control-ui/index.html`);
    }
    if (cleTarball.digest) fs.writeFileSync(path.join(extractDir, marker), `${cleTarball.digest}\n`);
    try {
      fs.renameSync(extractDir, cacheRoot);
    } catch {
      if (!validCache(cacheRoot)) {
        fs.rmSync(cacheRoot, {recursive: true, force: true});
        fs.cpSync(extractDir, cacheRoot, {recursive: true});
      }
    }
    return cacheRoot;
  } finally {
    fs.rmSync(stageRoot, {recursive: true, force: true});
  }
}
