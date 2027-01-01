// 云端与桌面用户资料自由度测试：头像(JPEG/PNG/预置印章)、昵称(1-40)、称呼(0-24)、简介(0-120)、配色、冲突检测与云端同步。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {DatabaseSync} from 'node:sqlite';
import {createCloudProfile, validAvatar, normalizeAccent} from '../services/cloud-link/profile.mjs';
import {createProfile} from '../services/mode-architecture/phone-profile.mjs';
import {createModelSetup} from '../services/mode-architecture/model-setup.mjs';
import {createOfficialService, OFFICIAL_BASE} from '../services/mode-architecture/official-service.mjs';

class TestHttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function makePngB64(width, height) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4); ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; ihdrData[9] = 6;
  const crc = Buffer.alloc(4);
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, crc, iend]).toString('base64');
}

function makeJpegB64(width, height) {
  const soi = Buffer.from([0xff, 0xd8]);
  // SOF0 marker with 17-byte segment: length(2) + precision(1) + h(2) + w(2) + nf(1) + 3*3 components
  const sof = Buffer.alloc(19);
  sof[0] = 0xff; sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0x00]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, sof, sos, eoi]).toString('base64');
}

test('cloud-link profile validates JPEG/PNG/presets, accents, lengths, concurrency, and relay name sync', async () => {
  const db = new DatabaseSync(':memory:');
  let clock = 1_700_000_000_000;
  const relayUpdates = [];
  const store = createCloudProfile({
    db,
    HttpError: TestHttpError,
    now: () => clock,
    lookupUser: async id => ({id, username: `user_${id}`, display_name: '初始昵称'}),
    updateRelayName: async (id, name) => { relayUpdates.push({id, name}); },
  });

  const initial = await store.read(42);
  assert.deepEqual(initial, {
    displayName: '初始昵称',
    callName: '',
    bio: '',
    avatar: '',
    accent: 'rose',
    style: 'auto',
    revision: 'init-42',
    updatedAt: 0,
  });

  const png256 = makePngB64(256, 256);
  const jpg192 = makeJpegB64(192, 192);
  assert.equal(validAvatar(png256), true);
  assert.equal(validAvatar(jpg192), true);
  assert.equal(validAvatar('preset:cupcake'), true);
  assert.equal(validAvatar('preset:nonexistent'), false);
  assert.equal(validAvatar(makePngB64(64, 128)), false);
  assert.equal(validAvatar(makePngB64(32, 32)), false);
  assert.equal(validAvatar(makePngB64(600, 600)), false);
  assert.equal(validAvatar('https://evil.example/a.png'), false);
  assert.equal(normalizeAccent('#AbCdEf'), '#abcdef');
  assert.equal(normalizeAccent('cobalt'), 'cobalt');
  assert.equal(normalizeAccent('invalid'), null);

  clock += 1000;
  const saved = await store.write(42, {
    displayName: '  阿琪的小屋  ',
    callName: '小琪',
    bio: '喜欢写代码\n和吃小蛋糕',
    avatar: png256,
    accent: '#2B5B84',
    style: 'short',
    revision: initial.revision,
  });
  assert.equal(saved.displayName, '阿琪的小屋');
  assert.equal(saved.callName, '小琪');
  assert.equal(saved.bio, '喜欢写代码 和吃小蛋糕');
  assert.equal(saved.avatar, png256);
  assert.equal(saved.accent, '#2b5b84');
  assert.equal(saved.style, 'short');
  assert.equal(saved.updatedAt, clock);
  assert.deepEqual(relayUpdates, [{id: 42, name: '阿琪的小屋'}]);

  // Stale revision rejected with 409; force:true succeeds.
  await assert.rejects(
    store.write(42, {displayName: '旧版本', revision: 'stale-rev'}),
    err => err instanceof TestHttpError && err.status === 409 && err.code === 'PROFILE_CONFLICT',
  );
  clock += 1000;
  const forced = await store.write(42, {avatar: 'preset:star', accent: 'sage', force: true});
  assert.equal(forced.displayName, '阿琪的小屋');
  assert.equal(forced.avatar, 'preset:star');
  assert.equal(forced.accent, 'sage');

  // Invalid payloads rejected with 400 BAD_PROFILE.
  const badCases = [
    {displayName: '   '},
    {displayName: '字'.repeat(41)},
    {displayName: '有\n换行'},
    {callName: '称'.repeat(25)},
    {bio: '简'.repeat(121)},
    {avatar: 'preset:unknown'},
    {avatar: makePngB64(100, 200)},
    {accent: '#12345z'},
    {style: 'verbose'},
  ];
  for (const bad of badCases) {
    await assert.rejects(
      store.write(42, {...bad, revision: forced.revision}),
      err => err instanceof TestHttpError && err.status === 400 && err.code === 'BAD_PROFILE',
    );
  }
});

