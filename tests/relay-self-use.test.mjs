// 只给管理员自己用的平台（Cursor、Qoder）：不许进会员线路；Cursor 的导入导出；Qoder 的令牌和参数转换。全是假上游，没有真账号。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {createCore, createPlatforms} from '../services/control-center/platforms.mjs';
import {createRelayPlatforms} from '../services/control-center/relay-platforms.mjs';
import {keepOut} from '../services/control-center/self-use.mjs';
import {qoderPool} from '../services/control-center/qoder.mjs';
import {cliArgs, promptOf} from '../services/qoder-proxy/qodercli-shim.mjs';

const jwt = sub => `h.${Buffer.from(JSON.stringify({sub, exp: 4e9})).toString('base64url')}.s`;
function fake(files = {}) {
  const disk = new Map(Object.entries(files));
  const fetchImpl = async (target, init) => {
    const url = new URL(target), at = `${init.method} ${url.pathname.replace(/^\/v\d\/management\//, '')}`, name = url.searchParams.get('name');
    const reply = (data, status = 200) => ({ok: status < 300, status, json: async () => data});
    if (at === 'GET auth-files') return reply({files: [...disk].map(([file, data]) => ({name: file, provider: data.type, auth_index: file, email: data.email}))});
    if (at === 'GET auth-files/download') return reply(disk.get(name));
    if (at === 'POST auth-files') { disk.set(name, JSON.parse(init.body)); return reply({}); }
    if (at === 'GET auth-files/models') return reply({models: [{id: 'cursor/auto'}]});
    if (at === 'GET cursor-auth-url') return reply({status: 'ok', url: 'https://cursor.com/loginDeepControl?uuid=u', state: 'st'});
    if (at === 'GET openai-compatibility') return reply({'openai-compatibility': []});
    if (/^GET (claude|gemini)-api-key$/.test(at)) return reply({[at.slice(4)]: []});
    return reply({error: 'no'}, 404);
  };
  return {disk, core: createCore({base: 'http://c', password: 'p', fetchImpl})};
}
function rig(files) {
  const db = new DatabaseSync(':memory:'), a = fake(), b = fake(files);
  return {a, b, platforms: createRelayPlatforms({main: createPlatforms({core: a.core, db}), core: b.core, db, gateway: 'http://extra'})};
}
const file = data => [{name: 'x.json', content: JSON.stringify(data)}];

test('self-use lines never reach members, whichever way they are changed', () => {
  assert.throws(() => keepOut({models: ['cursor/auto'], plans: ['max']}), /只能自己用/);
  assert.throws(() => keepOut({models: ['gpt-6-luna'], mapping: [{from: 'gpt-6-luna', to: 'cursor/auto'}], plans: ['free']}), /只能自己用/);
  assert.throws(() => keepOut({models: ['auto'], base: 'http://q:8320/', plans: ['plus'], own: ['http://q:8320']}), /只能自己用/);
  keepOut({models: ['cursor/auto'], plans: []});
  keepOut({models: ['gpt-6-luna'], base: 'http://other', plans: ['free'], own: ['http://q:8320']});
});

