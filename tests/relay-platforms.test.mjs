// 第二个内核上的平台（CodeBuddy、Kiro）：假的两个内核，看分发、列表、登录、导入导出。没有任何真账号。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createCore, createPlatforms} from '../services/control-center/platforms.mjs';
import {createRelayPlatforms} from '../services/control-center/relay-platforms.mjs';

// 一个假内核：账号文件放内存里；插件的导入导出按真插件的字段收发。
function fake(files = {}, {key = 'gate-key'} = {}) {
  const disk = new Map(Object.entries(files)), seen = [], state = {down: false, login: 'wait'};
  const list = () => [...disk].map(([name, file]) => ({name, provider: file.type, auth_index: name, disabled: Boolean(file.disabled), email: file.email}));
  const impl = async (target, init) => {
    if (state.down) throw new Error('down');
    const url = new URL(target), route = url.pathname.replace(/^\/v\d\/management\//, ''), at = `${init.method} ${route}`, q = url.searchParams;
    const body = init.body ? JSON.parse(init.body) : null;
    const reply = (data, status = 200) => ({ok: status < 300, status, json: async () => data});
    seen.push([at, body]);
    if (at === 'GET auth-files') return reply({files: list()});
    if (at === 'GET auth-files/download') return reply(disk.get(q.get('name')));
    if (at === 'GET auth-files/models') return reply({models: [{id: 'wb/hy3'}]});
    if (at === 'POST auth-files') { disk.set(q.get('name'), body); return reply({}); }
    if (at === 'DELETE auth-files') { disk.delete(q.get('name')); return reply({}); }
    if (at === 'PATCH auth-files/status') { disk.get(body.name).disabled = body.disabled; return reply({}); }
    if (at === 'GET openai-compatibility') return reply({'openai-compatibility': []});
    if (/^GET (claude|gemini)-api-key$/.test(at)) return reply({[route]: []});
    if (/-auth-url$/.test(route)) return reply({status: 'ok', url: 'https://www.workbuddy.cn/login', state: `st-${route}`});
    if (at === 'GET get-auth-status') return reply({status: state.login});
    if (at === 'GET api-keys') return reply({'api-keys': [key]});
    if (at === 'GET routing/strategy') return reply({strategy: 'round-robin'});
    if (at === 'PUT routing/strategy') return reply({});
    if (at === 'POST plugins/cpa-workbuddy/transfer/import') {
      for (const [i, record] of JSON.parse(body.text).entries()) if (body.indexes.includes(i)) disk.set(`workbuddy-${record.uid}.json`, {type: 'workbuddy', site: /\.ai$/.test(record.domain) ? 'workbuddy-ai' : 'workbuddy', uid: record.uid, display_name: record.nickname, access_token: record.access_token, refresh_token: record.refresh_token, domain: record.domain});
      return reply({imported: body.indexes.length, skipped: 0, duplicated: 0});
    }
    if (at === 'POST plugins/cpa-workbuddy/transfer/export') return reply({accounts: body.auth_indexes.map(index => { const file = disk.get(index); return {access_token: file.access_token, refresh_token: file.refresh_token, uid: file.uid, domain: file.domain}; })});
    return reply({error: 'no'}, 404);
  };
  return {impl, disk, seen, state, core: createCore({base: 'http://c', password: 'p', fetchImpl: impl})};
}

function rig(mainFiles = {}, extraFiles = {}) {
  const db = new DatabaseSync(':memory:'), a = fake(mainFiles), b = fake(extraFiles, {key: 'extra-key'});
  const main = createPlatforms({core: a.core, db});
  return {a, b, platforms: createRelayPlatforms({main, core: b.core, db, gateway: 'http://extra:8318'})};
}
const buddy = (uid, site = 'workbuddy') => ({type: 'workbuddy', site, uid, display_name: `用户${uid}`, access_token: `tok-${uid}`, refresh_token: 'tok-r', domain: site === 'workbuddy' ? 'copilot.tencent.com' : 'www.workbuddy.ai'});
const file = (name, data) => ({name, content: JSON.stringify(data)});

test('CodeBuddy and Kiro sit next to the old platforms, split by site, without a second set of custom ones', async () => {
  const r = rig({'codex-a@x.com.json': {type: 'codex', email: 'a@x.com'}}, {'workbuddy-1.json': buddy('1'), 'workbuddy-2.json': buddy('2', 'workbuddy-ai'), 'kiro-1.json': {type: 'kiro', refreshToken: 'tok-k'}});
  const {platforms, message} = await r.platforms.all();
  assert.equal(message, '');
  assert.deepEqual(['codex', 'codebuddy', 'codebuddy-ai', 'kiro'].map(id => platforms.filter(row => row.id === id).map(row => row.total)), [[1], [1], [1], [1]]);
  assert.equal(platforms.filter(row => row.id === 'claude').length, 1);
  assert.equal(platforms.find(row => row.id === 'kiro').can.aliases, false, '这几个平台没有模型映射页');
  const [account] = await r.platforms.accounts('codebuddy');
  assert.equal(account.state, 'ready');
  assert.doesNotMatch(JSON.stringify(await r.platforms.accounts('codebuddy')), /tok-/);
  assert.deepEqual(await r.platforms.models('codebuddy'), ['wb/hy3']);
  await r.platforms.edit('codebuddy-ai', {ids: [(await r.platforms.accounts('codebuddy-ai'))[0].id], enabled: false});
  assert.equal(r.b.disk.get('workbuddy-2.json').disabled, true);
});

test('login goes to the second core, and lines built from these platforms point at it', async () => {
  const r = rig();
  const started = await r.platforms.login('codebuddy-ai');
  assert.equal(started.flow, 'device');
  assert.ok(r.b.seen.some(([at]) => at === 'GET workbuddy-ai-auth-url'));
  assert.equal((await r.platforms.loginState('codebuddy-ai', started.loginId)).state, 'waiting');
  r.b.state.login = 'ok';
  assert.equal((await r.platforms.loginState('codebuddy-ai', started.loginId)).state, 'done');
  assert.equal(r.platforms.gateway('kiro'), 'http://extra:8318');
  assert.equal(await r.platforms.gatewayKey('kiro'), 'extra-key');
  assert.equal(r.platforms.gateway('codex'), undefined);
  assert.equal(await r.platforms.gatewayKey('codex'), 'gate-key');
  assert.throws(() => r.platforms.aliases('kiro'), {code: 'NOT_SUPPORTED'});
});

const bundle = {schema: 'cle-console.account-transfer', version: 1, platforms: {
  codex: {exported_data: [{type: 'codex', email: 'c@x.com', access_token: 'tok-c'}]},
  workbuddy: {exported_data: [{uid: '7', nickname: '七', access_token: 'tok-7', refresh_token: 'tok-r7', expires_at: 1900000000}]},
  codebuddy: {exported_data: [{uid: '8', access_token: 'tok-8', domain: 'www.codebuddy.ai'}]},
  kiro: {exported_data: [{email: 'k@x.com', access_token: 'tok-ka', refresh_token: 'tok-kr', client_id: 'cid', idc_region: 'us-east-1', expires_at: 1900000000}]},
}};

test('a desktop bundle is split: ours go to the second core, the rest to the main one', async () => {
  const r = rig();
  const preview = await r.platforms.previewImport([file('all.json', bundle)]);
  assert.deepEqual(preview.items.map(item => [item.platform, item.state]).sort(), [['codebuddy', 'new'], ['codebuddy-ai', 'new'], ['codex', 'new'], ['kiro', 'new']]);
  assert.doesNotMatch(JSON.stringify(preview), /tok-/);
  assert.equal(r.b.disk.size, 0, 'preview writes nothing');
  const out = await r.platforms.importFiles([file('all.json', bundle)]);
  assert.deepEqual([out.added.length, out.failed.length, r.a.disk.size, r.b.disk.size], [4, 0, 1, 3]);
  const kiro = [...r.b.disk.values()].find(item => item.type === 'kiro');
  assert.deepEqual([kiro.accessToken, kiro.refreshToken, kiro.clientId, kiro.authMethod, kiro.idcRegion, kiro.expiresAt], ['tok-ka', 'tok-kr', 'cid', 'builder-id', 'us-east-1', new Date(1900000000e3).toISOString()]);
  const again = await r.platforms.importFiles([file('all.json', bundle)]);
  assert.deepEqual([again.added.length, again.skipped.length, r.b.disk.size], [0, 4, 3], 'importing twice adds nothing');
});

test('a bad address, a bad region or a missing uid is refused, and nothing is written', async () => {
  const r = rig();
  const out = await r.platforms.importFiles([file('x.json', [
    {uid: '1', access_token: 'tok-1', domain: 'evil.example'},
    {type: 'kiro', refreshToken: 'tok-2', region: 'evil.example/'},
    {type: 'workbuddy', access_token: 'tok-3'},
  ])]);
  assert.equal(out.added.length, 0);
  assert.equal(out.failed.length, 3);
  assert.equal(r.b.disk.size, 0);
  assert.doesNotMatch(JSON.stringify(out), /tok-/);
});

test('export: one platform, then everything in the desktop bundle, and it imports back', async () => {
  const r = rig({'codex-a@x.com.json': {type: 'codex', email: 'a@x.com', access_token: 'tok-a'}}, {'workbuddy-1.json': buddy('1'), 'kiro-1.json': {type: 'kiro', refreshToken: 'tok-k', accessToken: 'tok-ka', clientId: 'c', proxy_url: 'http://u:pw@h'}});
  const one = await r.platforms.exportAccounts({platform: 'kiro'});
  assert.equal(one.count, 1);
  assert.equal(one.data[0].proxy_url, undefined);
  const all = await r.platforms.exportAccounts({});
  assert.deepEqual(Object.keys(all.data.platforms).sort(), ['codebuddy_cn', 'codex', 'kiro']);
  assert.equal(all.count, 3);
  const fresh = rig();
  const back = await fresh.platforms.importFiles([file('all.json', all.data)]);
  assert.deepEqual([back.added.length, back.failed.length], [3, 0]);
});

test('with the second core down the old platforms keep working and these say why', async () => {
  const r = rig({'codex-a@x.com.json': {type: 'codex', email: 'a@x.com', access_token: 'tok-a'}});
  r.b.state.down = true;
  const {platforms, message} = await r.platforms.all();
  assert.equal(message, '');
  assert.match(platforms.find(row => row.id === 'kiro').message, /没有回应/);
  assert.equal(platforms.find(row => row.id === 'codex').total, 1);
  assert.equal((await r.platforms.exportAccounts({})).count, 1);
});
