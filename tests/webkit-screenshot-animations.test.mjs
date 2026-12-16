// Pure Node regression tests for macOS WebKit screencast animation freezing.
// No browser needed: the helpers are dependency-free and wkshotBuffer is driven
// by a lightweight page mock that records evaluate/screencast ordering.
import assert from 'node:assert/strict';
import test from 'node:test';
import {freezeAnimationsInRoot, restoreFrozenAnimations, wkshotBuffer} from './visual/lib/webkit-screenshot.mjs';

function makeElem({children = [], shadowRoot = null, animations = null} = {}) {
  const elem = {
    children,
    shadowRoot,
    getAnimations: animations ? () => animations : () => [],
  };
  return elem;
}

function makeAnim({playState = 'running', iterations = Infinity, currentTime = 1234} = {}) {
  return {
    playState,
    currentTime,
    calls: [],
    effect: {getComputedTiming: () => ({iterations})},
    pause() { this.calls.push('pause'); this.playState = 'paused'; },
    play() { this.calls.push('play'); this.playState = 'running'; },
    finish() { this.calls.push('finish'); this.playState = 'finished'; },
  };
}

function makeDoc({getAnimations = () => [], children = []} = {}) {
  return {
    getAnimations,
    querySelectorAll: () => children,
    children,
  };
}

test('3 层 Shadow DOM 里的无限动画：冻结时 pause + currentTime=0，恢复时回放原时间与 play()', () => {
  const anim = makeAnim({currentTime: 4567.5});
  const inner = makeElem({animations: [anim]});
  const hostB = makeElem({shadowRoot: inner});
  const hostA = makeElem({shadowRoot: hostB});
  const doc = makeDoc({children: [hostA]});

  const frozen = freezeAnimationsInRoot(doc);
  assert.deepEqual(frozen, [{anim, prevTime: 4567.5, mode: 'paused'}]);
  assert.deepEqual(anim.calls, ['pause']);
  assert.equal(anim.currentTime, 0);

  restoreFrozenAnimations(frozen);
  assert.deepEqual(anim.calls, ['pause', 'play']);
  assert.equal(anim.currentTime, 4567.5);
});

test('有限动画优先 finish()；finish() 抛错时退回 pause + seek，并在恢复时回放', () => {
  const finite = makeAnim({iterations: 1, currentTime: 30});
  assert.deepEqual(freezeAnimationsInRoot(makeDoc({getAnimations: () => [finite]})), [{anim: finite, mode: 'finished'}]);
  assert.deepEqual(finite.calls, ['finish']);
  restoreFrozenAnimations([{anim: finite, mode: 'finished'}]);
  assert.deepEqual(finite.calls, ['finish']);

  const flaky = makeAnim({iterations: 1, currentTime: 88});
  flaky.finish = () => { flaky.calls.push('finish-throw'); throw new Error('not finishable'); };
  const frozen = freezeAnimationsInRoot(makeDoc({getAnimations: () => [flaky]}));
  assert.equal(frozen.length, 1);
  assert.equal(frozen[0].mode, 'paused');
  assert.equal(frozen[0].prevTime, 88);
  assert.deepEqual(flaky.calls, ['finish-throw', 'pause']);
  assert.equal(flaky.currentTime, 0);
  restoreFrozenAnimations(frozen);
  assert.deepEqual(flaky.calls, ['finish-throw', 'pause', 'play']);
  assert.equal(flaky.currentTime, 88);
});

test('已暂停、已完成、idle 动画不被冻结，也不会在恢复阶段被重新 play()', () => {
  const anims = [
    makeAnim({playState: 'paused'}),
    makeAnim({playState: 'finished'}),
    makeAnim({playState: 'idle'}),
  ];
  const frozen = freezeAnimationsInRoot(makeDoc({getAnimations: () => anims}));
  assert.deepEqual(frozen, []);
  restoreFrozenAnimations(frozen);
  for (const anim of anims) assert.deepEqual(anim.calls, []);
});

test('document 与 shadowRoot 同时返回同一个动画时只冻结一次', () => {
  const anim = makeAnim({currentTime: 999});
  const doc = makeDoc({getAnimations: () => [anim], children: [makeElem({animations: [anim]})]});
  const frozen = freezeAnimationsInRoot(doc);
  assert.equal(frozen.length, 1);
  assert.deepEqual(frozen[0], {anim, prevTime: 999, mode: 'paused'});
  assert.deepEqual(anim.calls, ['pause']);
});

