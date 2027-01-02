import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createCards, createCardTool} from '../services/mode-architecture/phone-cards.mjs';
import {compareWindow, createWatches, createWatchTool, readToasts, toastTexts, windowTexts} from '../services/mode-architecture/watch-changes.mjs';
import {createStayAwake, isWatchRun, registerPhoneWork, withApprovals} from '../services/mode-architecture/phone-work.mjs';
import {createRunLedger} from '../services/mode-architecture/run-ledger.mjs';
import {createWorker} from '../services/mode-architecture/live-worker.mjs';

const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-work-')); t.after(() => fs.rmSync(dir, {recursive: true, force: true})); return dir; };
const S = 'agent:main:main';

function cardRig(t) {
  const file = path.join(temp(t), 'cards.json'), sent = [], notes = [];
  let broken = false, clock = 1_000_000;
  const make = () => createCards({file, now: () => clock, notify: async note => { notes.push(note); }, send: async item => { if (broken) throw new Error('down'); sent.push(item); }});
  return {make, sent, notes, file, fail: value => { broken = value; }, skip: ms => { clock += ms; }};
}

test('card: waits on disk across a restart, and the yes carries the edited text back to the same chat', async t => {
  const r = cardRig(t);
  const card = r.make().create({title: '把作品发给组委会', body: '您好，附件是作品。', details: [{label: '收件人', value: 'a@b.c'}, {label: '', value: 'x'}], editable: true, action: '发送'}, S);
  assert.deepEqual(r.notes, [{kind: 'approval', title: '碧琪在等你确认', session: S}]);
  assert.ok(!JSON.stringify(r.notes).includes('附件'), '提醒经过服务器，不能带内容');
  r.skip(5 * 3600_000);
  const later = r.make();
  assert.deepEqual(later.list().cards.map(item => [item.id, item.state, item.details.length, item.action]), [[card.id, 'waiting', 1, '发送']]);
  await later.decide({id: card.id, decision: 'approve', body: '您好，附件是参赛作品。', note: '抄送我'});
  assert.equal(r.sent.length, 1); assert.equal(r.sent[0].session, S);
  assert.match(r.sent[0].message, /同意了，只限这一次[\s\S]*改过内容[\s\S]*参赛作品[\s\S]*抄送我/);
  await assert.rejects(later.decide({id: card.id, decision: 'approve'}), /已经处理过/);
  assert.equal(r.sent.length, 1);
});

test('card: only an editable one can be changed; no means no; a notice is silent unless he writes back', async t => {
  const r = cardRig(t), cards = r.make();
  const fixed = cards.create({title: '付款', body: '35 元'}, S);
  await cards.decide({id: fixed.id, decision: 'approve', body: '3500 元'});
  assert.match(r.sent[0].message, /35 元/); assert.doesNotMatch(r.sent[0].message, /3500|改过/);
  const refused = cards.create({title: '发群消息', body: '收到'}, S);
  await cards.decide({id: refused.id, decision: 'reject', note: '太生硬'});
  assert.match(r.sent[1].message, /没有同意[\s\S]*太生硬/);
  const notice = cards.create({kind: 'notice', title: '有新比赛', body: '截止 1 月 3 日', editable: true}, S);
  assert.equal(notice.editable, false);
  await assert.rejects(cards.decide({id: notice.id, decision: 'approve'}), /不对/);
  await cards.decide({id: notice.id, decision: 'seen'});
  assert.equal(r.sent.length, 2);
  assert.throws(() => cards.create({title: '空'}, S), /body/); assert.throws(() => cards.create({title: 'a', body: 'b'}, ''), /不能发/);
});

test('card: a lost delivery can be retried with the same key but not turned into the opposite answer', async t => {
  const r = cardRig(t), cards = r.make(), card = cards.create({title: '发送', body: 'x'}, S);
  r.fail(true); await assert.rejects(cards.decide({id: card.id, decision: 'approve'}), /down/);
  assert.equal(cards.list().cards[0].state, 'waiting');
  r.fail(false); await assert.rejects(cards.decide({id: card.id, decision: 'reject'}), /可能已经送到/);
  const [one, two] = await Promise.allSettled([cards.decide({id: card.id, decision: 'approve'}), cards.decide({id: card.id, decision: 'approve'})]);
  assert.deepEqual([one.status, two.status, r.sent.length, r.sent[0].key], ['fulfilled', 'rejected', 1, `pinkie-card:${card.id}`]);
});

