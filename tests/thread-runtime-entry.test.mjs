import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {askToolResultText} from '../services/mode-architecture/ask.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-thread-entry-'));
for (const key of ['HOME', 'USERPROFILE', 'PINKIE_STATE_ROOT', 'OPENCLAW_STATE_DIR']) process.env[key] = root;
process.env.OPENCLAW_CONFIG_PATH = path.join(root, 'openclaw.json');
process.env.PINKIE_OPENCLAW_RUNTIME = path.join(root, 'dist');
fs.writeFileSync(process.env.OPENCLAW_CONFIG_PATH, '{}');
fs.mkdirSync(path.join(root, 'dist', 'plugin-sdk'), {recursive: true});
fs.writeFileSync(path.join(root, 'dist', 'plugin-sdk', 'gateway-runtime.js'), `
exports.createOperatorApprovalsGatewayClient = async opts => { globalThis.__testThreadClient.opts = opts; return globalThis.__testThreadClient.client; };
exports.callGatewayFromCli = async (method, options, params) => globalThis.__testThreadClient.rpc(method, params);
`);

const key = 'agent:main:thread-entry';
const question = {id: 'old-question', question: '????', options: [{label: 'A'}, {label: 'B'}]};
const history = {messages: [{role: 'user', content: '??'}, {role: 'toolResult', toolName: 'ask_user', content: [{type: 'text', text: askToolResultText(question)}]}]};
const callbacks = {};
globalThis.__testThreadClient = {
  rpc: async method => { assert.equal(method, 'chat.history'); return history; },
  client: {start() { callbacks.opts.onHelloOk(); }, stop() {}, request: async method => method === 'exec.approval.list' ? [{id: 'old-approval', request: {sessionKey: key}, createdAtMs: 1}] : []},
};
Object.defineProperty(callbacks, 'opts', {get: () => globalThis.__testThreadClient.opts});
const stateDir = path.join(root, 'sessions');
fs.mkdirSync(stateDir, {recursive: true});
fs.writeFileSync(path.join(stateDir, 'session-manage.json'), JSON.stringify({cards: {[key]: [{id: 'old-card', state: 'pending', createdAt: Date.now(), expiresAt: Date.now() + 60000}]}}));
const {default: plugin} = await import('../services/mode-architecture/index.mjs');
const hooks = new Map(), methods = new Map();
plugin.register({config: {}, logger: {info() {}, warn() {}, error() {}},
  runtime: {state: {resolveStateDir: () => root}, config: {current: () => ({})}},
  on(name, fn) { (hooks.get(name) || hooks.set(name, []).get(name)).push(fn); },
  registerGatewayMethod(name, fn, opts) { methods.set(name, {fn, opts}); }, registerTool() {}, registerHttpRoute() {},
  session: {workflow: {enqueueNextTurnInjection: async () => ({enqueued: true})}},
});
const call = async (name, params) => { let result; await methods.get(name).fn({params, respond: (ok, value, error) => { result = {ok, value, error}; }}); return result; };

test('plugin entry restores requests and tracks resolutions and interruption', async () => {
  await hooks.get('gateway_start')[0]();
  const first = await call('pinkie.thread.pending', {threadId: key});
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.deepEqual(first.value.requests.map(x => x.id).sort(), ['old-approval', 'old-card', 'old-question']);
  assert.equal(methods.get('pinkie.thread.pending').opts.scope, 'operator.admin');
  const snapshot = (await call('pinkie.thread.events', {threadId: key})).value;
  callbacks.opts.onEvent({event: 'exec.approval.resolved', payload: {id: 'old-approval', decision: 'allow-once'}});
  assert.equal((await call('pinkie.session.manage.confirm', {key, id: 'old-card', action: 'dismiss'})).ok, true);
  // Select the runtime hook, not other plugin hooks with side effects.
  hooks.get('message_received')[0]({content: 'A'}, {sessionKey: key});
  hooks.get('before_agent_run')[1]({}, {sessionKey: key});
  hooks.get('agent_end')[0]({success: false, error: 'interrupted'}, {sessionKey: key});
  const delta = (await call('pinkie.thread.events', {threadId: key, afterSequence: snapshot.snapshotSequence})).value;
  assert.equal(delta.lifecycle.state, 'interrupted');
  assert.deepEqual(delta.events.filter(x => x.kind === 'pending_request').map(x => [x.payload.id, x.payload.state]).sort(), [['old-approval', 'resolved'], ['old-card', 'cancelled'], ['old-question', 'resolved']]);
  assert.deepEqual((await call('pinkie.thread.pending', {threadId: key})).value.requests, []);
  assert.equal((await call('pinkie.thread.pending', {})).ok, false);
  hooks.get('gateway_stop')[0]();
});

test('both installers include every runtime dependency', async () => {
  const fs = await import('node:fs');
  for (const file of ['../services/mode-architecture/setup.py', '../installer/macos/apply-theme.sh']) {
    const text = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const module of ['thread-runtime.mjs', 'thread-events.mjs', 'thread-lifecycle.mjs', 'pending-requests.mjs']) assert.ok(text.includes(module), `${file}: ${module}`);
  }
});
