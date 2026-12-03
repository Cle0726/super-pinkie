// K2 dual-core manifest, SHA-256 verification, and build/install contract tests.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_REPO_ROOT,
  fetchCleCoreTarball,
  loadCoreManifest,
  resolveCoreSelection,
  sha256File,
  verifyTarballSha256,
} from '../tools/core/manifest.mjs';
import { buildInstallLock, envWithoutTokens, installLockedTarball } from '../tools/core/locked-install.mjs';
import { compareCores } from '../tools/core/verify-equivalence.mjs';

const read = (rel) => fs.readFileSync(path.join(DEFAULT_REPO_ROOT, rel), 'utf8');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

// K3: a valid pinkie-patches.json as shipped by c.4+ (two migrated patches).
const validManifest = () => ({
  schema: 1,
  patches: [
    { name: 'apply-a', file: 'patch/apply-a.mjs', sha256: sha('a') },
    { name: 'apply-b', file: 'patch/apply-b.mjs', sha256: sha('b') },
  ],
});

// K3: build a fake core prefix. `manifest === undefined` omits pinkie-patches.json,
// `manifest === null` also omits it (callers use undefined for "missing").
function makeCore(prefix, options = {}) {
  const {
    body = 'same', chunk = 'index-AAAA.js', hoist = false, leftVersion = '1.0.0',
    main = 'dist/run.js', skipAi = false, emptyAi = false, skipEntry = false, skipDist = false,
    pkgVersion = '1.0.0', aiVersion = pkgVersion, dependencies,
    manifest,
  } = options;
  const root = path.join(prefix, 'node_modules/openclaw');
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const pkg = { name: 'openclaw', version: pkgVersion, main };
  if (dependencies !== undefined) pkg.dependencies = dependencies;
  write(path.join(root, 'package.json'), JSON.stringify(pkg));
  if (!skipEntry) write(path.join(root, 'openclaw.mjs'), 'export {};\n');
  if (!skipDist) {
    write(path.join(root, 'dist/run.js'), body);
    write(path.join(root, 'dist/control-ui/assets', chunk), 'ui');
  }
  if (!skipAi) {
    write(path.join(root, 'node_modules/@openclaw/ai/package.json'), JSON.stringify({ version: aiVersion }));
    write(path.join(root, 'node_modules/@openclaw/ai/dist/index.mjs'), emptyAi ? '' : 'ai');
  }
  write(path.join(hoist ? prefix : root, 'node_modules/left/package.json'), JSON.stringify({ version: leftVersion }));
  if (manifest !== undefined) write(path.join(root, 'pinkie-patches.json'), JSON.stringify(manifest));
  return prefix;
}

