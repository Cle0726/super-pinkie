// 轻量模式（进阶调节，cle-core#1801）：开着时注入版小碧琪不建 WebGL 骨架、不画氛围画布；
// 切换当场释放和重建。直接取 laolao-companion.js 里的真实代码来跑。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-companion.js'), 'utf8');
const line = start => {
  const at = source.indexOf(start);
  assert.ok(at >= 0, `找不到 ${start}`);
  return source.slice(at, source.indexOf('\n', at));
};

test('轻量模式开着时小碧琪骨架当场释放、关掉后重建，氛围画布也看这个开关', () => {
  let lite = false;
  let attached = 0;
  let destroyed = 0;
  let synced = 0;
  const listeners = {};
  const context = {
    document: {documentElement: {hasAttribute: name => lite && name === 'data-pinkie-lite-mode'}},
    matchMedia: () => ({matches: false}),
    buddy: {classList: {remove() {}}},
    ambient: {sync: () => { synced += 1; }},
  };
  context.window = {addEventListener: (type, run) => { listeners[type] = run; }};
  vm.createContext(context);
  vm.runInContext(`
    let rig = null, rigTried = false, loopTimer = 1;
    ${line('const reduced = ')}
    const ensureRig = () => {
      ${line('if (rig || rigTried || !figure').replace('!figure || !window.__pinkieBuddyRig', 'false')}
      rigTried = true;
      rig = makeRig();
    };
    ${line('const dropRig = ')}
    ${line('window.addEventListener("pinkie:lite-change"')}
    globalThis.api = {ensureRig, rig: () => rig};
  `, Object.assign(context, {makeRig: () => { attached += 1; return {destroy: () => { destroyed += 1; }}; }}));

  context.api.ensureRig();
  assert.equal(attached, 1);
  lite = true;
  listeners['pinkie:lite-change']();
  assert.equal(destroyed, 1);
  context.api.ensureRig();
  assert.equal(attached, 1, '轻量模式开着时不再建骨架');
  lite = false;
  listeners['pinkie:lite-change']();
  assert.equal(attached, 2);
  assert.equal(synced, 2);
  assert.match(line('const want = prefs.ambient'), /!document\.documentElement\.hasAttribute\("data-pinkie-lite-mode"\)/);
});