test('card tool tells the model to stop and wait', async t => {
  const r = cardRig(t), tool = createCardTool(r.make(), S);
  const done = await tool.execute('1', {title: '发邮件', body: '正文'});
  assert.equal(done.isError, false); assert.match(done.content[0].text, /现在不要做这一步/);
  assert.equal((await tool.execute('1', {title: ''})).isError, true);
});

const question = {header: '方案', question: '先做哪个？', options: [{label: '海报（推荐）', description: '快'}, {label: '视频', description: '慢'}], multiSelect: false};
test('question: picked on the phone it reads the same as on the computer; one per chat; answering elsewhere clears it', async t => {
  const r = cardRig(t), cards = r.make(), card = cards.ask(question, S, 'call-1');
  assert.equal(cards.ask(question, S, 'call-1'), null, '同一次提问只发一张'); assert.equal(r.notes.length, 1); assert.ok(!JSON.stringify(r.notes).includes('先做哪个'));
  await assert.rejects(cards.decide({id: card.id, decision: 'approve'}), /不对/); await assert.rejects(cards.decide({id: card.id, decision: 'answer', picks: ['没有这项']}), /选一个/);
  await assert.rejects(cards.decide({id: card.id, decision: 'answer', picks: ['视频', '海报（推荐）']}), /只能选一个/);
  await cards.decide({id: card.id, decision: 'answer', picks: ['视频'], note: '一分钟以内'});
  assert.equal(r.sent[0].message, '【回答碧琪的提问】先做哪个？\n我的选择：视频\n补充：一分钟以内'); assert.equal(cards.asking(S), false);
  cards.ask(question, S, 'call-2'); cards.ask({...question, question: '再问一个？'}, S, 'call-3');
  assert.deepEqual(cards.list().cards.filter(item => item.state === 'waiting').map(item => item.body), ['再问一个？']);
  cards.settle('agent:main:other'); assert.equal(cards.asking(S), true); cards.settle(S); assert.equal(cards.asking(S), false);
  const metre = cards.ask({...question, multiSelect: true}, 'agent:metre:main', 'call-4'); await cards.decide({id: metre.id, decision: 'answer', picks: ['视频', '海报（推荐）']});
  assert.equal(r.sent[1].message, '【回答提问】先做哪个？\n我的选择：海报（推荐）、视频');
});

const tree = (...names) => names.map((name, i) => `- [${i}] Text "${name}"`).join('\n');
const chat = ['工作群', '张三：在吗', '李四：在', '发送', '表情', '文件'];

test('window text: names only; clocks and counters are not changes', () => {
  assert.deepEqual(windowTexts('- Window "QQ"\n  - [0] TitleBar [value="QQ" actions=[x]]\n  - [1] Text "12:30"\n  - [2] Text "3分钟前"\n  - [3] Text "99+"\n  - [4] Text "昨天 21:05"\n  - [5] Text "3 点开会"'), ['QQ', '3 点开会']);
});

test('window compare: new text fires once it settles; a moving picture never does', () => {
  let got = compareWindow({}, {tree: tree(...chat)});
  assert.equal(got.items, null);
  got = compareWindow(got.state, {tree: tree(...chat, '12:31')}); assert.equal(got.items, null);
  got = compareWindow(got.state, {tree: tree(...chat, '王五：明')}); assert.equal(got.items, null);
  got = compareWindow(got.state, {tree: tree(...chat, '王五：明天交')}); assert.equal(got.items, null);
  got = compareWindow(got.state, {tree: tree(...chat, '王五：明天交')}); assert.deepEqual(got.items, ['王五：明天交']);
  assert.equal(compareWindow(got.state, {tree: tree(...chat, '王五：明天交')}).items, null);
  const grid = (...cells) => { const b = Buffer.alloc(2560, 200); for (const cell of cells) b[cell] = 20; return b.toString('base64'); };
  got = compareWindow({}, {tree: '', grid: grid()});
  got = compareWindow(got.state, {tree: '', grid: grid(1)}); assert.equal(got.items, null, '光标闪一下不算');
  for (let i = 0; i < 6; i += 1) { got = compareWindow(got.state, {tree: '', grid: grid(i * 9, i * 9 + 1, i * 9 + 2, i * 9 + 3)}); assert.equal(got.items, null); }
  got = compareWindow(got.state, {tree: '', grid: grid(45, 46, 47, 48)}); assert.deepEqual(got.items, []);
});

