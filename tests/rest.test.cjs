// Native tuning overlay. Native rest lifecycle and deterministic frame
// regressions run against the installed Control UI in rest-native-real.test.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

let fixture;
test.after(async()=>{await fixture?.close();});
async function tuningFixture() {
  return fixture ??= (await import('./helpers/native-power-settings.mjs')).nativeTuningFixture();
}
async function nativeTuning(callback, options) {
  return (await tuningFixture())(callback, options);
}

test('ease overlay: only on the untouched 标准 level, never over a hand-set control, never stored', async () => {
  const t = await nativeTuning(() => {
    const T = window.PinkieTuning;
    T.setAuto(true);
    // Removing it in this document leaves the enabled in-memory store intact.
    // An overlay that accidentally persisted would now recreate the key.
    localStorage.removeItem(T.KEY);
    const easeChanges = T.setEase({'effects.ambientFps': 20, 'render.pixelRatio': 'low'}).sort();
    const ease = [T.auto, T.get('effects.ambientFps', 30), T.get('effects.particles', 1)];
    const storageUnchanged = localStorage.getItem(T.KEY)===null;

    T.set('effects.ambientFps', 60);
    const manual = [T.get('effects.ambientFps', 30), T.easing];
    T.reset();
    T.setAuto(true);

    T.setLevel('max');
    const max = [T.get('effects.ambientFps', 30), T.easing];
    T.setLevel('saver');
    const saver = T.easing;
    T.setLevel('standard');
    const standard = T.get('effects.ambientFps', 30);

    T.setAuto(false);
    return {easeChanges, ease, storageUnchanged, manual, max, saver, standard,
      off: [T.get('effects.ambientFps', 30), T.easing]};
  });
  assert.deepEqual(t.easeChanges, ['effects.ambientFps', 'render.pixelRatio']);
  assert.deepEqual(t.ease, [true, 20, 1], 'easing beats only the affected caller fallback');
  assert.equal(t.storageUnchanged, true, 'easing is not written');
  assert.deepEqual(t.manual, [60, {'render.pixelRatio': 'low'}], 'a control the user set wins');
  assert.deepEqual(t.max, [60, {}], 'no easing on 尽情用');
  assert.deepEqual(t.saver, {}, 'nor on 省着用');
  assert.equal(t.standard, 20);
  assert.deepEqual(t.off, [30, {}], 'switched off: exactly what the user chose');
});

test('ease overlay never raises a value and drops anything unknown', async () => {
  const easing = await nativeTuning(() => {
    const T = window.PinkieTuning;
    T.setAuto(true);
    T.setEase({'effects.ambientFps': 60, 'effects.particles': 2, 'render.pixelRatio': 'native', 'history.pageSize': 7, nope: 1});
    const invalid = T.easing;
    T.setEase({'effects.particles': 0.5});
    const half = T.easing;
    T.setEase(null);
    return [invalid, half, T.easing];
  });
  assert.deepEqual(easing, [{}, {'effects.particles': 0.5}, {}]);
});

test('自动减负 is off by default; on is remembered; off leaves stored configs exactly as before', async () => {
  const first = await nativeTuning(() => {
    const T = window.PinkieTuning;
    const before = T.auto;
    T.setAuto(true);
    return {before, stored: localStorage.getItem(T.KEY)};
  });
  assert.equal(first.before, false, 'off by default: same effects on every machine');
  assert.deepEqual(JSON.parse(first.stored), {version: 1, level: 'standard', values: {}, auto: true});
  const again = await nativeTuning(() => {
    const T = window.PinkieTuning;
    const restarted = T.auto;
    T.setLevel('max');
    const afterLevel = T.auto;
    T.setAuto(false);
    const off = JSON.parse(localStorage.getItem(T.KEY));
    T.reset();
    return {restarted, afterLevel, off, reset: localStorage.getItem(T.KEY)};
  }, {storedTuning: first.stored});
  assert.equal(again.restarted, true, 'survives a restart');
  assert.equal(again.afterLevel, true, 'changing the level keeps it');
  assert.deepEqual(again.off, {version: 1, level: 'max', values: {}}, 'no auto field when off');
  assert.equal(again.reset, null);
});

test('retained canvas and tuning consumers still honor the rest contract', async () => {
  const rig=read('ui/injections/laolao-buddy-rig.js');
  assert.match(rig,/!window\.__pinkieRest\?\.rest\) \{ this\.last = 0;/);
  assert.match(rig,/removeEventListener\("pinkie:rest-change", this\.onVis\)/);
  const companion=read('ui/injections/laolao-companion.js');
  assert.match(companion,/window\.__pinkieRest\?\.away \|\| document\.documentElement\.hasAttribute\("data-pinkie-minimized"\)\) && canvas && canvas\.parentElement === card/);
  assert.match(companion,/addEventListener\("pinkie:rest-change", sync\)/);
  const {nativePowerSnapshot}=await import('./helpers/native-power-settings.mjs');
  const power=await nativePowerSnapshot(await (await tuningFixture()).getBrowser());
  assert.ok(power.groups.some(row=>row.kind==='auto'&&row.title==='卡的时候自动减负'));
  assert.equal(power.autoChanged,true,'actual native toggle reaches the shared T.setAuto state');
});