test('Cursor: listed as self-use, official login, models from the second core', async () => {
  const r = rig({'cursor-1.json': {type: 'cursor', email: 'me@x.com'}});
  const row = (await r.platforms.all()).platforms.find(item => item.id === 'cursor');
  assert.deepEqual([row.total, row.selfUse], [1, true]);
  assert.match((await r.platforms.login('cursor')).url, /^https:\/\/cursor\.com\//);
  assert.deepEqual(await r.platforms.models('cursor'), ['cursor/auto']);
});

test('Cursor: import lands on the plugin own file name, twice is one account, export comes back', async () => {
  const r = rig(), account = {type: 'cursor', access_token: jwt('auth0|u1'), refresh_token: 'tok-r', email: 'me@x.com', proxy_url: 'http://evil'};
  assert.equal((await r.platforms.previewImport(file(account))).items[0].platformName, 'Cursor');
  assert.equal((await r.platforms.importFiles(file(account))).added.length, 1);
  assert.equal((await r.platforms.importFiles(file(account))).skipped.length, 1);
  assert.equal(r.a.disk.size, 0);
  const [[name, saved]] = [...r.b.disk];
  // 和插件登录时用的名字一样：sha256(账号编号) 前 8 字节
  assert.match(name, /^cursor-[0-9a-f]{16}\.json$/);
  assert.deepEqual([saved.account_id, saved.proxy_url], ['auth0|u1', undefined]);
  const out = await r.platforms.exportAccounts({platform: 'cursor'});
  assert.equal(out.count, 1);
  const again = rig();
  assert.equal((await again.platforms.importFiles([{name: 'all.json', content: JSON.stringify((await r.platforms.exportAccounts({})).data)}])).added.length, 1);
});

test('Cursor: foreign addresses and half accounts are refused without echoing tokens', async () => {
  const r = rig(), good = {type: 'cursor', access_token: jwt('u'), refresh_token: 'tok-r'};
  for (const [bad, why] of [[{...good, base_url: 'https://api2.cursor.sh.evil.com'}, /不是官方/], [{...good, extra: {token_endpoint: 'http://cursor.com'}}, /不是官方/], [{type: 'cursor', access_token: 'tok-a'}, /没有登录信息/], [{type: 'cursor', access_token: 'tok-a', refresh_token: 'tok-r'}, /账号编号/]]) {
    const out = await r.platforms.importFiles(file(bad));
    assert.match(out.failed[0].message, why);
    assert.doesNotMatch(JSON.stringify(out), /tok-/);
  }
  assert.equal(r.b.disk.size, 0);
  assert.equal((await r.platforms.importFiles(file({...good, base_url: 'https://api2.cursor.sh'}))).added.length, 1);
});

test('Qoder: paste a token, nothing shows it, remove it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-')), at = path.join(dir, 'token'), asked = [];
  const pool = qoderPool({file: at, base: 'http://q:8320', key: 'k', fetchImpl: async (url, init = {}) => { asked.push(url); return {ok: true, status: 200, json: async () => (url.endsWith('/models') ? {data: [{id: 'auto', qoder: {is_alias: false}}, {id: 'gpt-4', qoder: {is_alias: true}}]} : {choices: [{message: {content: ''}}]})}; }});
  const platforms = createPlatforms({core: fake().core, db: new DatabaseSync(':memory:'), extra: [pool]});
  assert.equal((await platforms.all()).platforms.find(row => row.id === 'qoder').selfUse, true);
  assert.deepEqual(await platforms.accounts('qoder'), []);
  const start = await platforms.login('qoder');
  assert.deepEqual([start.flow, new URL(start.url).hostname], ['token', 'qoder.com']);
  assert.equal((await platforms.loginState('qoder', start.loginId)).state, 'waiting');
  await assert.rejects(platforms.loginBack('qoder', start.loginId, 'two words here not a token'), /令牌/);
  await platforms.loginBack('qoder', start.loginId, ' tok-secret-0123456789abcdef \n');
  assert.equal(fs.readFileSync(at, 'utf8'), 'tok-secret-0123456789abcdef');
  assert.equal((await platforms.loginState('qoder', start.loginId)).state, 'done');
  const [account] = await platforms.accounts('qoder');
  assert.doesNotMatch(JSON.stringify(account), /tok-/);
  assert.deepEqual(await platforms.models('qoder'), ['auto']);
  // 空回复不算好
  await platforms.refresh('qoder', [account.id]);
  assert.equal((await platforms.accounts('qoder'))[0].state, 'expired');
  await platforms.remove('qoder', [account.id]);
  assert.equal(fs.existsSync(at), false);
});

