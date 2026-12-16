import assert from 'node:assert/strict';
import test from 'node:test';
import {installDrawerClickProbe} from './visual/lib/metre-drawer-click-probe.mjs';

// 只推可控时钟，不让测试本身再依赖 CI 的帧率。可信命中与布局由 820 真页面测试负责。
function fixture(frames = 1) {
  let now = 0, capture, bubble, changed, frame;
  const parent = {}, button = {};
  const makeShell = open => ({parentNode: parent, open, classList: {contains: () => shell.open}});
  let shell = makeShell(false);
  const win = {
    document: {querySelector: selector => selector === '.shell' ? shell : button},
    performance: {now: () => now},
    addEventListener: (_, fn, early) => { if (early) capture = fn; else bubble = fn; },
    removeEventListener: (_, fn) => { if (fn === capture) capture = null; if (fn === bubble) bubble = null; },
    requestAnimationFrame: fn => { frame = fn; },
    MutationObserver: class {
      constructor(fn) { changed = fn; }
      observe() {}
      disconnect() { changed = null; }
    },
  };
  installDrawerClickProbe(win);
  const result = win[Symbol.for('pinkie.test.armDrawerClick')]('button', frames);
  const event = {timeStamp: 0, isTrusted: true, composedPath: () => [button]};
  return {
    result,
    click(at = 0, override = {}) { now = at; capture(Object.assign(event, override)); },
    bubble(at) { now = at; bubble(event); },
    open(at, replace = false) {
      now = at;
      if (replace) shell = makeShell(true);
      else shell.open = true;
      changed?.([{target: replace ? parent : shell, oldValue: 'shell'}]);
    },
    close() {
      shell.open = false;
      changed([{target: shell, oldValue: 'shell shell--nav-drawer-open'}]);
    },
    reopenInOneBatch() {
      shell.open = true;
      changed(['shell', 'shell shell--nav-drawer-open', 'shell'].map(oldValue => ({target: shell, oldValue})));
    },
    async tick(at) {
      now = at;
      frame();
    },
    async sample(at) {
      now = at;
      frame();
      const timing = await result.timing;
      assert.equal(changed, null);
      assert.equal(bubble, null);
      return timing;
    },
  };
}

test('点击派发前排队与提交后采样分列，不吞掉短异步的实际耗时', async () => {
  const f = fixture();
  f.click(150);
  f.bubble(153);
  f.open(180, true);
  assert.deepEqual(await f.sample(380), {frame: 1, elapsed: 30, commit: 30, bubble: 3, queue: 150, sample: 200, wall: 380});
});

test('即使耗时不足 100ms，第二帧才打开也不能当成首帧', async () => {
  const f = fixture(2);
  f.click();
  f.bubble(2);
  await f.tick(16);
  f.open(20);
  const timing = await f.sample(32);
  assert.equal(timing.elapsed, 20);
  assert.equal(timing.frame, 2);
});

test('同批次内开、关、重开也不能当成稳定开态', async () => {
  const f = fixture();
  f.click();
  f.reopenInOneBatch();
  f.bubble(2);
  assert.match((await f.sample(16)).error, /不稳定/);
});

test('慢处理、提交后同步阻塞、晚开均不能被快帧掩盖；100ms 边界不舍入', async () => {
  for (const [commit, bubble] of [[140, 141], [2, 140], [100, 2]]) {
    const f = fixture();
    f.click();
    if (bubble < commit) f.bubble(bubble);
    f.open(commit);
    if (bubble >= commit) f.bubble(bubble);
    assert.equal((await f.sample(150)).elapsed, Math.max(commit, bubble));
  }
});

test('已观察到开后又关，反例不能当作没开，重开也不能借用之前的快时间', async () => {
  for (const reopen of [false, true]) {
    const f = fixture();
    f.click();
    f.open(1);
    f.bubble(2);
    f.close();
    if (reopen) f.open(150);
    assert.match((await f.sample(160)).error, /不稳定/);
  }
});

test('反例真实命中且保持关闭才返回 -1；正例不能缺少本次点击的冒泡', async () => {
  const closed = fixture();
  closed.click();
  assert.equal((await closed.sample(16)).elapsed, -1);
  const opened = fixture();
  opened.click();
  opened.open(2);
  assert.match((await opened.sample(16)).error, /冒泡/);
});

test('错误目标、非可信点击和按下鼠标时提前打开均不能通过', () => {
  for (const override of [{isTrusted: false}, {composedPath: () => []}]) {
    const f = fixture();
    f.click(0, override);
    assert.match(f.result.error, /未命中/);
  }
  const f = fixture();
  f.open(1);
  f.click(2);
  assert.match(f.result.error, /关闭的抽屉/);
});
