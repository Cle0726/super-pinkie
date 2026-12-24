// Exercise a copy of the generator, never the checked-in prompt bank or retired injection.
// The actual native bank is compared sentence-for-sentence by metre-skin-cat.test.cjs.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'metre 示例 50% #1-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const script = path.join(root, 'tools/metre/build-prompts.mjs');
  const ref = path.join(root, 'briefs/metre-mode-1113/ref');
  const bank = path.join(ref, 'metre-prompts.json');
  const js = path.join(root, 'ui/injections/laolao-metre-prompts.js');
  for (const dir of [path.dirname(script), ref, path.dirname(js)]) fs.mkdirSync(dir, {recursive: true});
  fs.copyFileSync(new URL('../tools/metre/build-prompts.mjs', import.meta.url), script);
  fs.writeFileSync(bank, '{"categories":[]}');
  fs.writeFileSync(path.join(ref, 'metre-prompts-demo-user.txt'), '@demo|示例|Demo\n默认‘输入’。\n');
  return {root, script, bank, js};
}

for (const mode of ['default', 'explicit']) {
  test(`Metre prompt CLI updates the JSON without recreating retired JS in a special path (${mode})`, t => {
    const {root, script, bank, js} = fixture(t);
    const args = [script];
    if (mode === 'explicit') {
      const input = '另一份 #2%.txt';
      fs.writeFileSync(path.join(root, input), '@demo|示例|Demo\n指定‘输入’。\n');
      args.push(input);
    }
    const run = spawnSync(process.execPath, args, {cwd: root, encoding: 'utf8', timeout: 10000});
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), '1 类，1 句');
    const data = JSON.parse(fs.readFileSync(bank, 'utf8'));
    const sentence = mode === 'explicit' ? '指定‘[[输入]]’。' : '默认‘[[输入]]’。';
    assert.deepEqual(data.categories, [{id: 'demo', zh: '示例', en: 'Demo', note: '', user: [sentence], fable: []}]);
    assert.equal(fs.existsSync(js), false, 'the retired Product injection stays absent');
  });
}

test('importing the Metre prompt helpers does not modify the prompt bank or regenerate the retired injection', async t => {
  const {script, bank, js} = fixture(t);
  const {parseUserText} = await import(pathToFileURL(script).href);
  assert.equal(typeof parseUserText, 'function');
  assert.equal(fs.readFileSync(bank, 'utf8'), '{"categories":[]}');
  assert.equal(fs.existsSync(js), false);
});