test('desktop phone-profile supports extended fields, partial saves, callName preference, and remote merge', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-profile-ext-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const user = {username: 'alice', displayName: 'Alice'};
  const profile = createProfile(root, () => user);

  const first = profile.get();
  const png = makePngB64(128, 128);
  const saved = profile.save({
    displayName: '小爱丽丝',
    callName: '爱丽丝',
    bio: '天天开心',
    avatar: png,
    accent: 'sakura',
    style: 'steps',
    revision: first.revision,
  });
  assert.equal(saved.callName, '爱丽丝');
  assert.equal(saved.bio, '天天开心');
  assert.equal(saved.avatar, png);
  assert.equal(saved.accent, 'sakura');
  assert.match(profile.preference(), /称呼用户为「爱丽丝」/);
  assert.match(profile.preference(), /分步/);

  // Partial update preserves unspecified fields.
  const partial = profile.save({displayName: '小爱丽丝2', revision: saved.revision});
  assert.equal(partial.callName, '爱丽丝');
  assert.equal(partial.bio, '天天开心');
  assert.equal(partial.avatar, png);
  assert.equal(partial.accent, 'sakura');

  // Older remote timestamp is ignored; newer remote timestamp is merged.
  const ignored = profile.applyRemote({
    displayName: '过时远端',
    avatar: 'preset:cat',
    updatedAt: partial.updatedAt - 10_000,
    revision: 'old-remote',
  });
  assert.equal(ignored.displayName, '小爱丽丝2');

  const merged = profile.applyRemote({
    displayName: '手机改的名字',
    callName: '小宝',
    bio: '来自手机端',
    avatar: 'preset:pinkie',
    accent: '#336699',
    style: 'short',
    updatedAt: partial.updatedAt + 5000,
    revision: 'new-remote',
  });
  assert.equal(merged.displayName, '手机改的名字');
  assert.equal(merged.callName, '小宝');
  assert.equal(merged.avatar, 'preset:pinkie');
  assert.equal(merged.accent, '#336699');
  assert.equal(profile.get().revision, 'new-remote');
});

