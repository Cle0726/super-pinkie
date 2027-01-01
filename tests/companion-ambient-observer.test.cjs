// P3 复发测试（laolao-companion.js 氛围画布）：画布每次重建都会给聊天卡片新挂一个 ResizeObserver，
// 旧的从不断开。聊天卡片重渲染摘掉画布几次，同一张卡上就叠几个观察器，尺寸一变 resize() 跑几遍；
// 换了一张卡片，旧卡片还被观察器拽着。修复后：任何时候只留一个连着的观察器，换卡时旧的先断开。
// 直接取 ui/injections/laolao-companion.js 里的真实 ambient 代码来跑，不改产品代码。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-companion.js'), 'utf8');
const between = (from, to) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `找不到 ${from} … ${to}`);
  return source.slice(start, end);
};

function harness({platform, busy, rate, covered} = {}) {
  let nextFrame, nextTimer, nextDelay = 0, paints = 0, nowMs = 1000;
  const observers = [];
  let rectCalls = 0;
  let latestCanvas = null;
  const makeCanvas = () => {
    const canvas = {width: 300, height: 150, parentElement: null,
      classList: {add() {}, remove() {}, contains: () => false},
      remove() { this.parentElement = null; }};
    canvas.getContext = () => {
      const ctx = {canvas, globalAlpha: 1};
      for (const name of ['setTransform', 'clearRect', 'fillRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'fill',
        'ellipse', 'quadraticCurveTo', 'translate', 'rotate', 'drawImage']) ctx[name] = () => {};
      ctx.clearRect = () => { paints++; };
      ctx.createLinearGradient = ctx.createRadialGradient = () => ({addColorStop() {}});
      return ctx;
    };
    return canvas;
  };
  const makeCard = () => {
    const card = {
      getBoundingClientRect: () => { rectCalls += 1; return {width: 640, height: 360}; },
      prepend(node) { node.parentElement = card; latestCanvas = node; },
    };
    return card;
  };
  let card = makeCard();
  const root = {dataset:{pinkiePlatform:platform}, getAttribute: name => (name === 'data-laolao-mode' ? 'chat' : null), hasAttribute: name => busy && name === 'data-cle-live'};
  const context = {
    Math, Number, String, Array, Map, Error,
    devicePixelRatio: 1,
    performance: {now: () => nowMs},
    requestAnimationFrame: fn => { nextFrame = fn; return 1; },
    cancelAnimationFrame: () => { nextFrame = null; },
    setTimeout: (fn, ms) => { nextTimer = fn; nextDelay = ms; return 1; },
    clearTimeout: () => { nextTimer = null; },
    // 和浏览器一样：disconnect() 之后不再回调。
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; this.targets = new Set(); observers.push(this); }
      observe(target) { this.targets.add(target); }
      disconnect() { this.targets.clear(); }
    },
    document: {
      hidden: false,
      documentElement: root,
      querySelector: sel => (sel === '.card.chat' ? card :
        covered && sel === '.laolao-mode-transition--fx:not(.is-leaving)' ? {} : null),
      getElementById: () => null,
      createElement: () => makeCanvas(),
      addEventListener() {},
    },
    window: {addEventListener() {}},
    prefs: {ambient: true},
    reduced: () => false,
    mode: () => 'chat',
    tuned: (key, fallback) => rate ?? fallback,
    t0: 0,
    density: n => n,
    canvasRatio: cap => Math.min(cap, 1),
    el: () => makeCanvas(),
  };
  const ambient = vm.runInNewContext(`(() => { ${between('const ambient = (() => {', '\n  const beat = ')} return ambient; })()`, context);
  const live = () => observers.filter(o => o.targets.size > 0);
  return {
    ambient,
    live,
    paintAt(t) { nowMs = t; const fn = nextFrame; nextFrame = null; if (fn) fn(t); return paints; },
    runTimer() { const fn = nextTimer; nextTimer = null; if (fn) fn(); },
    get nextDelay() { return nextDelay; },
    get hasFrame() { return Boolean(nextFrame); },
    get card() { return card; },
    get rectCalls() { return rectCalls; },
    get canvas() { return latestCanvas; },
    setMode(next) { context.mode = () => next; },
    // 聊天卡片重渲染把画布摘掉了
    detachCanvas() { latestCanvas.parentElement = null; },
    swapCard() { const old = card; card = makeCard(); return old; },
    // 卡片尺寸变一次：只回调还连着的观察器；数 resize() 读了几次卡片尺寸。
    fireResize() { rectCalls = 0; for (const o of live()) o.cb([]); return rectCalls; },
  };
}

test('全屏氛围固定不超过 12 fps，保留更低的自选帧率，且改由定时器唤醒单次 rAF', () => {
  for (const [platform, busy, rate, expectedMinDelay] of [
    ['windows', true, 30, 80], ['windows', true, 6, 160],
    ['windows', false, 30, 80], ['mac', true, 30, 80],
  ]) {
    const h = harness({platform, busy, rate});
    h.ambient.sync();
    assert.equal(h.paintAt(1000), 1);
    assert.equal(h.hasFrame, false, '画完一帧后不再空转预约下一次 rAF');
    assert.ok(h.nextDelay >= expectedMinDelay, `rate=${rate} delay=${h.nextDelay} >= ${expectedMinDelay}`);
    h.runTimer();
    assert.equal(h.hasFrame, true, '定时器到期后唤醒单次 rAF');
    assert.equal(h.paintAt(1000 + h.nextDelay), 2);
  }
});

test('完整转场覆盖时不在改主题的同一轮强制布局，复用卡片也能恢复画布', () => {
  const h = harness({covered: true, platform: 'windows'});
  h.ambient.sync();
  assert.equal(h.rectCalls, 0);
  assert.equal(h.fireResize(), 1);
  assert.equal(h.canvas.width, 640);
  assert.equal(h.canvas.height, 360);
  const observer = h.live()[0];
  let observed = 0;
  const observe = observer.observe.bind(observer);
  observer.observe = target => { observed++; observe(target); };
  h.setMode('project');
  h.ambient.sync();
  assert.equal(h.rectCalls, 1);
  assert.equal(observed, 1);
  assert.equal(h.fireResize(), 1);
  assert.equal(h.canvas.width, 640);
  assert.equal(h.live().length, 1);
  assert.equal(h.paintAt(1100), 1);
});

test('画布反复被摘下重建，只留一个连着的尺寸观察器，尺寸变一次只 resize 一次', () => {
  const h = harness();
  h.ambient.sync();
  assert.equal(h.live().length, 1, '第一次挂上画布就有一个观察器');
  for (let i = 0; i < 5; i++) { h.detachCanvas(); h.ambient.sync(); }
  assert.equal(h.live().length, 1, '重建 5 次后仍只有一个观察器连着');
  assert.equal(h.fireResize(), 1, '卡片尺寸变一次，resize() 只跑一遍');
});

test('聊天卡片换了一张：旧卡片上的观察器断开，只盯新卡片', () => {
  const h = harness();
  h.ambient.sync();
  const oldCard = h.swapCard();
  h.ambient.sync();
  const live = h.live();
  assert.equal(live.length, 1, '只留一个观察器');
  assert.ok(live[0].targets.has(h.card), '盯的是新卡片');
  assert.ok(!live.some(o => o.targets.has(oldCard)), '旧卡片不再被观察器拽着');
});
