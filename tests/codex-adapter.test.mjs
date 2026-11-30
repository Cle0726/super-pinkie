import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {CodexTransport, CodexAdapter} from '../services/mode-architecture/adapters/codex.mjs';

// This is a separate fake process, never the installed CLI or an account.
const fake = `
const readline = require('node:readline');
const send = x => process.stdout.write(JSON.stringify(x) + '\\n');
readline.createInterface({input: process.stdin}).on('line', line => {
  const x = JSON.parse(line);
  if (x.method === 'initialize') send({id:x.id,result:{}});
  if (x.method === 'thread/start') { send({method:'thread/started',params:{thread:{id:'parent'}}}); send({id:x.id,result:{thread:{id:'parent'}}}); }
  if (x.method === 'turn/start') send({id:x.id,error:{code:429,message:'rate limit',data:{resetAt:'2030-01-01T00:00:00Z'}}});
  if (x.method === 'die') process.exit(1);
  if (x.method === 'trigger/approval') { send({method:'item/commandExecution/requestApproval',id:99,params:{threadId:'parent'}}); send({id:x.id,result:{}}); }
  if (x.id === 99 && x.result) send({method:'fake/approvalResult',params:{decision:x.result.decision}});
  if (x.method === 'fail/auth') send({id:x.id,error:{code:401,message:'login expired'}});
  if (x.method === 'fail/network') send({id:x.id,error:{code:-1,message:'ECONNRESET'}});
  if (x.method === 'fail/interrupted') send({id:x.id,error:{code:-1,message:'interrupted'}});
});`;
const spawnFake = () => spawn(process.execPath, ['-e', fake], {stdio: ['pipe', 'pipe', 'ignore']});

test('local app-server handshake, notifications, and sanitized quota errors', async () => {
  const notifications = [];
  const transport = new CodexTransport({spawnImpl: spawnFake, onNotification: value => notifications.push(value)});
  try {
    await transport.open();
    assert.equal((await transport.request('thread/start')).thread.id, 'parent');
    assert.equal(notifications[0].method, 'thread/started');
    await assert.rejects(transport.request('turn/start'), error => {
      assert.deepEqual(error.failure, {class: 'usage_limit', resetAt: '2030-01-01T00:00:00Z'});
      assert.equal(error.message, 'Codex request failed');
      return true;
    });
  } finally { transport.close(); }
});

test('closing rejects pending calls', async () => {
  const transport = new CodexTransport({spawnImpl: spawnFake});
  try {
    await transport.open();
    const pending = transport.request('never/respond');
    transport.close();
    await assert.rejects(pending, /closed/);
  } finally { transport.close(); }
});


test('an exited app-server can be opened again', async () => {
  const transport = new CodexTransport({spawnImpl: spawnFake});
  try {
    await transport.open();
    await assert.rejects(transport.request('die'), /closed/);
    await transport.open();
    assert.equal((await transport.request('thread/start')).thread.id, 'parent');
  } finally { transport.close(); }
});


test('a cancelled initialization cannot close the replacement process', async () => {
  const transport = new CodexTransport({spawnImpl: spawnFake});
  try {
    const first = transport.open();
    transport.close();
    const second = transport.open();
    await assert.rejects(first, /closed/);
    await second;
    assert.equal((await transport.request('thread/start')).thread.id, 'parent');
  } finally { transport.close(); }
});


test('provider approval requests and responses travel through the fake process', async () => {
  const observed = [];
  const transport = new CodexTransport({spawnImpl: spawnFake,
    onRequest: request => transport.respond(request.id, {decision: 'accept'}),
    onNotification: notification => observed.push(notification)});
  try {
    await transport.open();
    await transport.request('trigger/approval');
    // A following request provides a protocol barrier after the approval response.
    await transport.request('thread/start');
    assert.ok(observed.some(value => value.method === 'fake/approvalResult' && value.params.decision === 'accept'));
  } finally { transport.close(); }
});

