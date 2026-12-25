// N2 keep-awake (设计-N2.md): the shells hold the system awake while sessions
// run and let go when the page stops sending context for 120 s. So the page
// must keep sending while something runs, and stay quiet when nothing does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');


const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// Load the actual packaged native UI. Capture only the native bridge's
// calls to the isolated shell, and drive its real 3 s startup / 15 s lease.
async function load(t, sessions) {
  const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
  const {bootControlUi} = await import('./helpers/control-ui-native.mjs');
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.route('http://awake.test/chat', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><html><body></body></html>',
  }));
  await page.goto('http://awake.test/chat');
  await page.clock.install({time: new Date('2026-01-01T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await page.evaluate(rows => {
    window.awakeFixture = {rows, sent: []};
    window.pywebview = {api: {pinkieNative(message) {
      window.awakeFixture.sent.push(message); return {ok: true};
    }}};
    window.__laolaoSidebar = {mode: 'chat', gwRequest: async method =>
      method === 'sessions.list' ? {sessions: window.awakeFixture.rows} : {}};
  }, sessions);
  await bootControlUi(page, () => !!window.__pinkieNativeBridge);
  const tick = async ms => { await page.clock.fastForward(ms); };
  const contexts = () => page.evaluate(() => window.awakeFixture.sent.filter(m => m.type === 'context'));
  const running = value => page.evaluate(value => {window.awakeFixture.rows[0].hasActiveRun = value;}, value);
  return {page, tick, contexts, running, errors};
}

test('while a session runs, every poll resends context (heartbeat for the shell lease)', async t => {
  const page = await load(t, [{key: 'agent:main:a', label: '甲', hasActiveRun: true}]);
  await page.tick(3000); await page.tick(15000); await page.tick(15000);
  const messages = await page.contexts();
  assert.equal(messages.length, 3);
  assert.deepEqual(messages[2].running, [{key: 'agent:main:a', title: '甲'}]);
  assert.deepEqual(page.errors, []);
});

test('counter-case: nothing running and nothing changed -> sent once, then quiet', async t => {
  const page = await load(t, [{key: 'agent:main:a', label: '甲', status: 'done'}]);
  await page.tick(3000); await page.tick(15000); await page.tick(15000);
  const messages = await page.contexts();
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].running, []);
  assert.deepEqual(page.errors, []);
});

test('the run ending is reported once, then the page goes quiet again', async t => {
  const page = await load(t, [{key: 'agent:main:a', label: '甲', hasActiveRun: true}]);
  await page.tick(3000); await page.running(false); await page.tick(15000); await page.tick(15000);
  assert.deepEqual((await page.contexts()).map(m => m.running.length), [1, 0]);
  assert.deepEqual(page.errors, []);
});

test('the native bridge records diagnostic notifications but never posts a second OS notification', async t => {
  const {page, errors} = await load(t, []);
  const out = await page.evaluate(async () => {
    window.__pinkieNotifyTest = {forceBackground: true};
    window.__pinkieNotifyLog = [];
    await window.__pinkieNativeBridge.onChat({
      state: 'error', sessionKey: 'agent:main:a', runId: 'failed-test-run', errorMessage: 'fixture error',
    });
    return {
      diagnostic: window.__pinkieNotifyLog.map(({id, kind}) => ({id, kind})),
      system: window.awakeFixture.sent.filter(message => message.type === 'notify'),
    };
  });
  assert.deepEqual(out, {diagnostic: [{id: 'failed-test-run', kind: 'error'}], system: []});
  assert.deepEqual(errors, []);
});

test('both shells keep the system (not the display) awake under the same rules', () => {
  const win = read('app/windows_native.py');
  const mac = read('desktop/macos/pinkie/Sources/PinkieNative.swift');
  assert.match(win, /AWAKE_LEASE_S = 120\b/);
  assert.match(win, /AWAKE_CAP_S = 8 \* 3600\b/);
  assert.match(mac, /awakeLease: TimeInterval = 120\b/);
  assert.match(mac, /awakeCap: TimeInterval = 8 \* 3600\b/);
  assert.match(win, /AWAKE_DEFAULT = True\b/);
  assert.match(mac, /awakeDefault = true\b/);
  assert.doesNotMatch(win, /ES_DISPLAY_REQUIRED/);
  assert.match(mac, /beginActivity\(options: \[\.idleSystemSleepDisabled\]/);
  assert.doesNotMatch(mac, /idleDisplaySleepDisabled/);
  // Every begin has a matching end, and isolated UI tests never touch power state.
  assert.equal((mac.match(/beginActivity\(/g) || []).length, 1);
  assert.match(mac, /endActivity\(token\)/);
  assert.match(mac, /awakeSystem = ProcessInfo\.processInfo\.environment\["PINKIE_NATIVE_NO_SYSTEM"\] != "1"/);
  assert.match(mac, /let wanted = awakeSystem && awakeEnabled && !running\.isEmpty/);
  // Same message names on both shells.
  assert.match(win, /kind == "setAwake"/);
  assert.match(mac, /case "setAwake":/);
});
