// Retained legacy tuning overlay. Native rest lifecycle and deterministic frame
// regressions run against the installed Control UI in rest-native-real.test.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

function page({store = {}, auto = true} = {}) {
  const saved = new Map(Object.entries(store));
  const window = {devicePixelRatio: 2, addEventListener() {}, dispatchEvent() {}};
  const localStorage = {
    getItem: k => saved.has(k) ? saved.get(k) : null,
    setItem: (k,v) => saved.set(k,String(v)),
    removeItem: k => saved.delete(k),
  };
  window.localStorage = localStorage;
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  vm.runInNewContext(read('ui/injections/laolao-tuning.js'), {window, localStorage, CustomEvent, Object, Number, Math, JSON, Boolean});
  const T = window.PinkieTuning;
  if (auto) { T.setAuto(true); saved.clear(); }
  return {T, saved};
}

test('ease overlay: only on the untouched 标准 level, never over a hand-set control, never stored', () => {
  const {T, saved} = page();
  assert.equal(T.auto, true);
  assert.deepEqual(T.setEase({'effects.ambientFps': 20, 'render.pixelRatio': 'low'}).sort(), ['effects.ambientFps', 'render.pixelRatio']);
  assert.equal(T.get('effects.ambientFps', 30), 20, 'the overlay beats the script constant');
  assert.equal(T.get('effects.particles', 1), 1, 'untouched keys keep their value');
  assert.equal(saved.size, 0, 'nothing is written');

  T.set('effects.ambientFps', 60);
  assert.equal(T.get('effects.ambientFps', 30), 60, 'a control the user set wins');
  assert.deepEqual({...T.easing}, {'render.pixelRatio': 'low'});
  T.reset();
  T.setAuto(true); // reset() turns 自动减负 back off (the default)

  T.setLevel('max');
  assert.equal(T.get('effects.ambientFps', 30), 60, 'no easing on 尽情用');
  assert.deepEqual({...T.easing}, {});
  T.setLevel('saver');
  assert.deepEqual({...T.easing}, {}, 'nor on 省着用');
  T.setLevel('standard');
  assert.equal(T.get('effects.ambientFps', 30), 20);

  T.setAuto(false);
  assert.equal(T.get('effects.ambientFps', 30), 30, 'switched off: exactly what the user chose');
  assert.deepEqual({...T.easing}, {});
});

test('ease overlay never raises a value and drops anything unknown', () => {
  const {T} = page();
  T.setEase({'effects.ambientFps': 60, 'effects.particles': 2, 'render.pixelRatio': 'native', 'history.pageSize': 7, nope: 1});
  assert.deepEqual({...T.easing}, {});
  T.setEase({'effects.particles': 0.5});
  assert.deepEqual({...T.easing}, {'effects.particles': 0.5});
  T.setEase(null);
  assert.deepEqual({...T.easing}, {});
});

test('自动减负 is off by default; on is remembered; off leaves stored configs exactly as before', () => {
  const first = page({auto: false});
  assert.equal(first.T.auto, false, 'off by default: same effects on every machine');
  first.T.setAuto(true);
  assert.deepEqual(JSON.parse(first.saved.get('pinkie.tuning.v1')), {version: 1, level: 'standard', values: {}, auto: true});
  const again = page({store: Object.fromEntries(first.saved), auto: false});
  assert.equal(again.T.auto, true, 'survives a restart');
  again.T.setLevel('max');
  assert.equal(again.T.auto, true, 'changing the level keeps it');
  again.T.setAuto(false);
  assert.deepEqual(JSON.parse(again.saved.get('pinkie.tuning.v1')), {version: 1, level: 'max', values: {}}, 'no auto field when off');
  again.T.reset();
  assert.equal(again.saved.size, 0);
});

test('retained canvas and tuning consumers still honor the rest contract', async () => {
  const rig=read('ui/injections/laolao-buddy-rig.js');
  assert.match(rig,/!window\.__pinkieRest\?\.rest\) \{ this\.last = 0;/);
  assert.match(rig,/removeEventListener\("pinkie:rest-change", this\.onVis\)/);
  const companion=read('ui/injections/laolao-companion.js');
  assert.match(companion,/window\.__pinkieRest\?\.away && canvas && canvas\.parentElement === card/);
  assert.match(companion,/addEventListener\("pinkie:rest-change", sync\)/);
  const {nativePowerSnapshot}=await import('./helpers/native-power-settings.mjs');
  const power=await nativePowerSnapshot();
  assert.ok(power.groups.some(row=>row.kind==='auto'&&row.title==='卡的时候自动减负'));
  assert.equal(power.autoChanged,true,'actual native toggle reaches the shared T.setAuto state');
});