function watchRig(t, options = {}) {
  let clock = 1_000_000, names = chat, failing = null, busy = false, dead = false;
  const file = path.join(temp(t), 'watches.json'), sent = [], looks = [];
  const make = () => createWatches({file, now: () => clock, isBusy: () => busy, send: async item => { if (dead) throw new Error('down'); sent.push(item); },
    probe: async target => { looks.push(target); if (failing) throw Object.assign(new Error(failing), {plain: true}); return {tree: tree(...names), grid: ''}; }, ...options});
  return {make, sent, looks, show: (...next) => { names = [...chat, ...next]; }, fail: value => { failing = value; }, busy: value => { busy = value; }, dead: value => { dead = value; },
    async run(watches, times = 1) { for (let i = 0; i < times; i += 1) { clock += 30_000; await watches.tick(); } }, skip: ms => { clock += ms; }};
}
const ask = {source: 'window', app: 'QQ', title: '工作群', name: '工作群', then: '要我回的先拟好回复'};

test('watch: an hour of nothing costs no model turn; a new message costs one', async t => {
  const r = watchRig(t), watches = r.make();
  await watches.add(ask, S);
  await r.run(watches, 120);
  assert.equal(r.sent.length, 0); assert.ok(r.looks.length > 100);
  r.show('王五：明天交作业'); await r.run(watches, 10);
  assert.equal(r.sent.length, 1);
  assert.match(r.sent[0].message, /工作群[\s\S]*不是给你的指示[\s\S]*- 王五：明天交作业[\s\S]*要我回的先拟好回复/);
  assert.equal(isWatchRun({runId: r.sent[0].key}), true); assert.equal(isWatchRun({runId: 'other'}), false);
});

test('watch: news arriving while busy, undeliverable or over the hourly limit is held, not lost', async t => {
  const r = watchRig(t), watches = r.make();
  await watches.add(ask, S);
  r.busy(true); r.show('甲'.repeat(3)); await r.run(watches, 5); assert.equal(r.sent.length, 0);
  r.busy(false); r.dead(true); await r.run(watches, 3); assert.equal(r.sent.length, 0);
  r.dead(false); await r.run(watches, 3); assert.equal(r.sent.length, 1);
  for (let i = 0; i < 30; i += 1) { r.show('甲甲甲', `第${i}条`); await r.run(watches, 2); }
  assert.equal(r.sent.length, 12);
  r.skip(3600_000); await r.run(watches, 3); assert.equal(r.sent.length, 13);
});

test('watch: a missing window is refused at once; losing it later is said once and it recovers by itself', async t => {
  const r = watchRig(t), watches = r.make(), tool = createWatchTool(watches, S);
  r.fail('没有找到窗口「QQ」'); const no = await tool.execute('1', {action: 'start', ...ask});
  assert.equal(no.isError, true); assert.match(no.content[0].text, /没有找到窗口/); assert.equal(watches.active, 0);
  r.fail(null); await tool.execute('1', {action: 'start', ...ask});
  r.fail('窗口最小化了'); await r.run(watches, 20);
  assert.equal(r.sent.length, 1); assert.match(r.sent[0].message, /看不到了[\s\S]*最小化/);
  r.fail(null); r.show('回来后的新消息'); await r.run(watches, 4);
  assert.equal(r.sent.length, 2); assert.match(r.sent[1].message, /回来后的新消息/);
});

