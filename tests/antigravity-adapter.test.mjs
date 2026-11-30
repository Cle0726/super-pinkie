import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {AntigravityAdapter, AntigravityTransport} from '../services/mode-architecture/adapters/antigravity.mjs';
import {assertSessionRuntime} from '../services/mode-architecture/provider-adapter.mjs';
import {runAdapterTraps} from './helpers/provider-adapter-traps.mjs';

// An isolated ACP peer: no official process, credentials, network, or real account.
const peer = `
const readline = require('node:readline');
const send = x => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...x}) + '\\n');
let prompt, deferredNew;
const update = update => send({method:'session/update',params:{sessionId:'native',update}});
readline.createInterface({input:process.stdin}).on('line', line => {
 const x = JSON.parse(line), p = x.params || {};
 if (x.method === 'initialize') send({id:x.id,result:{protocolVersion:1,agentCapabilities:{loadSession:true}}});
 else if (x.method === 'session/new') { if (p.cwd === 'slow') deferredNew=x.id; else send({id:x.id,result:{sessionId:'native'}}); }
 else if (x.method === 'session/load') send({id:x.id,result:{}});
 else if (x.method === 'session/prompt') prompt=x.id;
 else if (x.method === 'test/release') { if (deferredNew) send({id:deferredNew,result:{sessionId:'native'}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/background/start') { update({sessionUpdate:'tool_call',toolCallId:'job',kind:'execute',status:'in_progress'}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/background/end') { update({sessionUpdate:'tool_call_update',toolCallId:'job',status:'completed'}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/child') { update({sessionUpdate:'tool_call',toolCallId:'child-call',kind:'think',status:'in_progress',_meta:{subagentId:'child'}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/approval') { send({id:99,method:'session/request_permission',params:{sessionId:'native',toolCall:{toolCallId:'job'},options:[{optionId:'yes',name:'Allow',kind:'allow_once'}]}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/parent/end') { send({id:prompt,result:{stopReason:'end_turn'}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/fail') { send({id:prompt,error:{code:p.code || -1,message:p.message,data:{resetAt:p.resetAt}}}); send({id:x.id,result:{}}); }
 else if (x.method === 'test/barrier') send({id:x.id,result:{}});
 else if (x.method === 'test/die') process.exit(1);
});`;
const spawnFake = () => spawn(process.execPath, ['-e', peer], {stdio:['pipe','pipe','ignore']});

async function fixture() {
 const runtime = assertSessionRuntime(new AntigravityAdapter({spawnImpl:spawnFake}));
 const captured = [];
 const pump = (async () => { for await (const event of runtime.events()) captured.push(event); })();
 const control = (method, params) => runtime.transport.request('test/' + method, params);
 await runtime.ensureThread({threadId:'parent', policy:{cwd:process.cwd()}});
 const controls = {
  beginBackground: () => control('background/start'), completeBackground: () => control('background/end'),
  beginChild: () => control('child'), finishParent: () => control('parent/end'),
  openApproval: () => control('approval'),
  fail: error => control('fail', {message:error.message,resetAt:error.resetAt}),
  snapshot: () => runtime.readThreadSnapshot({threadId:'parent'}),
  events: async () => { await new Promise(resolve => setImmediate(resolve)); return [...captured]; },
 };
 return {runtime,controls,dispose:async () => {runtime.close(); await pump;}};
}

test('ACP fake process passes all adapter traps', async () => { await runAdapterTraps(fixture); });

test('pre-start stop does not send a prompt', async () => {
 const f = await fixture();
 try {
  await f.runtime.interruptTurn({threadId:'parent',turnId:'turn'});
  assert.deepEqual(await f.runtime.startTurn({threadId:'parent',turnId:'turn'}), {status:'interrupted'});
  assert.equal((await f.controls.events()).some(e => e.kind === 'provider_turn.updated' && e.status === 'running'), false);
 } finally { await f.dispose(); }
});

