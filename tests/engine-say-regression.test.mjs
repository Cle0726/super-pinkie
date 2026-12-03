import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerEngineBridge} from '../services/mode-architecture/engines-bridge.mjs';

test('pinkie.engines.say retries a late local gateway registration with one launch identity', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-say-'));
  const methods = new Map(), calls = [];
  const service = {root, home: root, status: () => ({running: true}), addProject: async () => {}};
  const bridge = registerEngineBridge({logger: {}}, {service, register: (_api, name, fn) => methods.set(name, fn), ensureRunning: async () => {}});
  try {
    bridge.sessions.set('agent:metre:test', {engine: 'codex-pinkie', model: 'gw/model'});
    bridge.folderFor = () => root;
    bridge.ensureCodexPinkie = async () => ({models: [{slug: 'gw/model'}]});
    bridge.settings = async () => ({providerInstances: {'codex-pinkie': {driver: 'codex'}}});
    bridge.rpc = () => ({first: async () => ({snapshot: {projects: [{id: 'p1', workspaceRoot: root}]}})});
    bridge.call = async (method, command) => {
      if (method === 'orchestration.launchThread') {
        calls.push(command);
        if (calls.length === 1) throw new Error('No orchestration provider adapter is registered for codex-pinkie.');
        return {threadId: 't1'};
      }
      if (method === 'orchestration.getThreadProjection') return {thread: {id: 't1'}, runs: [], turnItems: []};
      throw new Error('unexpected call ' + method);
    };
    const result = await methods.get('pinkie.engines.say')({sessionKey: 'agent:metre:test', text: 'hello'});
    assert.equal(result.pref.threadId, 't1');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].commandId, calls[1].commandId);
    assert.deepEqual(calls[0].modelSelection, {instanceId: 'codex-pinkie', model: 'gw/model'});
    assert.equal(calls[1].initialMessage.text, 'hello');
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('unrelated launch failures are not retried', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-say-'));
  const methods = new Map();
  const service = {root, home: root, status: () => ({running: true}), addProject: async () => {}};
  const bridge = registerEngineBridge({logger: {}}, {service, register: (_api, name, fn) => methods.set(name, fn), ensureRunning: async () => {}});
  try {
    bridge.sessions.set('agent:metre:test', {engine: 'codex-pinkie', model: 'gw/model'});
    bridge.folderFor = () => root;
    bridge.ensureCodexPinkie = async () => ({models: [{}]});
    bridge.settings = async () => ({providerInstances: {'codex-pinkie': {driver: 'codex'}}});
    bridge.rpc = () => ({first: async () => ({snapshot: {projects: [{id: 'p1', workspaceRoot: root}]}})});
    let attempts = 0;
    bridge.call = async () => { attempts++; throw new Error('network failed'); };
    await assert.rejects(methods.get('pinkie.engines.say')({sessionKey: 'agent:metre:test', text: 'hello'}), /network failed/);
    assert.equal(attempts, 1);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
