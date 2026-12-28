const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
test('macOS CI type-checks the same native Swift sources as the macOS build', () => {
  const build = fs.readFileSync(path.join(root, 'desktop/macos/build.sh'), 'utf8');
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  const buildSources = [...build.matchAll(/"\$NATIVE_SOURCE_DIR\/([^"\n]+\.swift)"/g)].map(m => m[1]);
  const ciSources = [...workflow.matchAll(/"\$src\/([^"\n]+\.swift)"/g)].map(m => m[1]);
  assert.ok(buildSources.includes('Launcher.swift'), 'must inspect the actual build source list');
  assert.ok(buildSources.includes('ChatGPTBackgroundWorker.swift'), 'worker must be part of the actual build');
  for (const source of buildSources) assert.ok(ciSources.includes(source), `macOS CI omits ${source}`);
});

test('macOS bundle gate runs after verified Core fetch and Chromium dependency setup', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  const job = workflow.split('\n  macos-check:\n')[1].split(/\n  [\w-]+:\n/)[0];
  const fetch = job.indexOf('name: Download C.le. core tarball (SHA-256)');
  const install = job.indexOf('name: Install WebKit regression dependencies');
  const verify = job.indexOf('name: Verify self-contained bundle contract');
  assert.ok(fetch >= 0 && fetch < install && install < verify);
  const fetchStep = job.slice(fetch, install);
  assert.match(fetchStep, /node tools\/core\/manifest\.mjs fetch-cle --cache-dir "\$RUNNER_TEMP\/core-cache"/);
  assert.match(fetchStep, /PINKIE_CLE_CORE_TARBALL=\$tgz/);
  const installStep = job.slice(install, verify);
  assert.match(installStep, /playwright" install webkit chromium-headless-shell/);
  assert.match(installStep, /NODE_PATH=\$deps\/node_modules/);
});

test('macos-check honors PINKIE_MAC_RUNS_ON with hosted macos-15 fallback', () => {
  const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  const ciJob = ci.split('\n  macos-check:\n')[1].split(/\n  [\w-]+:\n/)[0];
  assert.match(ciJob, /^\s+runs-on:\s*\$\{\{\s*vars\.PINKIE_MAC_RUNS_ON\s*\|\|\s*'macos-15'\s*\}\}\s*$/m);

  // macos-webkit.yml intentionally stays on hosted macos-15: on headless macOS 26
  // self-hosted runners, WebKit native screenshots return 0 bytes and screencast
  // frames do not arrive, and the 16-file WebKit suite is >3x slower than macos-15.
  const webkit = fs.readFileSync(path.join(root, '.github/workflows/macos-webkit.yml'), 'utf8');
  assert.match(webkit, /^\s+runs-on:\s*macos-15\s*$/m);
});
