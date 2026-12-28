import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createTodos, createTodoTool, parseWhen, showWhen} from '../services/mode-architecture/phone-todos.mjs';
import {createBriefing} from '../services/mode-architecture/phone-briefing.mjs';
import {registerPhoneWork} from '../services/mode-architecture/phone-work.mjs';

const at = (...parts) => new Date(...parts).getTime();
function setup(t, start = at(2027, 2, 1, 10, 0)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-todos-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const clock = {now: start}, sent = [], file = path.join(dir, 'todos.json');
  let broken = false;
  const make = () => createTodos({file, now: () => clock.now, remind: card => { if (broken) throw Error('full'); sent.push(card); }});
  return {dir, file, clock, sent, make, todos: make(), fail: value => { broken = value; }};
}

test('dates are checked, and shown the way people say them', () => {
  assert.deepEqual(parseWhen('2027-03-01 18:00'), {at: at(2027, 2, 1, 18, 0), timed: true});
  assert.equal(parseWhen('2027-03-01').timed, false);
  for (const wrong of ['2027-02-30', '2027-03-01 25:00', '明天', '']) assert.throws(() => parseWhen(wrong), /时间|日期/);
  const now = at(2027, 2, 1, 23, 30);
  assert.equal(showWhen(at(2027, 2, 2, 0, 10), true, now), '明天 00:10');
  assert.equal(showWhen(at(2027, 2, 1, 23, 59), false, now), '今天');
  assert.equal(showWhen(at(2027, 2, 9), false, now), '3月9日');
});

test('reminds a day before and two hours before, once each, and survives a restart', t => {
  const {todos, clock, sent, make} = setup(t);
  todos.add({title: '交高数作业', due: '2027-03-03 18:00'}, 's');
  clock.now = at(2027, 2, 2, 17, 59); assert.deepEqual(todos.tick(), []);
  clock.now = at(2027, 2, 2, 18, 0); assert.equal(todos.tick().length, 1);
  assert.equal(make().tick().length, 0);
  assert.match(sent[0].body, /交高数作业：明天 18:00截止/);
  clock.now = at(2027, 2, 3, 16, 0); make().tick();
  assert.equal(sent.length, 2);
  assert.match(sent[1].body, /今天 18:00截止/);
});

test('a computer that slept through several reminders sends one card, and says what is already late', t => {
  const {todos, clock, sent} = setup(t);
  todos.add({title: '考试报名', due: '2027-03-02 12:00'});
  todos.add({title: '交水电费', due: '2027-03-02'});
  clock.now = at(2027, 2, 2, 13, 0); todos.tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /2 件事/);
  assert.match(sent[0].body, /考试报名：今天 12:00已经截止\n交水电费：今天截止/);
  todos.tick(); assert.equal(sent.length, 1);
});

test('a reminder that could not be sent is tried again', t => {
  const {todos, clock, sent, fail} = setup(t);
  todos.add({title: '取快递', due: '2027-03-01 20:00'});
  clock.now = at(2027, 2, 1, 18, 0);
  fail(true); assert.throws(() => todos.tick());
  fail(false); todos.tick(); assert.equal(sent.length, 1);
});

test('something due very soon still rings before it is due; done and undated things do not ring', t => {
  const {todos, clock, sent} = setup(t);
  todos.add({title: '开会', due: '2027-03-01 11:00'});
  const {item} = todos.add({title: '交表', due: '2027-03-01 11:00'});
  todos.add({title: '买书'});
  todos.change({id: item.id, action: 'done'});
  clock.now = at(2027, 2, 1, 10, 30); todos.tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /^开会/);
});

test('every change can be undone, but never over a later one', t => {
  const {todos} = setup(t);
  const added = todos.add({title: '交作业', due: '2027-03-03'}), id = added.item.id;
  const done = todos.change({id, action: 'done'});
  assert.equal(todos.list().items.length, 0);
  todos.undo({receipt: done.receipt});
  assert.equal(todos.list().items.length, 1);
  assert.throws(() => todos.undo({receipt: done.receipt}), /撤销过/);
  const edited = todos.change({id, action: 'edit', title: '交英语作业'});
  const removed = todos.change({id, action: 'remove'});
  assert.throws(() => todos.undo({receipt: edited.receipt}), /又改过/);
  todos.undo({receipt: removed.receipt});
  assert.equal(todos.list().items[0].title, '交英语作业');
  todos.undo({receipt: edited.receipt});
  todos.undo({receipt: added.receipt});
  assert.deepEqual(todos.list().items, []);
});

