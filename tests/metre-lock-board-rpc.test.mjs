import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {LOCKED_ERROR, MetreLock} from '../services/mode-architecture/metre-lock.mjs';

const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-metre-lock-rpc-'));

after(() => {
  fs.rmSync(TEMP_ROOT, {recursive: true, force: true});
});

function makeLock(options = {}) {
  const dir = fs.mkdtempSync(path.join(TEMP_ROOT, 'case-'));
  return new MetreLock({
    mode: {channel: 'release', source: 'test'},
    pinkieStateRoot: dir,
    stateFile: path.join(dir, 'guard', 'metre-lock.json'),
    hashFile: path.join(dir, 'metre-lock-hash.json'),
    machineId: 'test-machine',
    ...options,
  });
}

const HASH_RECORD = {
  configured: true,
  algorithm: 'scrypt',
  N: 16384,
  r: 8,
  p: 1,
  keylen: 32,
  salt: 'a'.repeat(32),
  hash: 'b'.repeat(64),
};
const THREAD_METHODS = [
  'thread.events.replay', 'thread.events.subscribe', 'thread.events.resolvePending',
  'agents.bridge.start', 'agents.bridge.sendTurn', 'agents.bridge.stop',
  'agents.bridge.respondApproval', 'agents.bridge.getSession',
];
const METRE_THREAD_PARAMS = [
  {threadId: 'agent:metre:main'},
  {parentThreadId: 'agent:metre:main'},
  {childThreadId: 'agent:metre:child'},
  {threadIds: ['agent:main:main', 'agent:metre:main']},
];

test('锁定态拦截 metre.* 前缀，放行白名单与非 metre.* 相似前缀', () => {
  const lock = makeLock();
  assert.equal(lock.isLocked(), true);

  for (const method of [
    'metre.board.snapshot',
    'metre.board.pendingCount',
    'metre.board.externalVoices',
    'metre.custom.op',
    'pinkie.metre.board',
    '  metre.board.snapshot  ',
  ]) {
    assert.equal(lock.checkGatewayRequest(method), LOCKED_ERROR, method);
  }

  const allowed = [
    ['pinkie.guard.status', {}],
    ['pinkie.guard.metreStatus', {}],
    ['pinkie.guard.metreUnlock', {}],
    ['pinkie.guard.metreLock', {}],
    ['pinkie.metre.today', {date: '2026-12-06'}],
    ['agents.bridge.availability', {}],
    ['agents.bridge.catalog', {}],
    ['chat.send', {sessionKey: 'agent:main:main'}],
    ['metrex.board.snapshot', {}],
  ];
  for (const [method, params] of allowed) {
    assert.equal(lock.checkGatewayRequest(method, params), '', method);
  }
});

test('解锁后 metre.* 放行，重新锁定后再次拦截', async () => {
  const lock = makeLock({
    hashRecord: HASH_RECORD,
    verifyPassword: async (password) => password === 'test-password',
  });

  assert.equal(lock.isLocked(), true);
  const unlocked = await lock.unlock('test-password');
  assert.equal(unlocked.ok, true);
  assert.equal(lock.isLocked(), false);

  for (const method of [
    'metre.board.snapshot',
    'metre.board.pendingCount',
    'metre.board.externalVoices',
  ]) {
    assert.equal(lock.checkGatewayRequest(method), '', method);
  }

  lock.lock();
  assert.equal(lock.isLocked(), true);
  for (const method of [
    'metre.board.snapshot',
    'metre.board.pendingCount',
    'metre.board.externalVoices',
  ]) {
    assert.equal(lock.checkGatewayRequest(method), LOCKED_ERROR, method);
  }
});

test('锁定态拦截 thread.events.* 与 agents.bridge.* 中的 Metre threadId', () => {
  const lock = makeLock();
  assert.equal(lock.isLocked(), true);
  for (const method of THREAD_METHODS) {
    for (const params of METRE_THREAD_PARAMS) {
      assert.equal(lock.checkGatewayRequest(method, params), LOCKED_ERROR, `${method} ${JSON.stringify(params)}`);
    }
  }
});

test('锁定态拦截 pinkie.metreWeb.set，放行 pinkie.metreWeb.status', () => {
  const lock = makeLock();
  assert.equal(lock.isLocked(), true);
  assert.equal(lock.checkGatewayRequest('pinkie.metreWeb.set', {enabled: true}), LOCKED_ERROR);
  assert.equal(lock.checkGatewayRequest('pinkie.metreWeb.status', {}), '');
});

test('锁定态放行非 Metre threadId、桥接只读方法与白名单', () => {
  const lock = makeLock();
  assert.equal(lock.isLocked(), true);
  const allowed = [
    ...THREAD_METHODS.map(method => [method, {threadId: 'agent:main:main'}]),
    ...THREAD_METHODS.map(method => [method, {threadIds: ['agent:main:main']}]),
    ['agents.bridge.availability', {}],
    ['agents.bridge.catalog', {}],
    ['pinkie.guard.metreUnlock', {threadId: 'agent:metre:main'}],
    ['chat.send', {threadId: 'agent:main:main', prompt: 'inspect agent:metre:main'}],
  ];
  for (const [method, params] of allowed) {
    assert.equal(lock.checkGatewayRequest(method, params), '', `${method} ${JSON.stringify(params)}`);
  }
});

test('解锁态与开发通道放行 Metre threadId 请求及 pinkie.metreWeb.set', async () => {
  const lock = makeLock({
    hashRecord: HASH_RECORD,
    verifyPassword: async (password) => password === 'test-password',
  });
  assert.equal((await lock.unlock('test-password')).ok, true);
  for (const method of THREAD_METHODS) {
    for (const params of METRE_THREAD_PARAMS) {
      assert.equal(lock.checkGatewayRequest(method, params), '', `${method} ${JSON.stringify(params)}`);
    }
  }
  assert.equal(lock.checkGatewayRequest('pinkie.metreWeb.set', {enabled: true}), '');

  const devLock = makeLock({mode: {channel: 'dev', source: 'test'}});
  assert.equal(devLock.isLocked(), false);
  for (const method of THREAD_METHODS) {
    for (const params of METRE_THREAD_PARAMS) {
      assert.equal(devLock.checkGatewayRequest(method, params), '', `${method} ${JSON.stringify(params)}`);
    }
  }
  assert.equal(devLock.checkGatewayRequest('pinkie.metreWeb.set', {enabled: true}), '');
});