test('authentication, network, and interruption errors are classified without messages', async () => {
  const transport = new CodexTransport({spawnImpl: spawnFake});
  try {
    await transport.open();
    for (const [kind, expected] of [['auth', 'auth'], ['network', 'network'], ['interrupted', 'interrupted']]) {
      await assert.rejects(transport.request(`fail/${kind}`), error => {
        assert.deepEqual(error.failure, {class: expected});
        assert.equal(error.message, 'Codex request failed');
        return true;
      });
    }
  } finally { transport.close(); }
});


import {runAdapterTraps} from './helpers/provider-adapter-traps.mjs';
import {assertSessionRuntime} from '../services/mode-architecture/provider-adapter.mjs';

const runtimeFake = `
const readline = require('node:readline');
const send = x => process.stdout.write(JSON.stringify(x) + '\\n');
let deferredStart;
readline.createInterface({input: process.stdin}).on('line', line => {
  const x = JSON.parse(line), p = x.params || {};
  const notify = (method, params) => send({method, params:{threadId:'native-parent', turnId:'native-turn', ...params}});
  if (x.method === 'initialize') send({id:x.id,result:{}});
  if (x.method === 'thread/start' || x.method === 'thread/resume') send({id:x.id,result:{thread:{id:'native-parent'}}});
  if (x.method === 'thread/read') send({id:x.id,result:{thread:{id:'native-parent'}}});
  if (x.method === 'thread/fork') send({id:x.id,result:{thread:{id:'native-fork'}}});
  if (x.method === 'thread/rollback' || x.method === 'turn/steer' || x.method === 'turn/interrupt') send({id:x.id,result:{}});
  if (x.method === 'turn/start') { if (p.input?.[0]?.text === 'slow') deferredStart = x.id; else send({id:x.id,result:{turn:{id:'native-turn'}}}); }
  if (x.method === 'test/release' && deferredStart) { send({id:deferredStart,result:{turn:{id:'native-turn'}}}); deferredStart = null; }
  if (x.method === 'test/background/start') notify('item/started',{item:{type:'commandExecution',id:'job'}});
  if (x.method === 'test/background/end') notify('item/completed',{item:{type:'commandExecution',id:'job'}});
  if (x.method === 'test/child') notify('item/started',{item:{type:'collabAgentToolCall',receiverThreadIds:['child']}});
  if (x.method === 'test/parent/end') notify('turn/completed',{turn:{id:'native-turn',status:'completed'}});
  if (x.method === 'test/approval') send({id:99,method:'item/commandExecution/requestApproval',params:{threadId:'native-parent',turnId:'native-turn',itemId:'job'}});
  if (x.method === 'test/fail') notify('error',{error:p.error,willRetry:false});
  if (x.method && x.method.startsWith('test/')) send({id:x.id,result:{}});
});`;
const spawnRuntimeFake = () => spawn(process.execPath, ['-e', runtimeFake], {stdio: ['pipe', 'pipe', 'ignore']});

async function fixture() {
  const runtime = assertSessionRuntime(new CodexAdapter({spawnImpl: spawnRuntimeFake}));
  const captured = [];
  const pump = (async () => { for await (const event of runtime.events()) captured.push(event); })();
  const control = (name, params) => runtime.transport.request('test/' + name, params);
  await runtime.ensureThread({threadId:'parent'});
  const controls = {
    beginBackground: () => control('background/start'), completeBackground: () => control('background/end'),
    beginChild: () => control('child'), finishParent: () => control('parent/end'),
    openApproval: () => control('approval'),
    fail: error => control('fail', {error: {message: error.message, resetAt: error.resetAt}}),
    snapshot: () => runtime.readThreadSnapshot({threadId:'parent'}),
    events: async () => { await new Promise(resolve => setImmediate(resolve)); return [...captured]; },
  };
  return {runtime, controls, dispose: async () => { runtime.close(); await pump; }};
}

test('Codex fake process passes all adapter traps', async () => { await runAdapterTraps(fixture); });

test('pre-start interruption is terminal and never starts the provider turn', async () => {
  const f = await fixture();
  try {
    await f.runtime.interruptTurn({threadId:'parent',turnId:'turn'});
    await f.runtime.startTurn({threadId:'parent',turnId:'turn'});
    assert.equal((await f.controls.snapshot()).turnStatus, 'interrupted');
    assert.equal((await f.controls.events()).some(e => e.status === 'running'), false);
  } finally { await f.dispose(); }
});

