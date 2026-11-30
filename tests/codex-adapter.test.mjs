import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {CodexTransport} from '../services/mode-architecture/adapters/codex.mjs';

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