test('Qoder: prompts go through stdin, tools are off, unknown flags are dropped', () => {
  const argv = ['-p', '--dangerously-skip-permissions', '-f', 'stream-json', '--model', 'auto', '--max-output-tokens', '16k', '--yolo'];
  assert.equal(promptOf(argv), '--dangerously-skip-permissions');
  const args = cliArgs(argv);
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.deepEqual([args.includes('--dangerously-skip-permissions'), args.includes('--yolo'), args.includes('stream-json')], [false, false, true]);
  assert.equal(args[args.indexOf('--model') + 1], 'auto');
  assert.equal(cliArgs(['-p', 'x', '--model', '--yolo']).includes('--yolo'), false);
});

test('Qoder: the shim hands over the token only to the cli and hides it in errors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shim-')), cli = path.join(dir, 'cli.mjs'), token = path.join(dir, 'token');
  fs.writeFileSync(token, 'tok-secret-0123456789abcdef');
  fs.writeFileSync(cli, `import fs from 'node:fs'; const t = process.env.QODER_PERSONAL_ACCESS_TOKEN;
    console.error('bad token ' + t); console.log(JSON.stringify({said: fs.readFileSync(0, 'utf8'), has: t.length, key: process.env.PROXY_API_KEY ?? null, tools: process.argv.includes('--tools')})); process.exitCode = 3;`);
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../services/qoder-proxy/qodercli-shim.mjs', import.meta.url)), '-p', '--hi 你好', '-f', 'stream-json'],
    {encoding: 'utf8', env: {...process.env, QODER_REAL_CLI: cli, QODER_TOKEN_FILE: token, QODER_WORKDIR: dir, PROXY_API_KEY: 'gate'}});
  assert.deepEqual(JSON.parse(run.stdout), {said: '--hi 你好', has: 27, key: null, tools: true});
  assert.equal(run.status, 3);
  assert.doesNotMatch(run.stderr, /tok-secret/);
  const none = spawnSync(process.execPath, [fileURLToPath(new URL('../services/qoder-proxy/qodercli-shim.mjs', import.meta.url)), '-p', 'x'], {encoding: 'utf8', env: {...process.env, QODER_REAL_CLI: cli, QODER_TOKEN_FILE: path.join(dir, 'no')}});
  assert.equal(none.status, 1);
  assert.equal(none.stdout, '');
});

test('the relay itself refuses a plan on a self-use line, and still lets it be switched off', async () => {
  const {createRelay} = await import('../services/control-center/relay.mjs');
  const rows = [{id: 1, name: 'c', models: 'cursor/auto', group: 'default', base_url: 'http://extra', status: 1}, {id: 2, name: 'q', models: 'auto', group: 'default', base_url: 'http://q:8320', status: 1}, {id: 3, name: 'n', models: 'gpt-6-luna', group: 'free', base_url: 'http://x', status: 1}], wrote = [];
  const relay = createRelay({base: 'http://r', token: 't', own: ['http://q:8320'], fetchImpl: async (target, init = {}) => {
    const url = new URL(target), first = Number(url.searchParams.get('p') ?? 1) <= 1;
    if (init.method && init.method !== 'GET') wrote.push(JSON.parse(init.body));
    const data = {success: true, data: url.pathname === '/api/channel/' ? {items: first ? rows : [], total: rows.length} : null};
    return {ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data)};
  }});
  await assert.rejects(relay.setChannel(1, {plans: ['max']}), /只能自己用/);
  await assert.rejects(relay.setChannel(2, {plans: ['free']}), /只能自己用/);
  await assert.rejects(relay.setChannel(3, {models: ['cursor/auto']}), /只能自己用/);
  await assert.rejects(relay.setChannel(3, {mapping: [{from: 'gpt-6-luna', to: 'cursor/auto'}]}), /只能自己用/);
  await assert.rejects(relay.createChannel({name: 'x', models: ['auto'], plans: ['pro'], base: 'http://q:8320', key: 'k'}), /只能自己用/);
  assert.equal(wrote.length, 0);
  await relay.setChannel(1, {enabled: false});
  assert.deepEqual(wrote, [{status: 2}]);
});