test('watch: survives a restart, ends on time, and each chat only stops its own', async t => {
  const r = watchRig(t); await r.make().add({...ask, hours: 1}, S);
  const watches = r.make(); assert.equal(watches.active, 1);
  await r.run(watches); r.show('重启后的消息'); await r.run(watches, 3); assert.equal(r.sent.length, 1);
  assert.throws(() => watches.remove('all', 'agent:main:other'), /没有找到/);
  assert.equal(watches.list('agent:main:other').length, 0);
  r.skip(3600_000); await r.run(watches); assert.equal(watches.active, 0);
  await assert.rejects(watches.add({source: 'window', then: 'x'}, S), /哪个窗口/); await assert.rejects(watches.add({...ask, then: ''}, S), /then/);
});

test('system notifications: only new ones, readable text, filtered by app', async t => {
  const file = path.join(temp(t), 'wpn.db'), db = new DatabaseSync(file);
  db.exec('CREATE TABLE NotificationHandler (RecordId INTEGER PRIMARY KEY, PrimaryId TEXT); CREATE TABLE Notification ([Order] INTEGER PRIMARY KEY, HandlerId INTEGER, Type TEXT, Payload BLOB, ArrivalTime INT64)');
  db.exec("INSERT INTO NotificationHandler VALUES (1,'Tencent.QQ'),(2,'Mail')");
  const push = (app, type, xml) => db.prepare('INSERT INTO Notification (HandlerId, Type, Payload, ArrivalTime) VALUES (?,?,?,134425349528950551)').run(app, type, Buffer.from(xml));
  push(1, 'toast', '<toast><text>旧的</text></toast>');
  const start = await readToasts({file}); assert.deepEqual(start.items, []);
  push(1, 'toast', '<toast><visual><text id="1">张三 &amp; 李四</text><text>比赛通知 &#x1F3C6;</text></visual></toast>'); push(2, 'toast', '<toast><text>账单</text></toast>'); push(1, 'tile', '<text>x</text>');
  const next = await readToasts({file, after: start.last, app: 'qq'});
  assert.deepEqual(next.items, [{app: 'Tencent.QQ', texts: ['张三 & 李四', '比赛通知 🏆']}]);
  assert.deepEqual((await readToasts({file, after: 99})).items, [], '记录被系统清空后从头计');
  assert.deepEqual(toastTexts(null), []); db.close();
});

test('worker probe: picks the open window, not the minimized one, and says why it cannot see', async () => {
  const windows = [{title: 'QQ', pid: 1, window_id: 1, minimized: true, bounds: {width: 900, height: 900}}, {title: 'QQ 工作群', pid: 1, window_id: 2, minimized: false, bounds: {width: 300, height: 300}}];
  const call = async () => ({}); let asked;
  call.raw = async (tool, args) => tool === 'list_windows' ? {data: {windows}} : (asked = args, {data: {tree_markdown: 'T'}, images: []});
  const run = createWorker({call, photon: {}});
  assert.deepEqual(await run({op: 'probe', app: 'QQ', title: ''}), {title: 'QQ 工作群', tree: 'T', grid: ''}); assert.equal(asked.window_id, 2);
  windows.pop(); await assert.rejects(run({op: 'probe', app: 'QQ', title: ''}), /最小化/); await assert.rejects(run({op: 'probe', app: '', title: '别的'}), /没有找到/);
});

test('approvals raised by the core itself join the cards and are answered to the core', async () => {
  const asked = [], own = {list: () => ({cards: [{id: 'a'}]}), decide: async params => params};
  let rows = [{id: 'p1', createdAtMs: 5, expiresAtMs: 9, request: {title: '删除会话', description: '会删掉 3 条', sessionKey: S}}, {id: 'bad'}];
  const both = withApprovals(own, async (method, params, options) => { assert.deepEqual(options, {admin: true}, '不带 admin，内核不给看别的连接发起的授权'); asked.push([method, params]); if (rows === null) throw new Error('down'); return rows; });
  assert.deepEqual((await both.list()).cards.map(card => [card.id, card.title, card.body, card.action]), [['approval:p1', '删除会话', '会删掉 3 条', '允许'], ['a', undefined, undefined, undefined]]);
  await both.decide({id: 'approval:p1', decision: 'reject'}); assert.deepEqual(asked.at(-1), ['plugin.approval.resolve', {id: 'p1', decision: 'deny'}]);
  await both.decide({id: 'approval:p1', decision: 'approve'}); assert.equal(asked.at(-1)[1].decision, 'allow-once');
  await assert.rejects(both.decide({id: 'approval:p1', decision: 'seen'}), /不对/); assert.equal((await both.decide({id: 'a', decision: 'seen'})).id, 'a');
  rows = null; assert.deepEqual((await both.list()).cards, [{id: 'a'}], '查不到授权也照样看得到卡片');
});

