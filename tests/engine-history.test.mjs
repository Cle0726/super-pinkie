import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EngineHistory} from '../services/mode-architecture/engine-history.mjs';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-history-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
}
test('history persists sanitized messages and emits unified events, never tools', t => {
  const root = setup(t), events = createThreadEventStore();
  const h = new EngineHistory(root, {events});
  h.append('one', 'user', 'task sk-' + 'a'.repeat(20));
  h.append('one', 'assistant_final', 'answer');
  assert.throws(() => h.append('one', 'tool', 'raw tool output'));
  const rows = new EngineHistory(root).read('one');
  assert.equal(rows.length, 2);
  assert.match(rows[0].text, /\[已隐去\]/);
  assert.equal(rows[1].text, 'answer');
  assert.deepEqual(events.replayAfter('one').events.map(e => e.kind), ['message.user', 'message.assistant_final']);
});
test('history retains first task and latest 40 turns under 256 KiB', t => {
  const root = setup(t), h = new EngineHistory(root);
  for (let i = 0; i < 50; i++) { h.append('one', 'user', 'task ' + i + ' ' + 'x'.repeat(4000)); h.append('one', 'assistant_final', 'answer ' + i + ' ' + 'y'.repeat(4000)); }
  const rows = h.read('one');
  assert.match(rows[0].text, /^task 0 /);
  assert.match(rows.at(-1).text, /^answer 49 /);
  assert.ok(fs.statSync(h.file('one')).size <= 256 * 1024);
  assert.ok(rows.filter(r => r.kind === 'user').length <= 41);
});
test('startup cleanup removes only stale history', t => {
  const root = setup(t), h = new EngineHistory(root);
  h.append('old', 'user', 'old'); h.append('new', 'user', 'new');
  const old = new Date(Date.now() - 31 * 86400000); fs.utimesSync(h.file('old'), old, old);
  new EngineHistory(root).cleanup();
  assert.equal(fs.existsSync(h.file('old')), false); assert.equal(h.read('new').length, 1);
});