test('official-service syncs profile with cloud-link and degrades gracefully when cloud is unreachable', async t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-profile-'));
  t.after(() => fs.rmSync(stateDir, {recursive: true, force: true}));
  let cloudProfile = {
    displayName: '云端名字',
    callName: '云宝',
    bio: '多端同步简介',
    avatar: 'preset:ribbon',
    accent: 'cobalt',
    style: 'short',
    revision: 'cloud-rev-1',
    updatedAt: Date.now() + 5000,
  };
  let failCloud = false;
  const putPayloads = [];
  const fetchImpl = async (url, init) => {
    assert.ok(url.startsWith(`${OFFICIAL_BASE}/`));
    const {pathname} = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (pathname === '/api/user/login') return {ok: true, status: 200, text: async () => JSON.stringify({success: true, data: {access_token: 'jwt', user: {id: 9, username: 'demo'}}})};
    if (pathname === '/api/token/' && init.method === 'GET') return {ok: true, status: 200, text: async () => JSON.stringify({success: true, data: {items: []}})};
    if (pathname === '/api/token/' && init.method === 'POST') return {ok: true, status: 200, text: async () => JSON.stringify({success: true})};
    if (pathname === '/v1/models') return {ok: true, status: 200, text: async () => JSON.stringify({data: [{id: 'hy4-flash'}]})};
    if (pathname === '/api/user/auth/logout') return {ok: true, status: 200, text: async () => JSON.stringify({success: true})};
    if (pathname === '/api/usage/token/') return {ok: true, status: 200, text: async () => JSON.stringify({data: {user_quota: {total_available: 100_000}}})};
    if (pathname === '/pinkie/v1/devices') {
      return {ok: true, status: 200, text: async () => JSON.stringify({device: {id: 'dev-1'}, key: 'sk-device-key', link_token: 'lnk-tok'})};
    }
    if (pathname === '/pinkie/v1/membership') return {ok: false, status: 404, text: async () => '{}'};
    if (pathname === '/pinkie/v1/profile' && init.method === 'GET') {
      if (failCloud) throw new TypeError('offline');
      return {ok: true, status: 200, text: async () => JSON.stringify(cloudProfile)};
    }
    if (pathname === '/pinkie/v1/profile' && init.method === 'PUT') {
      if (failCloud) throw new TypeError('offline');
      putPayloads.push(body);
      cloudProfile = {...cloudProfile, ...body, revision: 'cloud-rev-2', updatedAt: Date.now() + 10_000};
      return {ok: true, status: 200, text: async () => JSON.stringify(cloudProfile)};
    }
    throw new Error(`unexpected ${init.method} ${pathname}`);
  };

  let cfg = {};
  const config = {current: () => cfg, async mutateConfigFile({mutate}) { const d = structuredClone(cfg); await mutate(d); cfg = d; return {nextConfig: d}; }};
  const setup = createModelSetup({config, stateDir, fetchImpl});
  const service = createOfficialService({
    config,
    setup,
    stateDir,
    fetchImpl,
    phoneOptions: {startLink: () => ({phones: 0, stop() {}}), slot: {}, issueToken: async () => ({token: 'b', expiresAtMs: 5})},
  });

  await service.login({username: 'demo', password: 'secret-password'});
  const fetched = await service.profileGet();
  assert.equal(fetched.displayName, '云端名字');
  assert.equal(fetched.avatar, 'preset:ribbon');
  assert.equal(fetched.accent, 'cobalt');

  const status = await service.status();
  assert.equal(status.displayName, '云端名字');
  assert.equal(status.avatar, 'preset:ribbon');
  assert.equal(status.accent, 'cobalt');
  assert.equal(status.callName, '云宝');

  const updated = await service.profileSave({
    displayName: '电脑新昵称',
    callName: '队长',
    bio: '电脑端更新',
    avatar: makeJpegB64(256, 256),
    accent: 'plum',
    style: 'steps',
    revision: fetched.revision,
  });
  assert.equal(updated.displayName, '电脑新昵称');
  assert.equal(updated.accent, 'plum');
  assert.equal(putPayloads.length, 1);
  assert.equal(putPayloads[0].displayName, '电脑新昵称');

  // Offline cloud still allows local save without throwing.
  failCloud = true;
  const localOnly = await service.profileSave({
    displayName: '离线保存',
    revision: updated.revision,
  });
  assert.equal(localOnly.displayName, '离线保存');
});

test('desktop laolao-profile-editor exposes Pinkie.profileEditor without leaking window.__ globals', () => {
  const source = fs.readFileSync(new URL('../ui/injections/laolao-profile-editor.js', import.meta.url), 'utf8');
  const win = {Pinkie: {}};
  const sandbox = {window: win, document: {createElement: tag => ({tagName: tag.toUpperCase(), style: {}, dataset: {}})}, CustomEvent: class {}, console};
  vm.runInNewContext(source, sandbox);
  const api = win.Pinkie.profileEditor;
  assert.ok(api && typeof api.open === 'function' && typeof api.paintFace === 'function');
  assert.equal(api.presets.length, 8);
  assert.equal(api.accents.length, 6);
  assert.equal(api.resolveAccent('cobalt'), '#2f4bb0');
  assert.equal(api.resolveAccent('#123456'), '#123456');
  assert.equal(api.resolveAccent('not-a-color'), '');
  assert.deepEqual(Object.keys(win).filter(k => k.startsWith('__')), []);

  const node = {
    dataset: {},
    style: {removeProperty(k) { delete this[k]; }},
    firstChild: null,
    innerHTML: '',
    textContent: '',
    replaceChildren(...children) { this.firstChild = children[0] || null; },
  };
  api.paintFace(node, {name: '阿琪', avatar: 'preset:cupcake', accent: 'sakura'});
  assert.equal(node.style.background, '#c95484');
  assert.match(node.innerHTML, /<svg viewBox="0 0 24 24"/);
  api.paintFace(node, {name: '阿琪', avatar: makePngB64(128, 128), accent: 'rose'});
  assert.equal(node.style.background, undefined);
  assert.ok(node.firstChild && node.firstChild.tagName === 'IMG');
  assert.match(node.firstChild.src, /^data:image\/png;base64,/);
});