test('循环引用与缺失 getAnimations 的节点不会导致死循环或抛错', () => {
  const a = {children: [], shadowRoot: null};
  const b = {children: [], shadowRoot: null};
  a.children.push(b);
  b.children.push(a);
  a.shadowRoot = b; // cycle through shadow roots, no getAnimations anywhere
  const doc = makeDoc({children: [a]});
  delete doc.getAnimations;
  const frozen = freezeAnimationsInRoot(doc);
  assert.deepEqual(frozen, []);
  assert.deepEqual(restoreFrozenAnimations(null), undefined);
});

function mockPage({throwOnStart = false, throwOnStop = false} = {}) {
  const events = [];
  const globalKey = Symbol.for('pinkie.wkshotFrozenAnims');
  let frozenRecords = null;
  const anim = makeAnim({currentTime: 321});
  const mockDocument = {
    getAnimations: () => [anim],
    querySelectorAll: () => [],
    createElement: () => ({style: {}, remove() {}}),
    documentElement: {appendChild() {}},
  };
  const page = {
    viewportSize: () => ({width: 800, height: 600}),
    evaluate: async (fn) => {
      const source = String(fn);
      if (source.includes('pinkie.wkshotFrozenAnims')) {
        if (source.includes('scopes = [root]')) {
          events.push(['evaluate', 'freeze']);
          frozenRecords = freezeAnimationsInRoot(mockDocument);
          globalThis[globalKey] = globalThis[globalKey] || [];
          globalThis[globalKey].push(frozenRecords);
        } else {
          events.push(['evaluate', 'restore']);
          const records = globalThis[globalKey]?.pop();
          restoreFrozenAnimations(records);
          if (globalThis[globalKey]?.length === 0) delete globalThis[globalKey];
        }
        return [];
      }
      events.push(['evaluate', 'other']);
      return [];
    },
    setViewportSize: async () => events.push(['setViewportSize']),
    screencast: {
      start: async ({onFrame}) => {
        events.push(['screencast.start']);
        if (throwOnStart) throw new Error('start failed');
        onFrame({data: 'fake-jpeg'});
      },
      stop: async () => {
        events.push(['screencast.stop']);
        if (throwOnStop) throw new Error('stop failed');
      },
    },
    waitForTimeout: async () => {},
  };
  return {page, events, anim, getFrozenRecords: () => frozenRecords};
}

async function runShoot(page, opts = {}) {
  return await wkshotBuffer(page, {type: 'jpeg', settleMs: 0, ...opts});
}

test("animations: 'disabled' 只在 screencast.start 前冻结、stop 后恢复", async () => {
  const {page, events, anim, getFrozenRecords} = mockPage();
  const buf = await runShoot(page, {animations: 'disabled'});
  assert.deepEqual(buf, Buffer.from('fake-jpeg'));
  const freezeIdx = events.findIndex(([name, kind]) => name === 'evaluate' && kind === 'freeze');
  const startIdx = events.findIndex(([name]) => name === 'screencast.start');
  const stopIdx = events.findIndex(([name]) => name === 'screencast.stop');
  const restoreIdx = events.findIndex(([name, kind]) => name === 'evaluate' && kind === 'restore');
  assert.ok(freezeIdx >= 0 && freezeIdx < startIdx, events);
  assert.ok(stopIdx >= 0 && restoreIdx > stopIdx, events);
  assert.equal(getFrozenRecords().length, 1);
  assert.deepEqual(anim.calls, ['pause', 'play']);
  assert.equal(anim.currentTime, 321);
  assert.equal(globalThis[Symbol.for('pinkie.wkshotFrozenAnims')], undefined);
});

test("默认 animations: 'allow' 完全跳过冻结与恢复", async () => {
  const {page, events, anim} = mockPage();
  await runShoot(page);
  assert.equal(events.some(([name, kind]) => name === 'evaluate' && (kind === 'freeze' || kind === 'restore')), false);
  assert.deepEqual(anim.calls, []);
});

test('screencast.start 抛错时 finally 依然恢复动画', async () => {
  const {page, events, anim} = mockPage({throwOnStart: true});
  await assert.rejects(runShoot(page, {animations: 'disabled'}), /start failed/);
  assert.equal(events.some(([name, kind]) => name === 'evaluate' && kind === 'restore'), true);
  assert.deepEqual(anim.calls, ['pause', 'play']);
  assert.equal(anim.currentTime, 321);
});

test('screencast.stop 抛错时 finally 依然恢复动画', async () => {
  const {page, events, anim} = mockPage({throwOnStop: true});
  await runShoot(page, {animations: 'disabled'});
  assert.equal(events.some(([name, kind]) => name === 'evaluate' && kind === 'restore'), true);
  assert.deepEqual(anim.calls, ['pause', 'play']);
});