test('core-manifest.json defaults to cle, keeps openclaw as fallback, and stays synced with legacy runtime-manifest.json', () => {
  const manifest = loadCoreManifest(DEFAULT_REPO_ROOT);
  const legacy = JSON.parse(read('desktop/windows/runtime-manifest.json'));
  assert.equal(manifest.default, 'cle');
  assert.ok(manifest.openclaw && typeof manifest.openclaw === 'object', 'openclaw entry must stay as the fallback core');
  assert.match(manifest.node, /^24\./);
  assert.equal(manifest.openclaw.version, '2026.7.1-2');
  assert.equal(legacy.node, manifest.node);
  assert.equal(legacy.openclaw, manifest.openclaw.version);
  assert.match(manifest.cle.version, /^(?:2026\.7\.1-2-c\.\d+|\d{4}\.\d+\.\d+(?:-c\.\d+)?)$/);
  assert.match(manifest.cle.url, /^https:\/\/github\.com\/Cle0726\/cle-core\/releases\/download\//);
  assert.match(manifest.cle.sha256, /^[0-9a-f]{64}$/);
});

test('resolveCoreSelection defaults to manifest.default and honors PINKIE_CORE=openclaw|cle', () => {
  const manifest = loadCoreManifest(DEFAULT_REPO_ROOT);
  const prevEnv = process.env.PINKIE_CORE;
  delete process.env.PINKIE_CORE;
  try {
    assert.equal(resolveCoreSelection(manifest, undefined).core, 'cle');
    assert.equal(resolveCoreSelection(manifest, '').core, 'cle');
    assert.equal(resolveCoreSelection(manifest, undefined).defaultCore, 'cle');
    assert.equal(resolveCoreSelection(manifest, 'openclaw').core, 'openclaw');
    assert.equal(resolveCoreSelection(manifest, 'cle').core, 'cle');
    assert.equal(resolveCoreSelection(manifest, 'CLE').core, 'cle');
    assert.throws(() => resolveCoreSelection(manifest, 'unknown-core'), /Unsupported PINKIE_CORE/);
  } finally {
    if (prevEnv !== undefined) process.env.PINKIE_CORE = prevEnv;
  }
});

test('K2-2: SHA-256 verification succeeds on exact match and hard-fails on 1-char mismatch', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k2-sha-'));
  try {
    const fakeTarball = path.join(tmpDir, 'cle-core-v2026.7.1-2-c.1.tgz');
    fs.writeFileSync(fakeTarball, Buffer.from('synthetic-cle-core-tarball-payload-k2'));
    const realSha = sha256File(fakeTarball);
    assert.equal(realSha, crypto.createHash('sha256').update('synthetic-cle-core-tarball-payload-k2').digest('hex'));

    // Exact match passes
    assert.equal(verifyTarballSha256(fakeTarball, realSha), realSha);

    const fakeRepo = path.join(tmpDir, 'repo');
    fs.mkdirSync(fakeRepo, { recursive: true });
    const goodManifest = {
      default: 'openclaw',
      node: '24.20.0',
      openclaw: { version: '2026.7.1-2' },
      cle: {
        version: '2026.7.1-2-c.1',
        url: pathToFileURL(fakeTarball).href,
        sha256: realSha,
      },
    };
    fs.writeFileSync(path.join(fakeRepo, 'core-manifest.json'), JSON.stringify(goodManifest, null, 2));

    const okRes = await fetchCleCoreTarball({
      repoRoot: fakeRepo,
      cacheDir: path.join(tmpDir, 'cache'),
      localOverride: '',
      token: '',
    });
    assert.equal(okRes.sha256, realSha);

    // Flip ONE hex character in cle.sha256 -> must fail closed
    const flippedFirst = realSha[0] === '0' ? '1' : '0';
    const badSha = flippedFirst + realSha.slice(1);
    const badManifest = {
      ...goodManifest,
      cle: { ...goodManifest.cle, sha256: badSha },
    };
    fs.writeFileSync(path.join(fakeRepo, 'core-manifest.json'), JSON.stringify(badManifest, null, 2));

    await assert.rejects(
      () => fetchCleCoreTarball({
        repoRoot: fakeRepo,
        cacheDir: path.join(tmpDir, 'cache-bad'),
        localOverride: '',
        token: '',
      }),
      /SHA-256 mismatch/,
    );
    // Even with localOverride, SHA-256 mismatch MUST still be rejected
    await assert.rejects(
      () => fetchCleCoreTarball({
        repoRoot: fakeRepo,
        cacheDir: path.join(tmpDir, 'cache-bad-local'),
        localOverride: fakeTarball,
        token: '',
      }),
      /SHA-256 mismatch/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('K2-1: Windows/Mac build and install scripts read core-manifest.json and Mac build never reads host openclaw', () => {
  const buildWin = read('build-win.ps1');
  const buildMac = read('desktop/macos/build.sh');
  const installSh = read('install.sh');
  const installPs1 = read('install.ps1');
  const applyWin = read('installer/windows/apply-theme.ps1');
  const applyMac = read('installer/macos/apply-theme.sh');

  assert.match(buildWin, /core-manifest\.json/);
  assert.match(buildWin, /tools\\core\\manifest\.mjs/);
  assert.match(buildMac, /tools\/core\/manifest\.mjs/);
  assert.doesNotMatch(buildMac, /command -v openclaw/, 'desktop/macos/build.sh must never read host-installed OpenClaw');
  assert.match(installSh, /tools\/core\/manifest\.mjs/);
  assert.match(installPs1, /tools\\core\\manifest\.mjs/);
  assert.match(applyWin, /tools\\core\\manifest\.mjs/);
  assert.match(applyMac, /tools\/core\/manifest\.mjs/);
});

test('K2-7: CI defines the C.le. core job running with PINKIE_CORE=cle', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /cle-core-checks:/);
  assert.match(ci, /PINKIE_CORE:\s*cle/);
  assert.match(ci, /tools\/core\/manifest\.mjs/);
  assert.match(ci, /tests\/visual-baseline\.test\.mjs/);
});

test('cle install lock nests every dependency and swaps in the vendored @openclaw/ai', () => {
  const pkg = { name: 'openclaw', version: '1.0.0-2', dependencies: { left: '1.0.0', '@openclaw/ai': '1.0.0-2' } };
  const shrinkwrap = {
    version: '1.0.0-2',
    packages: {
      '': {},
      'node_modules/left': { version: '1.0.0', integrity: 'sha512-left', dependencies: { right: '2.0.0' } },
      'node_modules/right': { version: '2.0.5', os: ['darwin'], cpu: ['x64'] },
      'node_modules/@openclaw/ai': { version: '1.0.0-2', resolved: 'https://registry/ai.tgz', integrity: 'sha512-npm' },
    },
  };
  const core = { resolved: 'file:.cle-core/openclaw.tgz', integrity: 'sha512-core' };
  const ai = { resolved: 'file:.cle-core/openclaw-ai.tgz', integrity: 'sha512-own' };
  const { packages } = buildInstallLock({ pkg, shrinkwrap, core, ai }).lock;

  assert.equal(packages['node_modules/left'], undefined, 'dependencies must not be hoisted');
  assert.equal(packages['node_modules/openclaw/node_modules/left'].integrity, 'sha512-left');
  assert.equal(packages['node_modules/openclaw/node_modules/left'].dependencies.right, '2.0.5', 'the pin beats a conflicting exact range');
  assert.equal(packages['node_modules/openclaw/node_modules/@openclaw/ai'].integrity, 'sha512-own');
  assert.equal(packages['node_modules/openclaw/node_modules/@openclaw/ai'].resolved, ai.resolved);

  assert.deepEqual(packages['node_modules/openclaw/node_modules/right'], { version: '2.0.5' }, 'no platform filtering');
  assert.throws(() => buildInstallLock({ pkg: { ...pkg, version: '1.0.0' }, shrinkwrap, core, ai }), /does not match/);
  const escaping = { ...shrinkwrap, packages: { ...shrinkwrap.packages, 'node_modules/../../outside': {} } };
  assert.throws(() => buildInstallLock({ pkg, shrinkwrap: escaping, core, ai }), /invalid path/);
});

test('cle install refuses to empty a node_modules it does not own', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k2-prefix-'));
  try {
    fs.mkdirSync(path.join(tmp, 'node_modules', 'someone-elses-package'), { recursive: true });
    const runNpm = () => assert.fail('npm must not run');
    assert.throws(
      () => installLockedTarball({ tarball: 'unused', prefixDir: tmp, coreVersion: 'x', runNpm, registry: '' }),
      /not a dedicated core prefix/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('install scripts never receive repository tokens', () => {
  const env = envWithoutTokens({ CLE_CORE_TOKEN: 'a', GH_TOKEN: 'b', GITHUB_TOKEN: 'c', KEEP: 'd' });
  assert.deepEqual(env, { KEEP: 'd' });
});

test('equivalence check catches changed bytes, renamed chunks and hoisted dependencies', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k2-equal-'));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const make = (prefix, { body = 'same', chunk = 'index-AAAA.js', hoist = false } = {}) => {
    const root = path.join(prefix, 'node_modules/openclaw');
    write(path.join(root, 'package.json'), '{"name":"openclaw","version":"1.0.0"}');
    write(path.join(root, 'dist/run.js'), body);
    write(path.join(root, 'dist/control-ui/assets', chunk), 'ui');
    write(path.join(root, 'node_modules/@openclaw/ai/package.json'), '{"version":"1.0.0"}');
    write(path.join(root, 'node_modules/@openclaw/ai/dist/index.mjs'), 'ai');
    write(path.join(hoist ? prefix : root, 'node_modules/left/package.json'), '{"version":"1.0.0"}');
    return prefix;
  };
  try {
    const official = make(path.join(tmp, 'official'));
    const problems = (name, options) => compareCores(official, make(path.join(tmp, name), options)).problems.join('\n');
    assert.equal(problems('same'), '');
    assert.match(problems('bytes', { body: 'other' }), /changed dist\/run\.js/);
    assert.match(problems('chunk', { chunk: 'index-BBBB.js' }), /missing dist\/control-ui\/assets\/index-AAAA\.js/);
    assert.match(problems('hoisted', { hoist: true }), /dependency .*node_modules\/left/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('K3: --allow-migrated accepts a valid patch manifest with different dist bytes and chunk names', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k3-migrated-'));
  try {
    const official = makeCore(path.join(tmp, 'official'));
    const cle = makeCore(path.join(tmp, 'cle'), {
      body: 'k3-patched',
      chunk: 'index-BBBB.js',
      manifest: validManifest(),
    });
    const result = compareCores(official, cle, { allowMigrated: true });
    assert.deepEqual(result.problems, []);
    assert.equal(result.mode, 'k3-migrated');
    assert.equal(result.migratedPatches, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('K3: --allow-migrated still fails without a valid pinkie-patches.json (fail closed)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k3-manifest-'));
  try {
    const official = makeCore(path.join(tmp, 'official'));
    const cases = {
      missing: undefined,
      badSchema: { schema: 2, patches: [{ name: 'apply-a', file: 'patch/apply-a.mjs', sha256: sha('x') }] },
      emptyPatches: { schema: 1, patches: [] },
      notArray: { schema: 1, patches: 'nope' },
      badSha: { schema: 1, patches: [{ name: 'apply-a', file: 'patch/apply-a.mjs', sha256: 'abc123' }] },
      upperSha: { schema: 1, patches: [{ name: 'apply-a', file: 'patch/apply-a.mjs', sha256: sha('x').toUpperCase() }] },
      missingName: { schema: 1, patches: [{ file: 'patch/apply-a.mjs', sha256: sha('x') }] },
      missingFile: { schema: 1, patches: [{ name: 'apply-a', sha256: sha('x') }] },
    };
    for (const [label, manifest] of Object.entries(cases)) {
      const cle = makeCore(path.join(tmp, label), { body: 'k3-patched', manifest });
      const result = compareCores(official, cle, { allowMigrated: true });
      assert.ok(result.problems.some((p) => /pinkie-patches\.json/.test(p)), `${label}: expected a manifest problem, got ${result.problems.join('; ')}`);
      assert.equal(result.migratedPatches, 0, `${label}: invalid manifest must not unlock migrated mode`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('K3: --allow-migrated still enforces dependencies, package fields and the vendored @openclaw/ai payload', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k3-contract-'));
  try {
    const official = makeCore(path.join(tmp, 'official'));
    const base = { body: 'k3-patched', manifest: validManifest() };
    const hoisted = makeCore(path.join(tmp, 'hoisted'), { ...base, hoist: true });
    assert.match(compareCores(official, hoisted, { allowMigrated: true }).problems.join('\n'), /dependency .*node_modules\/left/);

    const versioned = makeCore(path.join(tmp, 'versioned'), { ...base, leftVersion: '9.9.9' });
    assert.match(compareCores(official, versioned, { allowMigrated: true }).problems.join('\n'), /dependency .*node_modules\/left/);

    const contract = makeCore(path.join(tmp, 'contract'), { ...base, main: 'other.js' });
    assert.match(compareCores(official, contract, { allowMigrated: true }).problems.join('\n'), /package\.json: changed main/);

    const noAi = makeCore(path.join(tmp, 'no-ai'), { ...base, skipAi: true });
    assert.match(compareCores(official, noAi, { allowMigrated: true }).problems.join('\n'), /@openclaw\/ai: .*must exist/);

    const emptyAi = makeCore(path.join(tmp, 'empty-ai'), { ...base, emptyAi: true });
    assert.match(compareCores(official, emptyAi, { allowMigrated: true }).problems.join('\n'), /@openclaw\/ai: .*must exist and be non-empty/);

    const noEntry = makeCore(path.join(tmp, 'no-entry'), { ...base, skipEntry: true });
    assert.match(compareCores(official, noEntry, { allowMigrated: true }).problems.join('\n'), /openclaw\.mjs must exist and be non-empty/);

    const noDist = makeCore(path.join(tmp, 'no-dist'), { ...base, skipDist: true });
    assert.match(compareCores(official, noDist, { allowMigrated: true }).problems.join('\n'), /dist\/ must exist and be non-empty/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('K3: byte and chunk differences still fail without allowMigrated', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k3-strict-'));
  try {
    const official = makeCore(path.join(tmp, 'official'));
    const cle = makeCore(path.join(tmp, 'cle'), { body: 'k3-patched', chunk: 'index-BBBB.js', manifest: validManifest() });
    const problems = compareCores(official, cle).problems.join('\n');
    assert.match(problems, /changed dist\/run\.js/);
    assert.match(problems, /missing dist\/control-ui\/assets\/index-AAAA\.js/);
    assert.equal(compareCores(official, cle).mode, 'k2-byte');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('K3: the verify-equivalence CLI runs in migrated mode with --allow-migrated and fails closed without a manifest', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k3-cli-'));
  try {
    const official = makeCore(path.join(tmp, 'official'));
    const cle = makeCore(path.join(tmp, 'cle'), { body: 'k3-patched', chunk: 'index-BBBB.js', manifest: validManifest() });
    const cli = path.join(DEFAULT_REPO_ROOT, 'tools', 'core', 'verify-equivalence.mjs');
    const args = [cli, '--openclaw-prefix', official, '--cle-prefix', cle];

    const migrated = spawnSync(process.execPath, [...args, '--allow-migrated'], { encoding: 'utf8' });
    assert.equal(migrated.status, 0, migrated.stdout + migrated.stderr);
    assert.match(migrated.stdout, /mode=k3-migrated/);
    assert.match(migrated.stdout, /migratedPatches=2/);
    assert.match(migrated.stdout, /problems=0/);

    const strict = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.equal(strict.status, 1, 'without --allow-migrated the byte drift must fail');
    assert.match(strict.stdout, /mode=k2-byte/);
    assert.match(strict.stdout, /problems=[1-9]/);

    const noManifest = makeCore(path.join(tmp, 'no-manifest'), { body: 'k3-patched', chunk: 'index-BBBB.js' });
    const closed = spawnSync(process.execPath, [cli, '--openclaw-prefix', official, '--cle-prefix', noManifest, '--allow-migrated'], { encoding: 'utf8' });
    assert.equal(closed.status, 1, 'a missing manifest must fail closed');
    assert.match(closed.stdout, /pinkie-patches\.json: missing/);
    assert.match(closed.stdout, /migratedPatches=0/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('K2-7: the C.le. CI job fails closed and really compares the two cores', () => {
  const ci = read('.github/workflows/ci.yml');
  const job = ci.slice(ci.indexOf('cle-core-checks:'));
  assert.doesNotMatch(job, /skipping private|exit 0/);
  assert.match(job, /CLE_CORE_TOKEN is not configured[\s\S]{0,120}exit 1/);
  assert.equal(job.match(/verify-equivalence\.mjs/g).length, 2, 'compare before and after patches');
  assert.equal(
    job.match(/verify-equivalence\.mjs --openclaw-prefix "\$official" --cle-prefix "\$cle" --allow-migrated/g)?.length,
    2,
    'K3: both comparisons must run in migrated mode',
  );
  assert.match(
    job,
    /node tools\/cle\/patch-sync-table\.mjs --manifest "\$cle\/node_modules\/openclaw\/pinkie-patches\.json" --fail-on-pending/,
    'K3: the C.le. lane must fail on any pending patch',
  );
  assert.match(job, /install --core openclaw --prefix "\$official"/, 'OpenClaw fallback install stays');
  assert.match(job, /install --core cle --prefix "\$cle"/, 'C.le. install stays');
  assert.match(job, /verify-cle-patches\.mjs --openclaw-root "\$cle\/node_modules\/openclaw"/, 'C.le. patch run stays');
});

test("Windows build keeps the build machine's real user folders out of core install, skin and patches", () => {
  const buildWin = read('build-win.ps1');
  const isolate = buildWin.indexOf('$isolatedHome = Join-Path $RepoRoot "build\\home"');
  const install = buildWin.indexOf('& $node $coreHelper install');
  const theme = buildWin.indexOf('& ".\\installer\\windows\\apply-theme.ps1"');
  const patch = buildWin.indexOf('from app.super_pinkie import apply_patch');
  const cleared = buildWin.indexOf('Remove-Item Env:PINKIE_SKIP_RUNTIME_PATCHES');
  const restore = buildWin.indexOf('Restore-BuildUserEnv\n', cleared);
  assert.ok(isolate > 0, 'isolated home is defined');
  assert.ok(isolate < install && install < theme && theme < patch && patch < restore, 'install, skin and patches run inside the isolated span');
  for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'OPENCLAW_HOME', 'OPENCLAW_STATE_DIR']) {
    assert.match(buildWin, new RegExp(`\\n    ${name} = Join-Path \\$isolatedHome `));
  }
  assert.match(buildWin, /\ntrap \{ if \(\$savedUserEnv\) \{ foreach \(\$name in @\(\$savedUserEnv\.Keys\)\) \{ \[Environment\]::SetEnvironmentVariable\(/, 'a failed build still restores the caller environment');
});

test("macOS build keeps the build machine's real user folders out of core install, Cua staging, skin and patches", () => {
  const buildMac = read('desktop/macos/build.sh');
  const isolate = buildMac.indexOf('OPENCLAW_BUILD_HOME="$(mktemp -d "${TMPDIR:-/tmp}/super-pinkie-home.XXXXXX")"');
  const helper = buildMac.indexOf('run_with_isolated_home() {');
  const install = buildMac.indexOf('run_with_isolated_home env PATH="$(dirname "$NODE_BIN"):$PATH"');
  const pack = buildMac.indexOf('archive="$(run_with_isolated_home "$NODE_BIN" "$NPM_ROOT/bin/npm-cli.js" pack');
  const theme = buildMac.indexOf('/bin/bash "$REPO_ROOT/installer/macos/apply-theme.sh"');
  const managedSkills = buildMac.indexOf('run_with_isolated_home env OPENCLAW_ROOT="$RUNTIME_ROOT/openclaw"');
  assert.ok(isolate > 0 && helper > isolate, 'isolated home and helper are defined');
  assert.ok(helper < install && install < pack && pack < theme && theme < managedSkills, 'core install, Cua pack, apply-theme, and managed-skills patch run after helper definition');
  for (const name of ['HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'OPENCLAW_HOME', 'OPENCLAW_STATE_DIR', 'PINKIE_STATE_ROOT']) {
    assert.match(buildMac, new RegExp(`\\b${name}="\\$OPENCLAW_BUILD_HOME/`));
  }
  assert.match(buildMac, /npm_config_userconfig="\$BUILD_NPM_USERCONFIG"/, 'preserves host .npmrc when present');
  assert.match(buildMac, /run_with_isolated_home env \\\n[\s\S]{0,400}\/bin\/bash "\$REPO_ROOT\/installer\/macos\/apply-theme\.sh"/, 'apply-theme runs inside isolated home');
  assert.match(buildMac, /super-pinkie-home\.\*/, 'cleanup trap removes temporary build home');
});

test('core CLI helpers still execute when invoked through a symlinked directory (macOS /tmp -> /private/tmp)', () => {
  const realBase = fs.realpathSync(os.tmpdir());
  const tmp = fs.mkdtempSync(path.join(realBase, 'pinkie-k2-symlink-'));
  try {
    const linkDir = path.join(tmp, 'sym-tools');
    fs.symlinkSync(path.join(DEFAULT_REPO_ROOT, 'tools', 'core'), linkDir, 'junction');
    const infoRes = spawnSync(
      process.execPath,
      [path.join(linkDir, 'manifest.mjs'), 'field', 'core', '--root', DEFAULT_REPO_ROOT],
      { encoding: 'utf8', env: { ...process.env, PINKIE_CORE: '' } },
    );
    assert.equal(infoRes.status, 0, infoRes.stderr);
    assert.equal(infoRes.stdout, 'cle');

    const eqRes = spawnSync(
      process.execPath,
      [path.join(linkDir, 'verify-equivalence.mjs')],
      { encoding: 'utf8' },
    );
    assert.equal(eqRes.status, 2, 'verify-equivalence CLI must run and reject missing flags instead of silently exiting 0');
    assert.match(eqRes.stderr, /--openclaw-prefix <dir> is required/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('installLockedTarball resolves symlinked --prefix before npm ci (macOS $TMPDIR -> /private/var/folders)', () => {
  const realBase = fs.realpathSync(os.tmpdir());
  const tmp = fs.mkdtempSync(path.join(realBase, 'pinkie-k2-symprefix-'));
  try {
    // Build a minimal valid lock-installable tarball
    const pkgRoot = path.join(tmp, 'src', 'package');
    fs.mkdirSync(path.join(pkgRoot, 'cle-vendor'), { recursive: true });
    fs.writeFileSync(path.join(pkgRoot, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.7.1-2' }));
    fs.writeFileSync(path.join(pkgRoot, 'cle-vendor/openclaw-ai.tgz'), 'ai-bytes');
    fs.writeFileSync(
      path.join(pkgRoot, 'npm-shrinkwrap.json'),
      JSON.stringify({
        version: '2026.7.1-2',
        packages: { '': {}, 'node_modules/@openclaw/ai': { version: '2026.7.1-2' } },
      }),
    );
    const tgz = path.join(tmp, 'cle.tgz');
    // Relative names: GNU tar on Windows reads "C:" in absolute paths as a remote host.
    const tarRes = spawnSync('tar', ['-czf', '../cle.tgz', 'package'], { cwd: path.join(tmp, 'src'), encoding: 'utf8' });
    assert.equal(tarRes.status, 0, tarRes.stderr);

    const realTarget = path.join(tmp, 'real-prefix');
    fs.mkdirSync(realTarget, { recursive: true });
    const symlinkPrefix = path.join(tmp, 'symlink-prefix');
    fs.symlinkSync(realTarget, symlinkPrefix, 'junction');

    let capturedArgs = null;
    installLockedTarball({
      tarball: tgz,
      prefixDir: symlinkPrefix,
      coreVersion: '2026.7.1-2-c.3',
      registry: 'https://registry.example.test',
      runNpm: (args) => { capturedArgs = args; },
    });
    assert.ok(Array.isArray(capturedArgs), 'runNpm must be called');
    const prefixIdx = capturedArgs.indexOf('--prefix');
    assert.equal(capturedArgs[prefixIdx + 1], fs.realpathSync(realTarget), 'npm ci --prefix must receive realpath');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('K4 deferred install/build scripts use C.le. in user-visible messages without touching technical names', () => {
  for (const rel of ['install.ps1', 'install.sh', 'installer/windows/apply-theme.ps1']) {
    assert.doesNotMatch(read(rel), /CLE Kk/, `${rel} must not display legacy CLE Kk brand`);
  }
  assert.doesNotMatch(read('installer/windows/apply-theme.ps1'), /\.Replace\(['"]OpenClaw['"]/);
  const applyMacNonComments = read('installer/macos/apply-theme.sh')
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
  assert.doesNotMatch(applyMacNonComments, /CLE Kk/, 'apply-theme.sh user-visible output must use C.le.');
  assert.doesNotMatch(read('build-win.ps1'), /内置 OpenClaw 传输补丁失败/);
  assert.match(read('desktop/macos/build.sh'), /tools\/ui-parity\/sw_cache\.py/, 'macOS bundle ships sw_cache.py beside bundle.py');
  assert.match(
    read('installer/macos/apply-theme.sh'),
    /\[\[ -z "\$OPENCLAW_ROOT" && \( "\$SKIP_APP_BUNDLES" != "1" \|\| -n "\$\{PINKIE_APP_PATH:-\}" \) \]\]/,
    'apply-theme.sh never mutates /Applications unsealed when SKIP_APP_BUNDLES=1',
  );
  assert.match(
    read('installer/macos/apply-theme.sh'),
    /NFSHomeDirectory/,
    'apply-theme.sh skips host launchctl bootstrap when running inside an isolated HOME',
  );
});

test('installLockedTarball accepts graduated exact coreVersion (e.g. 2027.1.1) and rejects mismatched versions', () => {
  const realBase = fs.realpathSync(os.tmpdir());
  const tmp = fs.mkdtempSync(path.join(realBase, 'pinkie-v2027-locked-'));
  try {
    const pkgRoot = path.join(tmp, 'src', 'package');
    fs.mkdirSync(path.join(pkgRoot, 'cle-vendor'), { recursive: true });
    fs.writeFileSync(path.join(pkgRoot, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2027.1.1' }));
    fs.writeFileSync(path.join(pkgRoot, 'cle-vendor/openclaw-ai.tgz'), 'ai-bytes');
    fs.writeFileSync(
      path.join(pkgRoot, 'npm-shrinkwrap.json'),
      JSON.stringify({
        version: '2027.1.1',
        packages: { '': {}, 'node_modules/@openclaw/ai': { version: '2027.1.1' } },
      }),
    );
    const tgz = path.join(tmp, 'cle-2027.tgz');
    const tarRes = spawnSync('tar', ['-czf', '../cle-2027.tgz', 'package'], { cwd: path.join(tmp, 'src'), encoding: 'utf8' });
    assert.equal(tarRes.status, 0, tarRes.stderr);

    const exactTarget = path.join(tmp, 'exact-prefix');
    let exactCalled = false;
    installLockedTarball({
      tarball: tgz,
      prefixDir: exactTarget,
      coreVersion: '2027.1.1',
      registry: 'https://registry.example.test',
      runNpm: () => { exactCalled = true; },
    });
    assert.equal(exactCalled, true, 'exact graduated coreVersion 2027.1.1 must be accepted');

    const suffixedTarget = path.join(tmp, 'suffix-prefix');
    let suffixCalled = false;
    installLockedTarball({
      tarball: tgz,
      prefixDir: suffixedTarget,
      coreVersion: '2027.1.1-c.1',
      registry: 'https://registry.example.test',
      runNpm: () => { suffixCalled = true; },
    });
    assert.equal(suffixCalled, true, 'suffixed coreVersion 2027.1.1-c.1 must also be accepted');

    assert.throws(
      () => installLockedTarball({
        tarball: tgz,
        prefixDir: path.join(tmp, 'bad-prefix'),
        coreVersion: '2027.1.2',
        registry: 'https://registry.example.test',
        runNpm: () => assert.fail('npm must not run on version mismatch'),
      }),
      /base version must match/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify-equivalence --allow-migrated accepts graduated C.le. Core version series (2027.1.1) while keeping strict checks', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-v2027-eq-'));
  try {
    const official = makeCore(path.join(tmp, 'official'), {
      pkgVersion: '2026.7.1-2',
      dependencies: { '@openclaw/ai': '2026.7.1-2', left: '1.0.0' },
    });
    const graduated = makeCore(path.join(tmp, 'graduated'), {
      body: 'cle-2027-patched',
      chunk: 'index-2027.js',
      pkgVersion: '2027.1.1',
      aiVersion: '2027.1.1',
      dependencies: { '@openclaw/ai': '2027.1.1', left: '1.0.0' },
      manifest: validManifest(),
    });
    const ok = compareCores(official, graduated, { allowMigrated: true });
    assert.deepEqual(ok.problems, []);
    assert.equal(ok.mode, 'k3-migrated');

    // Without allowMigrated, version divergence must still fail strictly.
    const strict = compareCores(official, graduated, { allowMigrated: false });
    assert.match(strict.problems.join('\n'), /package\.json: changed version/);
    assert.match(strict.problems.join('\n'), /dependency node_modules\/openclaw/);

    // Mismatched @openclaw/ai version (not matching havePkg.version) must fail.
    const badAi = makeCore(path.join(tmp, 'bad-ai'), {
      body: 'cle-2027-patched',
      pkgVersion: '2027.1.1',
      aiVersion: '9.9.9',
      dependencies: { '@openclaw/ai': '9.9.9', left: '1.0.0' },
      manifest: validManifest(),
    });
    const badAiRes = compareCores(official, badAi, { allowMigrated: true });
    assert.match(badAiRes.problems.join('\n'), /@openclaw\/ai/);
    assert.match(badAiRes.problems.join('\n'), /package\.json: changed dependencies/);

    // Third-party dependency drift must still fail.
    const badDep = makeCore(path.join(tmp, 'bad-dep'), {
      body: 'cle-2027-patched',
      pkgVersion: '2027.1.1',
      aiVersion: '2027.1.1',
      leftVersion: '2.0.0',
      dependencies: { '@openclaw/ai': '2027.1.1', left: '2.0.0' },
      manifest: validManifest(),
    });
    const badDepRes = compareCores(official, badDep, { allowMigrated: true });
    assert.match(badDepRes.problems.join('\n'), /dependency .*node_modules\/left/);
    assert.match(badDepRes.problems.join('\n'), /package\.json: changed dependencies/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
