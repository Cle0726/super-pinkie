// 小碧琪只能有一条动画循环：以前在 frame() 里看向别处时会经 aim() → kick() 再排一条，越叠越多。
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'ui/injections/laolao-buddy-rig.js'), 'utf8');

function load() {
  let now = 0, nextId = 1;
  const queue = new Map();
  const gl = new Proxy({}, {get: () => () => true});
  const element = () => ({
    style: {}, setAttribute() {}, addEventListener() {}, append() {}, remove() {}, getContext: () => gl,
    getBoundingClientRect: () => ({left: 0, top: 0, width: 100, height: 100}),
  });
  const window = {addEventListener() {}, removeEventListener() {}, devicePixelRatio: 1};
  vm.runInNewContext(source, {
    window,
    document: {createElement: element, addEventListener() {}, removeEventListener() {}, hidden: false, documentElement: {hasAttribute: () => false}},
    matchMedia: () => ({matches: false}),
    ResizeObserver: class { observe() {} disconnect() {} },
    performance: {now: () => now},
    requestAnimationFrame: (fn) => { queue.set(nextId, fn); return nextId++; },
    cancelAnimationFrame: (id) => { queue.delete(id); },
  });
  const rig = window.__pinkieBuddyRig.attach(element());
  rig.front = {data: {eyes: [], head: {x: .5, y: .3}}};
  let draws = 0;
  rig.draw = () => { draws += 1; };
  const step = (frames) => {
    for (let i = 0; i < frames; i += 1) {
      now += 16;
      const callbacks = [...queue.values()];
      queue.clear();
      for (const fn of callbacks) fn(now);
    }
  };
  return {rig, queue, step, draws: () => draws};
}

test('盯着正在写的回复十秒，仍然只有一条动画循环', () => {
  const {rig, queue, step, draws} = load();
  rig.setMood('working');
  rig.attend(400, 300);
  step(600);
  assert.equal(queue.size, 1);
  assert.ok(draws() <= 600, `每帧最多画一次，实际 ${draws()} 次`);
  assert.notEqual(rig.target.theta, 0);
});

test('暂停和销毁后不留下任何一帧', () => {
  const {rig, queue, step} = load();
  rig.attend(400, 300);
  step(200);
  rig.pause(true);
  step(2);
  assert.equal(queue.size, 0);
  rig.pause(false);
  step(20);
  assert.equal(queue.size, 1);
  rig.destroy();
  step(2);
  assert.equal(queue.size, 0);
});
