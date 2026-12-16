// K6 game-hud: cle-core#626 publishes the native window.__pinkieGame before the deferred
// legacy scripts run. laolao-game-hud.js must then step aside on its first statement — no
// document / game / FX / desk reads, no timers, no re-publish of __pinkieGame.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const legacy = fs.readFileSync(path.join(root, 'ui/injections/laolao-game-hud.js'), 'utf8');
const GUARD = 'if (window.__pinkieGame) return;';

function run(source) {
  const touched = [];
  const record = name => new Proxy({}, {
    get(_, key) { touched.push(`${name}.${String(key)}`); return () => {}; },
    set(_, key) { touched.push(`${name}.${String(key)}=`); return true; },
  });
  const native = Object.freeze({ call() {}, state() {}, hud() {}, open() {} });
  const window = new Proxy({}, {
    get(_, key) {
      if (key === '__pinkieGame') return native;
      touched.push(`window.${String(key)}`);
      // Enough of window for the unguarded injection to reach its re-publish.
      return ['addEventListener', 'removeEventListener', 'dispatchEvent'].includes(key) ? () => {} : undefined;
    },
    set(_, key) { touched.push(`window.${String(key)}=`); return true; },
  });
  const timer = name => () => { touched.push(name); return 0; };
  vm.runInNewContext(source, {
    window, document: record('document'), localStorage: record('localStorage'),
    sessionStorage: record('sessionStorage'), location: { href: 'https://pinkie.test/chat' },
    URL, CustomEvent: class CustomEvent { constructor(type) { this.type = type; } },
    addEventListener: timer('addEventListener'),
    setInterval: timer('setInterval'), setTimeout: timer('setTimeout'),
    requestAnimationFrame: timer('requestAnimationFrame'),
  });
  return touched;
}

test('让位守卫是 IIFE 里 use strict 之后的第一条语句', () => {
  const start = legacy.indexOf('(() => {');
  const at = legacy.indexOf(GUARD);
  assert.ok(start >= 0 && at > start, 'guard present inside the IIFE');
  const head = legacy.slice(start, at).split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//'));
  assert.deepEqual(head, ['(() => {', "'use strict';"]);
});

test('cle-core 原生已接管（window.__pinkieGame）：不碰 document、不挂定时器、不重发布', () => {
  assert.deepEqual(run(legacy), []);
});

test('去掉守卫时会重发布 __pinkieGame（证明上一条断言真能抓到回归）', () => {
  assert.ok(run(legacy.replace(GUARD, '')).includes('window.__pinkieGame='));
});
