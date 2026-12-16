// C3 ★: the official capture is a fixed 5 + 1 by 3 run. verifyBaseline also
// supports custom subsets, so successful replay alone does not prove coverage.
// Reference tree: cb7931c30ef82b7ac591bec456bd0c2bb7ee048f (review/C3-diff.md).
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const tool = fileURLToPath(new URL('../tools/metre/inject-inventory.mjs', import.meta.url));
const archives = new URL('../briefs/metre-roles-1118/', import.meta.url);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = text => createHash('sha256').update(text, 'utf8').digest('hex');
const digest = value => hash(JSON.stringify(value));
const modes = ['learning', 'main', 'project', 'thinking', 'unrestricted'];
// Use the frozen R0 questions, not the collector's own exported defaults.
const questions = read(new URL('legacy-inject-baseline.json', archives)).prompts;

function checkEntry(name, entry) {
  assert.ok(entry && Array.isArray(entry.samples), name);
  assert.equal(entry.samples.length, 3, name);
  assert.ok(entry.workspace && typeof entry.workspace === 'object' && !Array.isArray(entry.workspace), name);
  for (const key of ['pinkie_session_start', 'pinkie_mode_ask']) assert.ok(Object.hasOwn(entry.toolSnapshots, key), name);
  assert.equal(entry.workspaceSha256, digest(entry.workspace), name);
  assert.equal(entry.toolSnapshotsSha256, digest(entry.toolSnapshots), name);
  const workspaceChars = Object.values(entry.workspace).reduce((n, size) => n + size, 0);
  for (const [i, prompt] of questions.entries()) {
    const sample = entry.samples[i];
    const label = name + ' #' + (i + 1);
    assert.equal(sample.index, i + 1, label);
    assert.equal(sample.prompt, prompt, label);
    assert.match(sample.text, /\S/u, label);
    assert.equal(sample.sha256, hash(sample.text), label);
    assert.equal(sample.workspaceChars, workspaceChars, label);
    assert.ok(Number.isSafeInteger(sample.pluginChars) && sample.pluginChars > 0, label);
    assert.equal(sample.total, workspaceChars + sample.pluginChars, label);
  }
}

function checkCapture(data, legacy = false) {
  assert.equal(questions.length, 3);
  assert.equal(new Set(questions).size, 3);
  assert.deepEqual(data.prompts, questions);
  assert.deepEqual(Object.keys(data.modes).sort(), modes);
  assert.equal(data.overallSha256, digest(data.modes));
  assert.equal(data.metreToolsBeforeSha256, digest(data.metreToolsBefore));
  for (const mode of modes) checkEntry(mode, data.modes[mode]);
  if (legacy && !Object.hasOwn(data, 'metre')) {
    assert.ok(!Object.hasOwn(data, 'metreSha256'));
    return;
  }
  checkEntry('metre', data.metre);
  assert.equal(data.metreSha256, digest(data.metre));
  assert.deepEqual(data.metreToolsBefore, data.metre.toolSnapshots);
}

test('C3: previous archive formats still account for all 15 legacy samples', () => {
  for (const file of ['legacy-inject-baseline.json', 'main-inject-baseline-99c3716a.json', 'main-inject-baseline.json']) {
    checkCapture(read(new URL(file, archives)), true);
  }
});

test('C3: default CLI capture and strict replay cover all 18 distinct mode/prompt pairs', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cle-c3-evidence-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const plugin = path.join(dir, 'services', 'mode-architecture');
  fs.mkdirSync(plugin, {recursive: true});
  fs.writeFileSync(path.join(plugin, 'index.mjs'), `export default {register(api) {
    api.on('before_prompt_build', ({prompt}, {agentId}) => ({prependSystemContext: agentId + ': ' + prompt}));
  }};`);
  const env = {
    HOME: dir, USERPROFILE: dir, TMPDIR: dir, TEMP: dir, TMP: dir,
    PINKIE_INVENTORY_SOURCE_ROOT: dir, OPENCLAW_STATE_DIR: path.join(dir, '.openclaw'),
  };
  function run(...args) {
    const result = spawnSync(process.execPath, [tool, ...args], {cwd: dir, env, encoding: 'utf8', timeout: 30000});
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  }
  const file = path.join(dir, 'inventory.json');
  const saved = run('--save-baseline', file);
  const data = read(file);
  checkCapture(data);
  assert.equal(saved.overallSha256, data.overallSha256);
  for (const [mode, entry] of Object.entries({...data.modes, metre: data.metre})) {
    assert.deepEqual(entry.samples.map(s => s.text), questions.map(q => mode + ': ' + q));
  }
  const replay = run('--verify-baseline', file, '--require-metre');
  assert.equal(replay.ok, true);
  assert.equal(replay.metreChecked, true);
  assert.deepEqual(replay.diffs, []);
  assert.equal(replay.expectedOverall, data.overallSha256);
  assert.equal(replay.actualOverall, data.overallSha256);
});

const pinned = process.env.PINKIE_METRE_MAIN_BASELINE;
test('C3: supplied CI inventory contains complete, internally consistent evidence', {
  skip: !pinned && 'no CI reference capture supplied',
}, () => checkCapture(read(pinned)));