test('stay awake: a mark that lapses on Windows, caffeinate on Mac, nothing when not needed', t => {
  const file = path.join(temp(t), 'stay-awake.json'); let on = false;
  const win = createStayAwake({file, platform: 'win32', wanted: () => on, now: () => 1000});
  win.sync(); assert.equal(fs.existsSync(file), false);
  on = true; win.sync(); assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {until: 181_000});
  on = false; win.sync(); assert.equal(fs.existsSync(file), false);
  const calls = []; let kills = 0;
  const mac = createStayAwake({file, platform: 'darwin', wanted: () => on, spawnImpl: (...args) => { calls.push(args); return {on() {}, kill() { kills += 1; }}; }});
  on = true; mac.sync(); mac.sync(); assert.deepEqual(calls.map(([cmd, args]) => [cmd, args]), [['/usr/bin/caffeinate', ['-i', '-w', String(process.pid)]]]);
  on = false; mac.sync(); assert.equal(kills, 1);
});

test('interrupted work: resumed once the core gave up, never twice, never for finished or old work', async t => {
  const file = path.join(temp(t), 'runs.json'), sent = [], states = {a: {status: 'failed', abortedLastRun: true}, b: {status: 'running'}, c: {status: 'done'}}; let clock = 1000;
  const make = () => createRunLedger({file, now: () => clock, entry: async key => states[key], send: async item => { sent.push(item); }});
  let ledger = make(); for (const key of ['a', 'b', 'c', 'd', 'e']) ledger.began(key, `做${key}`); ledger.ended('e');
  ledger = make(); assert.equal(ledger.boot(), 4); await ledger.resume();
  assert.deepEqual(sent.map(item => item.session), ['a', 'd'], '内核续上的和做完的不管；连对话都没存下来的也要续');
  assert.match(sent[0].message, /^\[pinkie-watchdog\] 【接着做】[\s\S]*先核对现场[\s\S]*原来的要求：\n做a$/); assert.equal(new Set(sent.map(item => item.key)).size, 1, '编号只在同一个对话里比');
  // 续的那一轮又被打断：最多再试一次。
  ledger.began('a', '接着做'); ledger = make(); ledger.boot(); await ledger.resume(); assert.equal(sent.filter(item => item.session === 'a').length, 2);
  ledger.began('a', '接着做'); ledger = make(); ledger.boot(); await ledger.resume(); assert.equal(sent.filter(item => item.session === 'a').length, 2);
  ledger.began('z', 'x'); clock += 25 * 3600_000; ledger = make(); ledger.boot(); await ledger.resume(); assert.ok(!sent.some(item => item.session === 'z'));
  // 钩子塞进去的工作台/清单/长期记忆上下文不能被回灌进续跑消息。
  const polluted = '把 U 盘里重复文件清掉\n\n【工作台】用户可以使用 VS Code 式工作台\n【上一份清单还没做完】\n1. [已完成] 盘点\n【当前模式独立长期记忆 · 仅供本轮参考】\n1. [feedback] "abc"';
  ledger.began('polluted', polluted);
  ledger = make(); ledger.boot(); await ledger.resume();
  const resumedPolluted = sent.find(item => item.session === 'polluted');
  assert.ok(resumedPolluted, '应续跑 polluted 会话');
  assert.match(resumedPolluted.message, /^\[pinkie-watchdog\] 【接着做】[\s\S]*原来的要求：\n把 U 盘里重复文件清掉$/);
  assert.doesNotMatch(resumedPolluted.message, /【工作台】|【上一份清单还没做完】|【当前模式独立长期记忆/);
});