test('failed turn clears approval and rejects late responses', async () => {
  const f = await fixture();
  try {
    await f.runtime.startTurn({threadId:'parent',turnId:'turn'});
    await f.controls.openApproval();
    await f.controls.fail(new Error('failed'));
    assert.deepEqual((await f.controls.snapshot()).pendingApprovals, []);
    await assert.rejects(f.runtime.respondToRuntimeRequest({requestId:99,decision:'accept'}), /no longer pending/);
    assert.ok((await f.controls.events()).some(e => e.kind === 'runtime_request.updated' && e.status === 'cancelled'));
  } finally { await f.dispose(); }
});

test('429 failure retains resetAt and no provider message', async () => {
  const f = await fixture();
  try {
    await f.runtime.startTurn({threadId:'parent',turnId:'turn'});
    const error = new Error('429 rate limit'); error.resetAt = '2030-01-01T00:00:00Z';
    await f.controls.fail(error);
    const terminal = (await f.controls.events()).find(e => e.kind === 'turn.terminal');
    assert.deepEqual(terminal.failure, {class:'usage_limit',resetAt:error.resetAt});
  } finally { await f.dispose(); }
});

test('required thread and turn methods reach the app-server', async () => {
  const f = await fixture();
  try {
    await f.runtime.startTurn({threadId:'parent',turnId:'turn',input:'hello'});
    await f.runtime.steerTurn({threadId:'parent',turnId:'turn',input:'more'});
    await f.runtime.rollbackThread({threadId:'parent',numTurns:1});
    await f.runtime.forkThread({threadId:'parent',newThreadId:'fork'});
    await f.runtime.resumeThread({threadId:'resumed',providerThreadId:'native-parent'});
    await f.controls.openApproval();
    await f.runtime.respondToRuntimeRequest({requestId:99,decision:'accept'});
    assert.deepEqual((await f.controls.snapshot()).pendingApprovals, []);
  } finally { await f.dispose(); }
});


test('interrupt during turn/start interrupts the eventual provider turn', async () => {
  const f = await fixture();
  try {
    const start = f.runtime.startTurn({threadId:'parent',turnId:'turn',input:'slow'});
    // The barrier is processed by the fake after turn/start, before its deferred response.
    await f.runtime.transport.request('test/barrier');
    await f.runtime.interruptTurn({threadId:'parent',turnId:'turn'});
    await f.runtime.transport.request('test/release');
    await start;
    assert.equal((await f.controls.snapshot()).turnStatus, 'interrupted');
    assert.equal((await f.controls.events()).some(e => e.kind === 'provider_turn.updated' && e.status === 'running'), false);
  } finally { await f.dispose(); }
});


test('each Codex transport passes its own environment to the child without reading the directory', async () => {
  const read = fs.readFileSync;
  let credentialReads = 0;
  fs.readFileSync = function(file, ...args) {
    if (String(file).includes('/nonexistent/account-')) { credentialReads++; throw new Error('credential read forbidden'); }
    return read.call(this, file, ...args);
  };
  const seen = [];
  const make = env => new CodexTransport({env, spawnImpl: (_command, _args, opts) => { seen.push(opts.env); return spawnFake(); }});
  const first = make({CODEX_HOME: '/nonexistent/account-a', OPENAI_BASE_URL: 'http://127.0.0.1:1234/v1'});
  const second = make({CODEX_HOME: '/nonexistent/account-b'});
  try {
    await first.open(); await second.open();
    assert.equal(seen[0].CODEX_HOME, '/nonexistent/account-a');
    assert.equal(seen[0].OPENAI_BASE_URL, 'http://127.0.0.1:1234/v1');
    assert.equal(seen[1].CODEX_HOME, '/nonexistent/account-b');
    assert.equal(credentialReads, 0);
  } finally { fs.readFileSync = read; first.close(); second.close(); }
});
