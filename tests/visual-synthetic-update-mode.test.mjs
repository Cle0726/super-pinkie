import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {encodePng} from './visual/lib/png-diff.mjs';

// Run a private copy of the suite. The fake harness roots every write in this
// temp directory and never opens a browser, starts a listener or reads real PNGs.
function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-visual-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const suite = path.join(root, 'tests', 'probe.mjs');
  const lib = path.join(root, 'tests', 'visual', 'lib');
  const baseline = path.join(root, 'tests', 'visual', 'baseline');
  fs.mkdirSync(lib, {recursive: true});
  fs.copyFileSync(new URL('./visual-baseline.test.mjs', import.meta.url), suite);
  fs.copyFileSync(new URL('./visual/lib/png-diff.mjs', import.meta.url), path.join(lib, 'png-diff.mjs'));
  fs.writeFileSync(path.join(lib, 'harness.mjs'), `
    import fs from 'node:fs';
    import path from 'node:path';
    import {fileURLToPath} from 'node:url';
    import {encodePng} from './png-diff.mjs';
    export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
    export const VIEWPORT = {width: 1, height: 1};
    export const THEMES = ['day', 'night'];
    export const VISUAL_SCENES = Array.from({length: 12}, (_, i) => ({id: 'fake-' + i}));
    export function allBaselineNames() {
      return VISUAL_SCENES.flatMap(scene => THEMES.map(theme => scene.id + '-' + theme));
    }
    export function startVisualServer() {
      fs.writeFileSync(path.join(REPO_ROOT, 'started'), 'yes');
      return {close() {}};
    }
    export function launchVisualBrowser() { return {close() {}}; }
    export function captureScenePng() {
      return {png: encodePng(1, 1, Buffer.from([0, 0, 0, 255])), pageErrors: []};
    }
  `);
  function run(flags) {
    const env = {...process.env};
    for (const key of Object.keys(env)) {
      if (/^(?:CI$|GITHUB_ACTIONS$|NODE_TEST_CONTEXT$|PINKIE_VISUAL_)/i.test(key)) delete env[key];
    }
    const child = spawnSync(process.execPath, [suite], {
      cwd: root, encoding: 'utf8', timeout: 15000,
      env: {...env, PINKIE_VISUAL_COMPARE: '1', PINKIE_VISUAL_REPORT: '1', ...flags},
    });
    assert.ifError(child.error);
    return {status: child.status, log: child.stdout + child.stderr};
  }
  return {root, baseline, run};
}

for (const variable of ['CI', 'GITHUB_ACTIONS']) {
  test(`synthetic baseline update fails before capture or writes under ${variable}`, t => {
    const {root, baseline, run} = sandbox(t);
    const result = run({[variable]: 'true', PINKIE_VISUAL_UPDATE: '1'});
    assert.ok(!fs.existsSync(baseline), 'must not generate any baselines in CI');
    assert.ok(!fs.existsSync(path.join(root, 'started')), 'must reject before starting the harness');
    assert.equal(result.status, 1, result.log);
    assert.match(result.log, /PINKIE_VISUAL_UPDATE=1.*CI/);
  });
}

test('an accidental CI update cannot replace an existing reference image', t => {
  const {root, baseline, run} = sandbox(t);
  const seed = encodePng(1, 1, Buffer.from([255, 0, 0, 255]));
  fs.mkdirSync(baseline);
  const file = path.join(baseline, 'fake-0-day.png');
  fs.writeFileSync(file, seed);
  const result = run({CI: '1', GITHUB_ACTIONS: 'true', PINKIE_VISUAL_UPDATE: '1'});
  assert.deepEqual(fs.readFileSync(file), seed);
  assert.deepEqual(fs.readdirSync(baseline), ['fake-0-day.png']);
  assert.ok(!fs.existsSync(path.join(root, 'started')));
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /PINKIE_VISUAL_UPDATE=1.*CI/);
});

test('local update still works; ordinary CI compares matching and changed fixtures', t => {
  const {baseline, run} = sandbox(t);
  const local = run({PINKIE_VISUAL_UPDATE: '1'});
  assert.equal(local.status, 0, local.log);
  assert.equal(fs.readdirSync(baseline).length, 24);
  const same = run({CI: 'true'});
  assert.equal(same.status, 0, same.log);
  assert.match(same.log, /fake-11-night: 0\.0000%/);

  const file = path.join(baseline, 'fake-0-day.png');
  const changed = encodePng(1, 1, Buffer.from([255, 255, 255, 255]));
  fs.writeFileSync(file, changed);
  const different = run({GITHUB_ACTIONS: 'true', PINKIE_VISUAL_UPDATE: '0'});
  assert.equal(different.status, 1, different.log);
  assert.match(different.log, /fake-0-day exceeded visual threshold/);
  assert.deepEqual(fs.readFileSync(file), changed, 'comparison must not overwrite the input');
});
