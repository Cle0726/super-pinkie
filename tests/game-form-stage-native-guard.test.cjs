// K6 game-form-stage: cle-core#615 publishes the native window.__pinkieFormStage before the
// deferred legacy scripts run. laolao-game-form-stage.js must then step aside on its first
// statement — no document / game / rig reads, no listeners, no window.__qaErrors, no re-publish.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const legacy = fs.readFileSync(path.join(root, 'ui/injections/laolao-game-form-stage.js'), 'utf8');
const GUARD = 'if (window.__pinkieFormStage) return;';

test('让位守卫是 IIFE 里 use strict 之后的第一条语句', () => {
  const start = legacy.indexOf('(() => {');
  const at = legacy.indexOf(GUARD);
  assert.ok(start >= 0 && at > start, 'guard present inside the IIFE');
  const head = legacy.slice(start, at).split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'));
  assert.deepEqual(head, ['(() => {', "'use strict';"]);
});

test('cle-core 原生已接管（window.__pinkieFormStage）：不碰 document、不挂监听、不建 __qaErrors、不重发布', () => {
  const touched = [];
  const record = name => new Proxy({}, {
    get(_, key) { touched.push(`${name}.${String(key)}`); return () => {}; },
    set(_, key) { touched.push(`${name}.${String(key)}=`); return true; },
  });
  const native = Object.freeze({ has() { return false; }, mount() {}, tone() { return 'day'; }, LOOK: {} });
  const window = new Proxy({}, {
    get(_, key) {
      if (key === '__pinkieFormStage') return native;
      touched.push(`window.${String(key)}`);
      return undefined;
    },
    set(_, key) { touched.push(`window.${String(key)}=`); return true; },
  });
  const timer = name => () => { touched.push(name); return 0; };
  vm.runInNewContext(legacy, {
    window, document: record('document'),
    addEventListener: timer('addEventListener'),
    setInterval: timer('setInterval'), setTimeout: timer('setTimeout'),
    requestAnimationFrame: timer('requestAnimationFrame'),
  });
  assert.deepEqual(touched, []);
});
