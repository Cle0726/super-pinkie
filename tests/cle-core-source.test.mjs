import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {resolveCleCoreTarball, ensureCleCoreControlUi} from './visual/lib/cle-core-source.mjs';

function fixture(t) {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-cle-source-'));
  t.after(() => fs.rmSync(repoRoot, {recursive: true, force: true}));
  const cacheDir = path.join(repoRoot, 'cache');
  fs.mkdirSync(cacheDir);
  const version = '2027.1.8';
  const asset = `cle-core-v${version}.tgz`;
  const payload = Buffer.from('synthetic official archive identity fixture');
  const digest = crypto.createHash('sha256').update(payload).digest('hex');
  fs.writeFileSync(path.join(repoRoot, 'core-manifest.json'), JSON.stringify({
    default: 'cle', node: '24.20.0', cle: {version, asset,
      url: `https://github.com/Cle0726/cle-core/releases/download/cle-core-v${version}/${asset}`, sha256: digest},
  }));
  const tarball = path.join(cacheDir, asset);
  fs.writeFileSync(tarball, payload);
  return {repoRoot, tarball, digest, version, env: {PINKIE_CORE_CACHE_DIR: cacheDir}};
}

test('no override uses only the default manifest-selected archive and checks its full SHA-256', t => {
  const f = fixture(t);
  const {tarball, digest, version} = f;
  const expected = {path: tarball, sha: digest.slice(0, 12), digest, version};
  assert.deepEqual(resolveCleCoreTarball(f), expected);
  assert.deepEqual(resolveCleCoreTarball({...f, env: {...f.env, PINKIE_CORE: 'cle'}}), expected);
  assert.throws(() => resolveCleCoreTarball({...f, env: {...f.env, PINKIE_CORE: 'openclaw'}}), /Unsupported PINKIE_CORE/);
  fs.appendFileSync(tarball, 'tampered');
  assert.throws(() => resolveCleCoreTarball(f), /SHA-256 mismatch/);
  fs.rmSync(tarball);
  assert.throws(() => resolveCleCoreTarball(f), /Verified C\.le\. Core cache missing/);
});

test('explicit local legacy fixture override is preserved without silently selecting another file', t => {
  const f = fixture(t);
  const selected = resolveCleCoreTarball({...f, env: {...f.env, PINKIE_CLE_CORE_TARBALL: f.tarball}});
  assert.deepEqual(selected, {path: f.tarball, sha: f.digest.slice(0, 12)});
  assert.throws(() => resolveCleCoreTarball({...f, env: {...f.env, PINKIE_CLE_CORE_TARBALL: `${f.tarball}.missing`}}), /does not exist/);
});

test('manifest extraction ignores a stale cache with matching version but wrong archive digest', t => {
  const f = fixture(t);
  const selected = resolveCleCoreTarball(f);
  const cache = path.join(f.repoRoot, 'extracted');
  fs.mkdirSync(cache);
  fs.writeFileSync(path.join(cache, 'version'), f.version);
  fs.writeFileSync(path.join(cache, '.pinkie-core-sha256'), 'wrong');
  const previous = process.env.PINKIE_REAL_OPENCLAW_CACHE;
  process.env.PINKIE_REAL_OPENCLAW_CACHE = cache;
  t.after(() => { if (previous === undefined) delete process.env.PINKIE_REAL_OPENCLAW_CACHE; else process.env.PINKIE_REAL_OPENCLAW_CACHE = previous; });
  let extracts = 0;
  const services = {
    extractNpmTarball(tarball, out) { assert.equal(tarball, f.tarball); extracts++; fs.writeFileSync(path.join(out, 'version'), f.version); },
    isValidControlUi(dir, version) { try { return fs.readFileSync(path.join(dir, 'version'), 'utf8') === version; } catch { return false; } },
  };
  assert.equal(ensureCleCoreControlUi(selected, services), cache);
  assert.equal(fs.readFileSync(path.join(cache, '.pinkie-core-sha256'), 'utf8').trim(), f.digest);
  assert.equal(extracts, 1);
  assert.equal(ensureCleCoreControlUi(selected, services), cache);
  assert.equal(extracts, 1, 'verified extraction is reused');
});
