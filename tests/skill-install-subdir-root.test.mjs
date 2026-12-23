import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';

function fixture(t, skillDirs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-subdir-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const source = path.join(root, 'repository');
  const stateDir = path.join(root, 'state');
  const tempRoot = path.join(root, 'previews');
  const git = (args) => execFileSync('git', args, {stdio: 'pipe'});
  fs.mkdirSync(source);
  git(['-C', source, 'init', '-b', 'main']);
  fs.writeFileSync(path.join(source, 'outside.txt'), 'repository root only');
  for (const [dir, name] of skillDirs) {
    const folder = path.join(source, dir);
    fs.mkdirSync(folder, {recursive: true});
    fs.writeFileSync(path.join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: a synthetic skill\n---\n${name}\n`);
    fs.writeFileSync(path.join(folder, 'inside.txt'), name);
  }
  git(['-C', source, 'add', '.']);
  git(['-C', source, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture']);
  const handlers = new Map();
  registerRichRuntime({
    registerGatewayMethod: (name, fn) => handlers.set(name, fn),
    registerTool() {}, on() {}, registerHttpRoute() {},
    runtime: {state: {resolveStateDir: () => stateDir}, config: {current: () => ({})}},
  }, {
    stateDir, tempRoot,
    // Replace only the network origin. Real clone and sparse-checkout still run.
    clone: args => git(args.map(arg => arg === 'https://github.com/synthetic/demo'
      ? pathToFileURL(source).href : arg)),
  });
  const call = (method, params) => new Promise(resolve => handlers.get('pinkie.skills.' + method)({
    params, respond: (ok, value, error) => resolve({ok, value, error}),
  }));
  return {stateDir, tempRoot, call};
}

for (const [label, subdir, skillDir, name, relativeDir] of [
  ['subdirectory root skill', '/tree/main/packages/skill', 'packages/skill', 'scoped-root', '.'],
  ['nested skill inside a scoped tree', '/tree/main/packages', 'packages/skill', 'scoped-nested', 'skill'],
  ['repository root skill', '', '.', 'repo-root', '.'],
]) {
  test('install copies only the previewed skill: ' + label, async t => {
    const f = fixture(t, [[skillDir, name]]);
    const p = await f.call('installPreview', {url: 'https://github.com/synthetic/demo' + subdir});
    assert.equal(p.ok, true, p.error?.message);
    assert.deepEqual(p.value.skills.map(s => [s.name, s.dir]), [[name, relativeDir]]);
    const r = await f.call('installConfirm', {token: p.value.token, skills: [{name, dir: relativeDir}]});
    assert.equal(r.ok, true, r.error?.message);
    assert.deepEqual(r.value.installed, [name]);
    const installed = path.join(f.stateDir, 'skills', name);
    assert.equal(fs.readFileSync(path.join(installed, 'inside.txt'), 'utf8'), name);
    assert.equal(fs.existsSync(path.join(installed, '.git')), false);
    assert.equal(fs.existsSync(path.join(installed, 'outside.txt')), !subdir);
    assert.deepEqual(fs.readdirSync(f.tempRoot), []);
  });
}