test('repeats, past dates and unclear reminders are refused instead of guessed', t => {
  const {todos} = setup(t);
  todos.add({title: '交作业', due: '2027-03-03'});
  assert.equal(todos.add({title: '交作业', due: '2027-03-03'}).action, 'exists');
  assert.equal(todos.list().items.length, 1);
  assert.throws(() => todos.add({title: '交作业', due: '2026-03-03'}), /已经过了/);
  assert.throws(() => todos.add({title: '交作业', due: '2027-03-05', remind: ['2027-03-04']}), /几点/);
  assert.deepEqual(todos.add({title: '不用提醒', due: '2027-03-05', remind: []}).item.remind, []);
});

test('moving the date plans new reminders; other edits keep the ones already sent', t => {
  const {todos, clock, sent} = setup(t);
  const {item} = todos.add({title: '交作业', due: '2027-03-02 12:00'});
  clock.now = at(2027, 2, 1, 12, 0); todos.tick();
  todos.change({id: item.id, action: 'edit', note: '交到学习通'});
  todos.tick(); assert.equal(sent.length, 1);
  todos.change({id: item.id, action: 'edit', due: '2027-03-04 12:00'});
  clock.now = at(2027, 2, 3, 12, 0); todos.tick();
  assert.equal(sent.length, 2);
  assert.match(sent[1].body, /交到学习通/);
});

test('the briefing lists what is due and what is late', async t => {
  const {dir, todos, clock} = setup(t);
  todos.add({title: '交表', due: '2027-03-01 11:00'});
  todos.add({title: '交作业', due: '2027-03-02'});
  todos.add({title: '下周的事', due: '2027-03-08'});
  clock.now = at(2027, 2, 1, 21, 30);
  const sent = [];
  const briefing = createBriefing({file: path.join(dir, 'b.json'), now: () => clock.now, send: async message => sent.push(message), snapshot: (_session, slot) => ({todos: todos.briefingInfo(slot)})});
  await briefing.run({slot: 'evening'});
  assert.match(sent[0].message, /待办（2 件）：交表（今天 11:00，已过截止）、交作业（明天）/);
  assert.doesNotMatch(sent[0].message, /下周的事/);
});

test('wired to the phone: methods, tool only while the phone is on, reminder arrives as a card', async t => {
  const {dir} = setup(t), methods = new Map(), tools = new Map();
  let enabled = false;
  const api = {registerGatewayMethod: (name, fn, opts) => methods.set(name, {fn, ...opts}), registerTool: (factory, {name}) => tools.set(name, factory), on: () => {}};
  const work = registerPhoneWork(api, {phone: {status: () => ({enabled}), notify: async () => {}}, stateDir: dir, sharedDir: dir, access: {rpc: async () => [], entry: () => null}, slot: {}});
  t.after(() => work.stop());
  const call = async (name, params) => { let reply; await methods.get(name).fn({params, respond: (...args) => { reply = args; }}); return reply; };
  assert.equal(methods.get('pinkie.todos.list').scope, 'operator.read');
  for (const name of ['add', 'change', 'undo']) assert.equal(methods.get(`pinkie.todos.${name}`).scope, 'operator.approvals');
  assert.equal(tools.get('phone_todo')({sessionKey: 'agent:main:main'}), null);
  enabled = true;
  const tool = tools.get('phone_todo')({sessionKey: 'agent:main:main'});
  const soon = new Date(Date.now() + 3 * 86_400_000), due = `${soon.getFullYear()}-${soon.getMonth() + 1}-${soon.getDate()} 12:00`;
  assert.equal((await tool.execute('1', {action: 'add', title: '交作业', due})).isError, false);
  assert.equal((await tool.execute('2', {action: 'add', title: '旧的', due: '2020-01-01'})).isError, true);
  const [ok, {items}] = await call('pinkie.todos.list', {});
  assert.equal(ok, true); assert.equal(items.length, 1);
  assert.equal((await call('pinkie.todos.change', {id: 'nope', action: 'done'}))[0], false);
  work.remindTodo({title: '交作业', body: '交作业：今天截止', session: ''});
  const [, {cards}] = await call('pinkie.cards.list', {});
  assert.equal(cards[0].kind, 'notice');
});
