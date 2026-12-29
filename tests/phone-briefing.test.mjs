import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createBriefing, createBriefingTool, isBriefingRun} from '../services/mode-architecture/phone-briefing.mjs';
import {isWatchRun, registerPhoneWork} from '../services/mode-architecture/phone-work.mjs';
import {createPhoneService} from '../services/mode-architecture/phone-service.mjs';
import {createLinkServer, createRelay, openStore} from '../services/cloud-link/server.mjs';

function localMs(year, month, day, hour, minute) {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function rig(t, startMs = localMs(2026, 12, 24, 8, 0)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'briefing-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  let clock = startMs, busy = false;
  const sent = [], notes = [];
  const file = path.join(dir, 'briefing.json');
  const make = () => createBriefing({
    file,
    now: () => clock,
    isBusy: () => busy,
    send: async item => { sent.push(item); },
    notify: async note => { notes.push(note); },
    snapshot: () => ({
      waitingCards: [{title: '把作品发给组委会'}],
      watches: [{name: 'QQ 比赛群', wakes: 2}],
    }),
  });
  return {dir, file, make, sent, notes, setTime: ms => { clock = ms; }, setBusy: v => { busy = v; }};
}

test('briefing: off by default, validates HH:MM, and persists across restarts', t => {
  const r = rig(t), b = r.make();
  assert.deepEqual(b.status(), {enabled: false, morning: '08:30', evening: '21:30', session: 'agent:main:main', sent: {morning: '', evening: ''}});
  assert.throws(() => b.set({enabled: 'yes'}), {plain: true});
  assert.throws(() => b.set({morning: '25:00'}), {plain: true});
  assert.throws(() => b.set({enabled: true, morning: '', evening: ''}), {plain: true});
  const saved = b.set({enabled: true, morning: '08:15', evening: ''});
  assert.equal(saved.enabled, true);
  assert.equal(saved.morning, '08:15');
  assert.equal(saved.evening, '');
  assert.deepEqual(r.make().status(), saved);
});

test('briefing: fires once per slot per day, catches up after sleep within 2h, and retries when busy', async t => {
  const r = rig(t, localMs(2026, 12, 24, 8, 20));
  const b = r.make();
  b.set({enabled: true, morning: '08:30', evening: '21:30'});

  // Too early: does not fire.
  assert.deepEqual(await b.tick(), []);
  assert.equal(r.sent.length, 0);

  // Scheduled window while busy: deferred, not lost.
  r.setTime(localMs(2026, 12, 24, 8, 35));
  r.setBusy(true);
  assert.deepEqual(await b.tick(), []);
  assert.equal(r.sent.length, 0);

  // Computer wakes / becomes idle within 2h catch-up window: fires once.
  r.setBusy(false);
  r.setTime(localMs(2026, 12, 24, 9, 45));
  assert.deepEqual(await b.tick(), ['morning']);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].key, 'pinkie-briefing:2026-12-24:morning');
  assert.match(r.sent[0].message, /每日早报[\s\S]*把作品发给组委会[\s\S]*QQ 比赛群/);
  assert.deepEqual(r.notes, [{kind: 'done', title: '早报到了', session: 'agent:main:main'}]);
  assert.ok(!JSON.stringify(r.notes).includes('组委会'), '提醒经中转不带具体内容');

  // Same morning after restart: never fires twice.
  assert.deepEqual(await r.make().tick(), []);
  assert.equal(r.sent.length, 1);

  // Past 2h catch-up window for evening: skipped rather than firing at 23:55.
  r.setTime(localMs(2026, 12, 24, 23, 50));
  assert.deepEqual(await b.tick(), []);

  // Next morning fires again.
  r.setTime(localMs(2026, 12, 25, 8, 30));
  assert.deepEqual(await b.tick(), ['morning']);
  assert.equal(r.sent.at(-1).key, 'pinkie-briefing:2026-12-25:morning');
});

test('briefing: manual run works without consuming the scheduled slot, and tool wraps status/set/run', async t => {
  const r = rig(t, localMs(2026, 12, 24, 8, 0));
  const b = r.make();
  const tool = createBriefingTool(b, 'agent:main:main');
  const setOut = await tool.execute('1', {action: 'set', enabled: true, morning: '08:30', evening: '21:00'});
  assert.equal(setOut.isError, false);
  const runOut = await tool.execute('2', {action: 'run', slot: 'evening'});
  assert.equal(runOut.isError, false);
  assert.equal(r.sent.length, 1);
  assert.match(r.sent[0].message, /每日晚报/);
  assert.equal(b.status().sent.evening, '', '手动试发不占掉当天的定时晚报');
  assert.equal(isBriefingRun({runId: r.sent[0].key}), true);
  assert.equal(isWatchRun({runId: r.sent[0].key}), true);
});

test('briefing: registered via phone-work with expected RPC scopes and phone-gated tool', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'briefing-wire-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const methods = new Map(), tools = [];
  const api = {
    registerGatewayMethod: (name, fn, opts) => methods.set(name, {fn, ...opts}),
    registerTool: (factory, opts) => tools.push({factory, name: opts?.name}),
    on: () => {},
  };
  let enabled = false;
  registerPhoneWork(api, {
    phone: {status: () => ({enabled}), notify: async () => {}},
    stateDir: dir,
    sharedDir: dir,
    access: {rpc: async () => ({}), entry: () => null},
    slot: {},
  });
  assert.equal(methods.get('pinkie.briefing.status')?.scope, 'operator.read');
  assert.equal(methods.get('pinkie.briefing.set')?.scope, 'operator.approvals');
  assert.equal(methods.get('pinkie.briefing.run')?.scope, 'operator.approvals');
  const factory = tools.find(item => item.name === 'daily_briefing')?.factory;
  assert.ok(factory);
  assert.equal(factory({sessionKey: 'agent:main:main'}), null, '手机连接关着时不加工具');
  enabled = true;
  assert.ok(factory({sessionKey: 'agent:main:main'}));
  assert.equal(factory({sessionKey: 'agent:metre:main'}), null, '不碰 Metre 工具表');
});

test('briefing: the link service takes the reminder and the phone can read it', async t => {
  const store = openStore(':memory:');
  // Only the HTTP routes are used, so no socket library is needed.
  const link = createLinkServer({store, relay: createRelay({base: 'http://relay.invalid'}), WebSocketServer: class { clients = new Set(); }, log: () => {}});
  const port = await new Promise(resolve => link.server.listen(0, '127.0.0.1', () => resolve(link.server.address().port)));
  t.after(async () => { await link.close(); store.close(); });
  const signedIn = platform => {
    const token = crypto.randomBytes(32).toString('base64url');
    store.s.add.run(platform, 1, platform, platform, '1', 1, '', crypto.createHash('sha256').update(token).digest('hex'), Date.now());
    return token;
  };
  const computer = signedIn('windows'), phone = signedIn('android');
  const service = createPhoneService({readState: () => ({linkToken: computer}), base: `http://127.0.0.1:${port}`, slot: {}});

  const r = rig(t);
  await r.make().run({slot: 'morning'});
  assert.equal(await service.notify(r.notes[0]), true, '连接服务拒收了早报提醒');
  const response = await fetch(`http://127.0.0.1:${port}/pinkie/v1/events`, {headers: {'X-Pinkie-Link': phone}});
  assert.deepEqual((await response.json()).events.map(event => [event.kind, event.title]), [['done', '早报到了']]);
});
