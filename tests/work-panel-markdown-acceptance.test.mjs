import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const cli = fileURLToPath(new URL('../tools/work-panel/markdown-acceptance.mjs', import.meta.url));

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-acceptance-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const root = path.join(dir, 'staged UI');
  const out = path.join(dir, 'out');
  const assets = path.join(root, 'assets');
  fs.mkdirSync(assets, {recursive: true});
  function fail({args = [], input = root, entry = cli, channel} = {}) {
    const env = {...process.env, PINKIE_CONTROL_UI_ROOT: input, PINKIE_WORK_OUTPUT: out};
    if (input === null) delete env.PINKIE_CONTROL_UI_ROOT;
    if (channel) env.PINKIE_UI_CHANNEL = channel;
    else delete env.PINKIE_UI_CHANNEL;
    delete env.PINKIE_MARKDOWN_FIXTURE;
    const child = spawnSync(process.execPath, [entry, ...args],
      {cwd: dir, env, encoding: 'utf8', timeout: 15000});
    assert.ifError(child.error);
    assert.equal(child.status, 1, child.stdout + child.stderr);
    return child.stderr;
  }
  return {dir, out, assets, fail};
}

test('obsolete --patch is rejected before reading assets or creating output', t => {
  const {dir, out, fail} = fixture(t);
  assert.match(fail({args: ['--patch'], input: path.join(dir, 'absent')}), /--patch is no longer supported/);
  assert.ok(!fs.existsSync(out));
});

test('the Markdown probe requires a staged UI root, never an installed App', t => {
  const {out, fail} = fixture(t);
  assert.doesNotMatch(fs.readFileSync(cli, 'utf8'), /\/Applications\/|\/Users\/Admin\//);
  for (const input of [null, '   ']) {
    assert.match(fail({input}), /Set PINKIE_CONTROL_UI_ROOT/);
  }
  assert.ok(!fs.existsSync(out));
});

test('an unrecognized native module fails at the parser boundary before browser launch', t => {
  const {assets, fail} = fixture(t);
  fs.writeFileSync(path.join(assets, 'markdown-staged.js'), '// markdown-plain-text-fallback');
  assert.match(fail(), /Native Markdown parser boundary/);
});

test('the native module reaches the browser harness without the removed patch', t => {
  const {dir, out, assets, fail} = fixture(t);
  const file = path.join(assets, 'markdown-staged.js');
  const source = 'var md=new MD({html:!0,breaks:!0,linkify:!0}); // markdown-plain-text-fallback';
  fs.writeFileSync(file, source);
  // Use a private copy and stop at browser discovery. Never launch an installed browser in CI.
  const probe = path.join(dir, 'tools', 'work-panel', 'markdown-acceptance.mjs');
  const harness = path.join(dir, 'tools', 'study-desk', 'harness.mjs');
  for (const name of [probe, harness]) fs.mkdirSync(path.dirname(name), {recursive: true});
  fs.copyFileSync(cli, probe);
  fs.writeFileSync(harness, 'export function playwright(){ throw Error("fixture browser unavailable"); }');
  assert.match(fail({entry: probe, input: 'staged UI'}), /fixture browser unavailable/);
  const report = JSON.parse(fs.readFileSync(path.join(out, 'markdown-acceptance.json'), 'utf8'));
  assert.equal(report.status, 'failed');
  assert.equal(report.module, 'markdown-staged.js');
  assert.match(report.error, /fixture browser unavailable/);
  fs.writeFileSync(harness, `
    export function playwright() {
      return {chromium: {launch({channel}) { throw Error('selected browser: ' + channel); }}};
    }
  `);
  assert.match(fail({entry: probe}), /selected browser: chrome\b/);
  assert.match(fail({entry: probe, channel: 'chromium'}), /selected browser: chromium\b/);
  assert.equal(fs.readFileSync(file, 'utf8'), source);
});
