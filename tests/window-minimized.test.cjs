// 最小化时不该再画：WebView2 子窗口收不到最小化消息（页面仍以为可见），要靠壳告诉页面。
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8').replace(/\r\n/g, '\n');
const ATTR = 'data-pinkie-minimized';

function page() {
  const attrs = new Set();
  const listeners = new Map();
  const events = [];
  const documentElement = {
    hasAttribute: (name) => attrs.has(name),
    toggleAttribute: (name, on) => { if (on) attrs.add(name); else attrs.delete(name); },
  };
  const window = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    dispatchEvent: (event) => events.push(event.type),
  };
  const document = {hidden: false, documentElement};
  return {attrs, listeners, events, window, document};
}

test('小碧琪在最小化时不再排下一帧，还原后照常', () => {
  const source = read('ui/injections/laolao-buddy-rig.js');
  const kick = /\n\s*kick\(\) \{(.*)\}\n/.exec(source)[1];
  const {attrs, window, document} = page();
  let frames = 0;
  const rig = {raf: 0, dead: false, paused: false, frame() {}};
  const run = () => vm.runInNewContext(`(function () {${kick}}).call(rig)`,
    {rig, window, document, requestAnimationFrame: () => { frames += 1; return 0; }});
  attrs.add(ATTR);
  run();
  assert.equal(frames, 0);
  attrs.delete(ATTR);
  run();
  assert.equal(frames, 1);
  assert.match(source, /__pinkieRest\?\.rest \|\| document\.documentElement\?\.hasAttribute\("data-pinkie-minimized"\)\) return;/);
  assert.match(source, /addEventListener\("pinkie:window-state", this\.onVis\)/);
});

test('背景氛围在最小化时停在当前帧', () => {
  const source = read('ui/injections/laolao-companion.js');
  assert.match(source, /hasAttribute\("data-pinkie-minimized"\)\) && canvas && canvas\.parentElement === card[^\n]*stop\(\); return;/);
  assert.match(source, /addEventListener\("pinkie:window-state", sync\)/);
});

test('壳在最小化时告诉页面；页面能聚焦时一定清掉', () => {
  const script = read('app/windows_bridge_scripts.py');
  const handler = /window\.__pinkieNativeWindowState = (state => \{\n[\s\S]*?\n    \});\n/.exec(script)[1];
  const fallback = /for \(const type of \['focus', 'pointerdown'\]\)[\s\S]*?\n    \}\);\n/.exec(script)[0];
  const {attrs, listeners, events, window, document} = page();
  const context = {window, document, CustomEvent: class { constructor(type) { this.type = type; } }};
  vm.runInNewContext(`window.__pinkieNativeWindowState = ${handler};\n${fallback}`, context);
  window.__pinkieNativeWindowState({minimized: true});
  assert.ok(attrs.has(ATTR));
  assert.deepEqual(events, ['pinkie:window-state']);
  listeners.get('focus')();
  assert.ok(!attrs.has(ATTR));

  const desktop = read('app/windows_desktop.py');
  assert.match(desktop, /window\.events\.minimized \+= minimized/);
  assert.match(desktop, /tell_page\(\{"minimized": True\}\)/);
  assert.match(desktop, /tell_page\(\{"maximized": bridge\.maximized, "minimized": False\}\)/);
});
