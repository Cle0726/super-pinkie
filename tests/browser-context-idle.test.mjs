import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';

test('last tab releases Chromium, reopening waits for the profile lock and keeps the pipe', {timeout: 10000}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'pinkie-idle-context-'));
  const mock = join(root, 'openclaw/node_modules/playwright-core');
  mkdirSync(mock, {recursive: true});
  // Accelerate only the idle timer in this child. Hold the profile lock until
  // the parent explicitly acknowledges the close to race the next command.
  writeFileSync(join(mock, 'index.js'), `
    const {EventEmitter, once} = require('node:events');
    const after = setTimeout;
    global.setTimeout = (fn, ms) => after(fn, ms === 30000 ? 80 : ms);
    let locked = false;
    exports.chromium = {async launchPersistentContext() {
      if (locked) throw Error('profile locked');
      locked = true;
      return Object.assign(new EventEmitter(), {
        pages: () => [],
        newPage: async () => Object.assign(new EventEmitter(), {
          setDefaultTimeout() {}, async close() { this.emit('close'); }
        }),
        newCDPSession: async () => ({}),
        async close() {
          if (process.connected) {
            const ack = once(process, 'message');
            process.send('closing');
            await ack;
          }
          locked = false;
          this.emit('close');
        }
      });
    }};
  `);
  const script = fileURLToPath(new URL('../desktop/macos/pinkie/Sources/BrowserChromium.mjs', import.meta.url));
  const child = spawn(process.execPath, [script, root, join(root, 'profile')], {stdio: ['pipe', 'pipe', 'inherit', 'ipc']});
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.connected) child.disconnect();
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    await exited;
    clearTimeout(timer);
    rmSync(root, {recursive: true, force: true});
  });
  const lines = createInterface({input: child.stdout});
  let id = 0;
  async function send(action, tabId) {
    const line = once(lines, 'line');
    child.stdin.write(JSON.stringify({action, tabId, id: ++id}) + '\n');
    const reply = JSON.parse((await line)[0]);
    assert.equal(reply.ok, true, reply.reason);
  }
  const events = [];
  child.on('message', event => events.push(event));
  await send('blank', 'one');
  await send('blank', 'two');
  await send('close', 'one');
  await delay(160);
  assert.deepEqual(events, []);
  const closing = once(child, 'message');
  await send('close', 'two');
  assert.equal((await closing)[0], 'closing');
  let ready = false;
  const reopen = send('blank', 'three').then(() => { ready = true; });
  await delay(40);
  assert.equal(ready, false);
  child.send('released');
  await reopen;
  assert.equal(ready, true);
});
