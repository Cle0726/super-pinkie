import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createWatches} from '../services/mode-architecture/watch-changes.mjs';
import {createBriefing} from '../services/mode-architecture/phone-briefing.mjs';
import {createTodos} from '../services/mode-architecture/phone-todos.mjs';

test('idle gateway has no empty reminder or watch polls, schedules restart on demand', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pinkie-idle-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  let time = new Date(2027, 0, 1, 10).getTime();
  const now = () => time;
  const intervals = new Set();
  t.mock.method(globalThis, 'setInterval', fn => {
    const token = {fn, unref() {}};
    intervals.add(token);
    return token;
  });
  t.mock.method(globalThis, 'clearInterval', token => intervals.delete(token));

  const briefing = createBriefing({file: join(dir, 'briefing'), now});
  const watches = createWatches({file: join(dir, 'watches'), now, probe: async () => ({tree: []})});
  const file = join(dir, 'todos');
  const reminders = [];
  const todos = createTodos({file, now, remind: card => reminders.push(card)});
  for (const service of [briefing, watches, todos]) service.start();
  assert.equal(intervals.size, 0);
  briefing.set({enabled: true});
  briefing.start();
  assert.equal(intervals.size, 1);
  briefing.set({enabled: false});
  assert.equal(intervals.size, 0);

  const session = 'agent:main:main';
  const task = {app: 'test', then: 'notify', hours: 1};
  await watches.add(task, session);
  assert.equal(intervals.size, 1);
  watches.remove('all', session);
  assert.equal(intervals.size, 0);
  await watches.add(task, session);
  time += 3600_001;
  await watches.tick();
  assert.equal(intervals.size, 0);

  todos.add({title: 'no reminder'});
  assert.equal(intervals.size, 0);
  todos.add({title: 'ring once', remind: ['2027-01-01 12:00']});
  assert.equal(intervals.size, 1);
  todos.stop();
  assert.equal(intervals.size, 0);
  const restored = createTodos({file, now, remind: card => reminders.push(card)});
  restored.start();
  assert.equal(intervals.size, 1);
  time += 3600_000;
  restored.tick();
  assert.equal(reminders.length, 1);
  assert.equal(intervals.size, 0);
  restored.stop();
  restored.add({title: 'after stop', remind: ['2027-01-01 14:00']});
  assert.equal(intervals.size, 0);
});
