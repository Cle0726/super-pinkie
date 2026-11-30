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