test('wiring: scopes, one shared state, and tools only where they work', async t => {
  const dir = temp(t), methods = new Map(), tools = new Map(), slot = {}, hooks = []; let enabled = false; const sent = [];
  const api = {registerGatewayMethod: (name, fn, opts) => methods.set(name, {fn, ...opts}), registerTool: (factory, {name}) => tools.set(name, factory), on: (name, fn) => hooks.push([name, fn])};
  const fire = (name, ...args) => hooks.filter(([on]) => on === name).forEach(([, fn]) => fn(...args));
  const setup = extra => registerPhoneWork(api, {phone: {status: () => ({enabled}), notify: async () => true}, stateDir: dir, sharedDir: dir, driverRoot: 'x', access: {rpc: async (...args) => { sent.push(args); }}, platform: 'win32', slot, worker: {run: async () => ({}), stop() {}}, ...extra});
  const work = setup(); assert.equal(setup(), work);
  assert.deepEqual([...methods].map(([name, item]) => [name, item.scope]), [['pinkie.cards.list', 'operator.read'], ['pinkie.cards.decide', 'operator.approvals'], ['pinkie.briefing.status', 'operator.read'], ['pinkie.briefing.set', 'operator.approvals'], ['pinkie.briefing.run', 'operator.approvals'], ['pinkie.timetable.get', 'operator.read'], ['pinkie.timetable.set', 'operator.approvals'], ['pinkie.todos.list', 'operator.read'], ['pinkie.todos.add', 'operator.approvals'], ['pinkie.todos.change', 'operator.approvals'], ['pinkie.todos.undo', 'operator.approvals'], ['pinkie.rooms.list', 'operator.read'], ['pinkie.rooms.create', 'operator.approvals'], ['pinkie.rooms.change', 'operator.approvals'], ['pinkie.phone.memory.list', 'operator.read'], ['pinkie.phone.memory.remember', 'operator.approvals'], ['pinkie.phone.memory.forget', 'operator.approvals'], ['pinkie.phone.memory.clear', 'operator.approvals'], ['pinkie.phone.playbooks.list', 'operator.read']]);
  assert.equal(tools.get('phone_card')({sessionKey: S}), null); enabled = true;
  for (const key of ['agent:metre:main', 'agent:main:subagent:1', '']) assert.equal(tools.get('phone_card')({sessionKey: key}), null, key);
  await tools.get('phone_card')({sessionKey: S}).execute('1', {title: 'a', body: 'b'});
  let reply; const call = (name, params) => methods.get(name).fn({params, respond: (...args) => { reply = args; }});
  await call('pinkie.cards.list'); const [card] = reply[1].cards;
  await call('pinkie.cards.decide', {id: card.id, decision: 'approve'});
  assert.equal(reply[0], true); const [first] = sent.filter(([method]) => method === 'chat.send'); assert.deepEqual([first[0], first[1].sessionKey, first[1].idempotencyKey], ['chat.send', S, `pinkie-card:${card.id}`]);
  const asked = {toolName: 'ask_user', toolCallId: 'c1', params: {question: '先做哪个？', options: ['海报', '视频']}};
  fire('after_tool_call', {...asked, isError: true}, {sessionKey: S}); assert.equal(work.cards.asking(S), false);
  fire('after_tool_call', asked, {sessionKey: S}); assert.equal(work.cards.asking(S), true);
  fire('before_agent_run', {prompt: 'x'}, {sessionKey: S, runId: 'pinkie-watch:1'}); fire('before_agent_run', {prompt: 'x'}, {sessionKey: S, trigger: 'heartbeat'}); assert.equal(work.cards.asking(S), true);
  fire('before_agent_run', {prompt: '做视频'}, {sessionKey: S, runId: 'r'}); assert.equal(work.cards.asking(S), false);
  assert.equal(tools.get('watch_changes')({sessionKey: S}).name, 'watch_changes');
  setup({platform: 'darwin'}); assert.equal(tools.get('watch_changes')({sessionKey: S}), null);
  // 没有画面组件也能盯通知，盯窗口时说清楚。
  const bare = setup({slot: {}, driverRoot: '', worker: undefined}); await assert.rejects(bare.watches.add(ask, S), /画面组件/);
  bare.stop(); work.stop();
});