test('failure cancels pending approval and rejects stale response', async () => {
 const f = await fixture();
 try {
  await f.runtime.startTurn({threadId:'parent',turnId:'turn',input:'hello'});
  await f.controls.openApproval(); await f.controls.fail(new Error('failed'));
  assert.deepEqual((await f.controls.snapshot()).pendingApprovals, []);
  await assert.rejects(f.runtime.respondToRuntimeRequest({requestId:99,optionId:'yes'}), /expired/);
  assert.ok((await f.controls.events()).some(e => e.kind === 'runtime_request.updated' && e.status === 'cancelled'));
 } finally { await f.dispose(); }
});

test('quota failure is classified without retaining the message', async () => {
 const f = await fixture();
 try {
  await f.runtime.startTurn({threadId:'parent',turnId:'turn'});
  const error = new Error('429 rate limit'); error.resetAt = '2030-01-01T00:00:00Z';
  await f.controls.fail(error);
  const terminal = (await f.controls.events()).find(e => e.kind === 'turn.terminal');
  assert.deepEqual(terminal.failure, {class:'usage_limit',resetAt:error.resetAt});
  assert.equal(JSON.stringify(terminal).includes(error.message), false);
 } finally { await f.dispose(); }
});

test('supported permission and resume use ACP; unsupported security policy fails closed', async () => {
 const f = await fixture();
 try {
  await f.runtime.resumeThread({threadId:'resumed',providerThreadId:'other',policy:{cwd:process.cwd()}});
  await f.runtime.startTurn({threadId:'parent',turnId:'turn'}); await f.controls.openApproval();
  await f.runtime.respondToRuntimeRequest({requestId:99,optionId:'yes'});
  assert.deepEqual((await f.controls.snapshot()).pendingApprovals, []);
  await assert.rejects(f.runtime.ensureThread({threadId:'restricted',policy:{cwd:process.cwd(),maxRuntimeMode:'approval-required'}}), /does not support/);
  await assert.rejects(f.runtime.steerTurn({}), /does not support/);
 } finally { await f.dispose(); }
});

test('stop while creating a session never starts the prompt', async () => {
 const runtime = new AntigravityAdapter({spawnImpl:spawnFake});
 try {
  const starting = runtime.startTurn({threadId:'parent',turnId:'turn',policy:{cwd:'slow'}});
  await runtime.transport.open(); await runtime.transport.request('test/barrier');
  await runtime.interruptTurn({threadId:'parent',turnId:'turn'});
  await runtime.transport.request('test/release'); await starting;
  assert.equal((await runtime.readThreadSnapshot({threadId:'parent'})).turnStatus, 'interrupted');
 } finally { runtime.close(); }
});

test('disconnect fails the turn and clears pending approvals', async () => {
 const f = await fixture();
 try {
  await f.runtime.startTurn({threadId:'parent',turnId:'turn'}); await f.controls.openApproval();
  await assert.rejects(f.runtime.transport.request('test/die'), /closed/);
  assert.deepEqual((await f.controls.snapshot()).pendingApprovals, []);
  const event = (await f.controls.events()).find(e => e.kind === 'turn.terminal');
  assert.equal(event.status, 'failed'); assert.equal(event.threadDisposition, 'broken');
 } finally { await f.dispose(); }
});

test('transport initialization can be cancelled and reopened', async () => {
 const transport = new AntigravityTransport({spawnImpl:spawnFake});
 try {
  const first = transport.open(); transport.close(); const second = transport.open();
  await assert.rejects(first, /closed/); await second;
  assert.equal((await transport.request('session/new',{cwd:process.cwd(),mcpServers:[]})).sessionId, 'native');
 } finally { transport.close(); }
});


test('a new prompt cannot race an interrupted prompt that has not finished cancelling', async () => {
 const f = await fixture();
 try {
  await f.runtime.startTurn({threadId:'parent',turnId:'turn'});
  await f.runtime.interruptTurn({threadId:'parent',turnId:'turn'});
  await assert.rejects(f.runtime.startTurn({threadId:'parent',turnId:'next'}), /still cancelling/);
  await f.controls.finishParent();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await f.runtime.startTurn({threadId:'parent',turnId:'next'}), {status:'running'});
 } finally { await f.dispose(); }
});
