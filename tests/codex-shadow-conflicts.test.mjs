import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as bridge from '../services/mode-architecture/engines-bridge.mjs';

test('backs up only conflicting SQLite sidecars, preserving data and staying idempotent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-shadow-'));
  const real = path.join(root, '.codex'), shadow = path.join(root, '.codex-metre-pinkie');
  try {
    fs.mkdirSync(real); fs.mkdirSync(shadow);
    for (const name of ['state_5.sqlite', 'thread_history_1.sqlite', 'other.sqlite-shm']) fs.writeFileSync(path.join(real, name), 'real');
    for (const [name, data] of [['state_5.sqlite-shm', 'shm'], ['state_5.sqlite-wal', 'nonempty wal'], ['thread_history_1.sqlite-journal', 'journal'], ['other.sqlite-shm', 'same name'], ['unrelated.sqlite-wal', 'leave'], ['auth.json', 'login']]) fs.writeFileSync(path.join(shadow, name), data);
    fs.mkdirSync(path.join(shadow, 'tmp'));
    try { fs.symlinkSync(path.join(real, 'state_5.sqlite'), path.join(shadow, 'state_5.sqlite-journal'), 'file'); }
    catch (error) { if (!['EPERM', 'EACCES'].includes(error.code)) throw error; }
    assert.equal(typeof bridge.backupCodexShadowConflicts, 'function');
    assert.equal(bridge.backupCodexShadowConflicts(real, shadow), 4);
    const backups = fs.readdirSync(path.join(shadow, '.pinkie-conflict-backup'));
    assert.equal(backups.length, 1);
    const backup = path.join(shadow, '.pinkie-conflict-backup', backups[0]);
    for (const [name, data] of [['state_5.sqlite-shm', 'shm'], ['state_5.sqlite-wal', 'nonempty wal'], ['thread_history_1.sqlite-journal', 'journal'], ['other.sqlite-shm', 'same name']]) {
      assert.equal(fs.existsSync(path.join(shadow, name)), false);
      assert.equal(fs.readFileSync(path.join(backup, name), 'utf8'), data);
    }
    assert.equal(fs.readFileSync(path.join(shadow, 'unrelated.sqlite-wal'), 'utf8'), 'leave');
    assert.equal(fs.readFileSync(path.join(shadow, 'auth.json'), 'utf8'), 'login');
    if (fs.existsSync(path.join(shadow, 'state_5.sqlite-journal'))) assert.equal(fs.lstatSync(path.join(shadow, 'state_5.sqlite-journal')).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(path.join(real, 'state_5.sqlite'), 'utf8'), 'real');
    assert.equal(bridge.backupCodexShadowConflicts(real, shadow), 0);
    assert.deepEqual(fs.readdirSync(path.join(shadow, '.pinkie-conflict-backup')), backups);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('a stopped service sees the repaired shadow before startup', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-before-start-'));
  const real = path.join(home, '.codex'), shadow = path.join(home, '.codex-metre-pinkie');
  try {
    fs.mkdirSync(real); fs.mkdirSync(shadow);
    fs.writeFileSync(path.join(real, 'state_5.sqlite'), 'db');
    fs.writeFileSync(path.join(shadow, 'state_5.sqlite-wal'), 'wal');
    const methods = new Map();
    const service = {root: home, home, status: () => ({running: false})};
    const engine = bridge.registerEngineBridge({logger: {}}, {service, register: (_, name, fn) => methods.set(name, fn),
      ensureRunning: async () => { assert.equal(fs.existsSync(path.join(shadow, 'state_5.sqlite-wal')), false); throw new Error('startup checked'); }});
    engine.homeDir = home;
    engine.sessions.set('agent:metre:test', {engine: 'codex-pinkie', model: 'gw/model'});
    await assert.rejects(methods.get('pinkie.engines.say')({sessionKey: 'agent:metre:test', text: 'hello'}), /startup checked/);
  } finally { fs.rmSync(home, {recursive: true, force: true}); }
});

test('an already configured instance is reconciled again after backup', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-reconcile-'));
  const real = path.join(home, '.codex'), shadow = path.join(home, '.codex-metre-pinkie');
  const calls = [];
  class Relay { async start() {} baseUrl = 'http://127.0.0.1:1234'; token = 'session-pass-0123456789abcdef'; }
  const config = {models: {providers: {gw: {baseUrl: 'http://127.0.0.1:1466/v1', apiKey: 'fake-key', models: [{id: 'claude-opus-5-5'}]}}}};
  const engine = new bridge.EngineBridge({service: {root: home, home}, homeDir: home, pinkieConfig: () => config, RelayImpl: Relay});
  let saved = null;
  engine.settings = async () => ({providerInstances: saved ? {'codex-pinkie': saved} : {}});
  engine.call = async (method, payload) => { calls.push(method); if (method === 'server.updateSettings') saved = payload.providerInstanceMutation.instance; };
  try {
    fs.mkdirSync(real); fs.writeFileSync(path.join(real, 'state_5.sqlite'), 'db');
    await engine.ensureCodexPinkie();
    fs.writeFileSync(path.join(shadow, 'state_5.sqlite-shm'), 'shm');
    calls.length = 0;
    await engine.ensureCodexPinkie();
    assert.deepEqual(calls, ['server.updateSettings', 'server.refreshProviders']);
    assert.equal(fs.existsSync(path.join(shadow, 'state_5.sqlite-shm')), false);
    calls.length = 0;
    await engine.ensureCodexPinkie();
    assert.deepEqual(calls, []);
  } finally { fs.rmSync(home, {recursive: true, force: true}); }
});
