// K6 game-battle: cle-core#630 publishes the native window.__pinkieGameBattle before the deferred
// legacy scripts run. laolao-game-battle.js must then step aside on its first statement — no
// document / game / desk / fx reads, no view registration, no listeners or timers, no re-publish.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const legacy = fs.readFileSync(path.join(root, 'ui/injections/laolao-game-battle.js'), 'utf8');
const GUARD = 'if (window.__pinkieGameBattle) return;';

test('让位守卫是 IIFE 里 use strict 之后的第一条语句', () => {
  const start = legacy.indexOf('(() => {');
  const at = legacy.indexOf(GUARD);
  assert.ok(start >= 0 && at > start, 'guard present inside the IIFE');
  const head = legacy.slice(start, at).split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'));
  assert.deepEqual(head, ['(() => {', "'use strict';"]);
});

test('cle-core 原生已接管（window.__pinkieGameBattle）：不碰 document、不挂监听 / 定时器、不注册视图、不重发布', () => {
  const touched = [];
  const record = name => new Proxy({}, {
    get(_, key) { touched.push(`${name}.${String(key)}`); return () => {}; },
    set(_, key) { touched.push(`${name}.${String(key)}=`); return true; },
  });
  const native = Object.freeze({ attach() {}, arena() {}, monsterEnemy() {}, ultThreshold() { return 10; } });
  const window = new Proxy({}, {
    get(_, key) {
      if (key === '__pinkieGameBattle') return native;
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
    clearInterval: timer('clearInterval'),
    requestAnimationFrame: timer('requestAnimationFrame'),
  });
  assert.deepEqual(touched, []);
});
