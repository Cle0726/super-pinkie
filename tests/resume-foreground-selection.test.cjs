const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const filename = path.join(__dirname, '../ui/injections/laolao-resume.js');
const source = fs.readFileSync(filename, 'utf8');

// Compile only the foreground callback and its UI bindings, not the surrounding
// startup code. Let the JS parser find each complete statement, including nested
// callbacks, without depending on line numbers or neighbouring comments.
function statement(start) {
  const offset = source.search(start);
  assert.notEqual(offset, -1, 'Missing UI statement: ' + start);
  let code = '';
  for (const line of source.slice(offset).trimStart().split(/\r?\n/)) {
    code += line + '\n';
    try {
      new vm.Script(code);
      return code;
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
    }
  }
  assert.fail('Incomplete UI statement: ' + start);
}

const foreground = new vm.Script([
  statement(/^\s*const\s+onForeground\s*=/m),
  statement(/^\s*window\.addEventListener\(\s*['"]pinkie:app-foreground['"]/m),
  statement(/^\s*document\.addEventListener\(\s*['"]visibilitychange['"]/m),
  statement(/^\s*window\.addEventListener\(\s*['"]pageshow['"]/m),
].join('\n'), {filename});

function fixture(busy = false) {
  const window = new EventTarget();
  const document = new EventTarget();
  const selected = {key: 'A'};
  const calls = [];
  const timers = new Map();
  let now = 0;
  let id = 0;
  window.setTimeout = (run, delay) => {
    timers.set(++id, {run, due: now + delay});
    return id;
  };
  window.clearTimeout = handle => timers.delete(handle);

  foreground.runInNewContext({
    window, document,
    isBusy: () => busy,
    currentSessionKey: () => selected.key,
    async syncSelectedSession(key) {
      await Promise.resolve();
      calls.push(['sync', key]);
    },
    // refreshSession has no key parameter. Record the selection at the UI boundary.
    async refreshSession() { calls.push(['refresh', selected.key]); },
  });

  return {
    calls, selected,
    pageshow(persisted) { window.dispatchEvent(Object.assign(new Event('pageshow'), {persisted})); },
    visibility(state) {
      document.visibilityState = state;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    nativeForeground() { window.dispatchEvent(new Event('pinkie:app-foreground')); },
    remaining() { return Array.from(timers.values(), t => t.due - now); },
    async advance(ms) {
      now += ms;
      for (const [handle, timer] of timers) {
        if (timer.due > now) continue;
        timers.delete(handle);
        await timer.run();
      }
    },
  };
}

test('ordinary pageshow and hidden visibility changes do not schedule a resume', async () => {
  const ui = fixture();
  ui.pageshow(false);
  ui.visibility('hidden');
  assert.deepEqual(ui.remaining(), []);
  await ui.advance(600);
  assert.deepEqual(ui.calls, []);
});

for (const [busy, delay] of [[false, 150], [true, 600]]) {
  test('foreground burst follows A → B once at the trailing edge (' + delay + ' ms)', async () => {
    const ui = fixture(busy);
    ui.pageshow(true);
    assert.deepEqual(ui.remaining(), [delay]);
    await ui.advance(30);
    ui.visibility('visible');
    assert.deepEqual(ui.remaining(), [delay]);
    await ui.advance(30);
    ui.nativeForeground();
    assert.deepEqual(ui.remaining(), [delay]);

    // Both earlier deadlines pass while A is selected. Switch just before the last.
    await ui.advance(delay - 1);
    assert.deepEqual(ui.calls, []);
    ui.selected.key = 'B';
    await ui.advance(1);
    assert.deepEqual(ui.calls, [['sync', 'B'], ['refresh', 'B']]);
    assert.deepEqual(ui.remaining(), []);
  });
}
