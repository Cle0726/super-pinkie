// 记录每台设备用的是哪一版：电脑报、连接服务只记，谁也不拦。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createBuilds} from '../services/cloud-link/builds.mjs';
import {createLinkServer, openStore} from '../services/cloud-link/server.mjs';
import {createBuildReport, readBuild} from '../services/mode-architecture/build-report.mjs';
import crypto from 'node:crypto';

const COMMIT = 'a'.repeat(40), MANIFEST = 'b'.repeat(64), LINK = 'k'.repeat(43);
const BUILD = {version: '2.5.60', commit: COMMIT, manifest: MANIFEST, channel: 'release'};
class NoSockets { constructor() { this.clients = new Set(); } on() {} }

test('the same build keeps one row, only the latest few stay, and odd values are dropped', () => {
  let at = 1; const db = new DatabaseSync(':memory:'), builds = createBuilds({db, now: () => at++});
  const device = {id: 'pc', user_id: 1, platform: 'windows'}, rows = () => db.prepare('SELECT * FROM builds ORDER BY last_at').all();
  builds.record(device, BUILD); builds.record(device, BUILD);
  assert.deepEqual(rows().map(r => [r.version, r.first_at, r.last_at]), [['2.5.60', 1, 2]]);
  for (let i = 0; i < 9; i++) builds.record(device, {...BUILD, version: `3.${i}`});
  assert.deepEqual(rows().map(r => r.version), ['3.4', '3.5', '3.6', '3.7', '3.8']);
  builds.record({...device, id: 'other'}, {version: {x: 1}, commit: "'; DROP TABLE builds", manifest: 'x'.repeat(9999), channel: 5});
  assert.deepEqual({...rows().at(-1)}, {device_id: 'other', user_id: 1, platform: 'windows', version: '', commit_id: '', manifest: '', channel: '', first_at: 12, last_at: 12});
  builds.forget('pc'); assert.equal(rows().length, 1);
});

test('the server records a build for a signed-in device only, and signing out removes it', async t => {
  const store = openStore(':memory:');
  store.s.add.run('pc1', 7, 'pc', 'windows', '', 1, '', crypto.createHash('sha256').update(LINK).digest('hex'), 1);
  const {server, close} = createLinkServer({store, relay: {}, WebSocketServer: NoSockets, log: () => {}});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await close(); store.close(); });
  const call = async (method, route, link, body) => (await fetch(`http://127.0.0.1:${server.address().port}/pinkie/v1${route}`,
    {method, headers: {'X-Pinkie-Link': link, 'Content-Type': 'application/json'}, body})).status;
  const rows = () => store.db.prepare('SELECT device_id, user_id, version FROM builds').all().map(row => ({...row}));
  assert.equal(await call('POST', '/build', 'z'.repeat(43), JSON.stringify(BUILD)), 401);
  assert.deepEqual(rows(), []);
  assert.equal(await call('POST', '/build', LINK, JSON.stringify(BUILD)), 200);
  assert.deepEqual(rows(), [{device_id: 'pc1', user_id: 7, version: '2.5.60'}]);
  // 报什么版本都不影响这台设备继续用。
  assert.equal(await call('POST', '/build', LINK, JSON.stringify({version: '0.0.1'})), 200);
  assert.equal(await call('GET', '/devices', LINK), 200);
  assert.equal(await call('DELETE', '/self', LINK), 200);
  assert.deepEqual(rows(), []);
});

test('the computer sends only its build, only when signed in, and shrugs off failures', async () => {
  const calls = []; let token = '', reply = async () => ({ok: true});
  const report = createBuildReport({linkToken: () => token, read: () => BUILD, request: (route, init) => { calls.push([route, init]); return reply(); }});
  assert.equal(await report.send(), false); assert.equal(calls.length, 0);
  token = LINK;
  assert.equal(await report.send(), true);
  assert.equal(calls[0][0], '/pinkie/v1/build'); assert.deepEqual(calls[0][1].body, BUILD); assert.deepEqual(calls[0][1].headers, {'X-Pinkie-Link': LINK});
  reply = async () => { throw new Error('offline'); };
  assert.equal(await report.send(), false);
  report.start(); report.stop();
  assert.equal(calls.length, 3);
});

test('the build is read from the package; without one nothing is sent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-'));
  assert.equal(readBuild(root), null); assert.equal(readBuild(''), null);
  fs.writeFileSync(path.join(root, 'build-info.json'), JSON.stringify({version: '2.5.60', commit: COMMIT, channel: 'release', feedback: {token: 'secret'}}));
  fs.writeFileSync(path.join(root, 'guard-manifest.json'), '{}');
  assert.deepEqual(readBuild(root), {version: '2.5.60', commit: COMMIT, channel: 'release', manifest: crypto.createHash('sha256').update('{}').digest('hex')});
  fs.rmSync(root, {recursive: true});
});
