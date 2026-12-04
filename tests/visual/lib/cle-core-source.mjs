import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function resolveCleCoreTarball() {
  const raw = String(process.env.PINKIE_CLE_CORE_TARBALL || '').trim();
  if (!raw) return null;
  const resolved = path.resolve(raw);
  if (!fs.existsSync(resolved)) {
    throw new Error(`PINKIE_CLE_CORE_TARBALL does not exist: ${resolved}`);
  }
  const sha = crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex').slice(0, 12);
  return {path: resolved, sha};
}

export function ensureCleCoreControlUi(cleTarball, {extractNpmTarball, isValidControlUi}) {
  const cacheRoot = process.env.PINKIE_REAL_OPENCLAW_CACHE
    || path.join(os.tmpdir(), 'pinkie-real-ui-cache', `cle-core-${cleTarball.sha}`);
  if (isValidControlUi(cacheRoot)) return cacheRoot;
  fs.mkdirSync(path.dirname(cacheRoot), {recursive: true});
  const stageRoot = fs.mkdtempSync(path.join(path.dirname(cacheRoot), `cle-core-${cleTarball.sha}-stage-`));
  const extractDir = path.join(stageRoot, 'extracted');
  fs.mkdirSync(extractDir, {recursive: true});
  try {
    extractNpmTarball(cleTarball.path, extractDir, {include: ['package.json', 'dist/control-ui', 'pinkie-patches.json']});
    if (!isValidControlUi(extractDir)) {
      throw new Error(`Extracted C.le. core tarball ${cleTarball.path} is missing package.json or dist/control-ui/index.html`);
    }
    try {
      fs.renameSync(extractDir, cacheRoot);
    } catch {
      if (!isValidControlUi(cacheRoot)) {
        fs.rmSync(cacheRoot, {recursive: true, force: true});
        fs.cpSync(extractDir, cacheRoot, {recursive: true});
      }
    }
    return cacheRoot;
  } finally {
    fs.rmSync(stageRoot, {recursive: true, force: true});
  }
}
