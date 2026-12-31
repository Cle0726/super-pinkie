import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

test('domWatch.watch shares one observer across subscribers and narrows observation options', () => {
  const src = read('ui/injections/laolao-dom-watch.js');
  const observers = [];
  const rafQueue = [];

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.observeCalls = [];
      this.disconnectCalls = 0;
      observers.push(this);
    }
    observe(target, opts) {
      this.observeCalls.push({target, opts});
    }
    disconnect() {
      this.disconnectCalls += 1;
    }
    trigger(records) {
      this.cb(records, this);
    }
  }

  const root = {};
  let queryCalls = 0;
  const matched = [{id: 'a'}];
  const document = {
    documentElement: root,
    hidden: false,
    querySelectorAll() {
      queryCalls += 1;
      return matched;
    },
    addEventListener() {},
  };
  const window = {setInterval: () => 1, clearInterval() {}};
  const ctx = {
    window,
    document,
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame(cb) { rafQueue.push(cb); return rafQueue.length; },
  };
  vm.runInNewContext(src, ctx);

  // Lazy at load time
  assert.equal(observers.length, 0);
  assert.equal(window.Pinkie.domWatch.stats().createdObservers, 0);

  let h1Calls = 0;
  let h2Calls = 0;
  const s1 = window.Pinkie.domWatch.watch('.same', () => { h1Calls += 1; }, {attributes: false, characterData: false});
  const s2 = window.Pinkie.domWatch.watch('.same', () => { h2Calls += 1; }, {attributes: false, characterData: false});

  assert.equal(observers.length, 1, 'multiple watch() subscribers must share one observer');
  assert.deepEqual({...observers[0].observeCalls.at(-1).opts}, {
    childList: true,
    attributes: false,
    characterData: false,
    subtree: true,
  });

  observers[0].trigger([{type: 'childList'}]);
  assert.equal(rafQueue.length, 1, 'shared hub must schedule one rAF per frame');
  rafQueue.shift()();
  assert.equal(h1Calls, 1);
  assert.equal(h2Calls, 1);
  assert.equal(queryCalls, 1, 'identical selector must be queried once per frame');

  // Disconnecting one keeps observer alive; disconnecting last disconnects it
  s1.disconnect();
  assert.equal(observers[0].disconnectCalls, 0);
  s2.disconnect();
  assert.equal(observers[0].disconnectCalls, 1);
});

test('process-card ignores non-process addedNodes and guards duplicate thinking attribute writes', () => {
  const src = read('ui/injections/laolao-process-card.js');
  const frames = [];
  const timers = [];
  let observer = null;
  let attrWrites = 0;
  const detailsDataset = {};
  Object.defineProperty(detailsDataset, 'pinkieHasThinking', {
    configurable: true,
    enumerable: true,
    get() { return this._v; },
    set(v) { attrWrites += 1; this._v = v; },
  });
  const details = {dataset: detailsDataset, open: true, querySelector: () => null, append() {}};
  const card = {
    nodeType: 1,
    isConnected: true,
    dataset: {pinkieProcess: 'pinkie:process:agent:main:test:1'},
    matches: (sel) => sel === '.chat-group--process[data-pinkie-process]',
    closest: (sel) => (sel === '.chat-group--process[data-pinkie-process]' ? card : null),
    querySelector: (sel) => (sel === 'details.pinkie-process' ? details : null),
    querySelectorAll: () => [],
  };
  const pane = {requestUpdate() {}};
  const document = {
    documentElement: {},
    visibilityState: 'visible',
    createElement: () => ({dataset: {}, classList: {contains: () => false}}),
    querySelector: () => pane,
    querySelectorAll: () => [card],
    addEventListener() {},
  };
  const window = {
    addEventListener() {},
    Pinkie: {domWatch: {createObserver: (fn) => ({watch() { observer = fn; }, disconnect() {}}), poll: () => ({stop() {}})}},
  };
  const ctx = {
    window,
    document,
    location: {href: 'http://localhost/chat?session=agent%3Amain%3Atest'},
    localStorage: {getItem: () => JSON.stringify({'pinkie:process:agent:main:test:1': {text: 'hello', ms: 1000}}), setItem() {}},
    Image: class {},
    URL,
    performance: {now: () => 100},
    matchMedia: () => ({matches: false}),
    requestAnimationFrame(cb) { frames.push(cb); return frames.length; },
    cancelAnimationFrame() {},
    setTimeout(cb, ms) { timers.push({cb, ms}); return timers.length; },
    clearTimeout() {},
    setInterval() {},
    console,
  };
  vm.runInNewContext(src, ctx);
  for (const cb of frames.splice(0)) cb();
  assert.equal(attrWrites, 1, 'initial index writes data-pinkie-has-thinking once');

  // Re-marking the same card must not re-write unchanged dataset.pinkieHasThinking
  observer([{type: 'childList', target: card, addedNodes: [], removedNodes: []}]);
  for (const cb of frames.splice(0)) cb();
  assert.equal(attrWrites, 1, 'unchanged thinking presence must not emit redundant attribute writes');

  // Unrelated non-process node addition must not schedule any rAF
  const plainDiv = {nodeType: 1, matches: () => false, querySelectorAll: () => []};
  const plainText = {nodeType: 3};
  observer([{type: 'childList', target: {closest: () => null}, addedNodes: [plainDiv, plainText], removedNodes: []}]);
  assert.equal(frames.length, 0, 'unrelated DOM additions must not schedule process-card work');

  // updateBox defers scrollHeight read via queueThinkingScroll instead of synchronous reflow
  assert.match(src, /queueThinkingScroll\(shell,\s*!isTyping\)/);
  assert.doesNotMatch(src, /if \(live && !opened && changed && box\.dataset\.pinkieFollow !== "0"\) shell\.scrollTop = shell\.scrollHeight;/);
});

test('GSAP tickers sleep on load and classic-shell / companion guard no-op DOM attribute mutations', () => {
  const quietSrc = read('ui/injections/laolao-quiet.js');
  const deskAfterSrc = read('ui/injections/vendor/study-desk-after.js');
  const classicSrc = read('ui/injections/laolao-classic-shell.js');
  const companionSrc = read('ui/injections/laolao-companion.js');

  assert.match(quietSrc, /window\.gsap\?\.ticker\?\.sleep\?\.\(\)/);
  assert.match(quietSrc, /ACTIVE_IDLE_AFTER\s*=\s*15_000/);
  assert.match(deskAfterSrc, /gsap\.ticker\?\.sleep\?\.\(\)/);
  assert.match(classicSrc, /if \(!more\.classList\.contains\("laolao-classic-more"\)\)/);
  assert.match(classicSrc, /if \(more\.getAttribute\("type"\) !== "button"\)/);
  assert.match(companionSrc, /if \(caption\.classList\.contains\("is-shown"\)\) caption\.classList\.remove\("is-shown"\)/);
  assert.doesNotMatch(companionSrc, /void buddy\.offsetWidth/);

  const rigSrc = read('ui/injections/laolao-buddy-rig.js');
  assert.match(rigSrc, /this\.frameTimer\s*=\s*setTimeout/);
  assert.doesNotMatch(rigSrc, /checkVisibility/);
  assert.doesNotMatch(rigSrc, /if \(this\.hiddenNow\) \{ this\.last = now; this\.raf = requestAnimationFrame/);

  const procSrc = read('ui/injections/laolao-process-card.js');
  assert.doesNotMatch(procSrc, /snapshot = viewport\?\.capture\?\.\(pane\)/);

  const bridgeSrc = read('app/windows_bridge_scripts.py');
  assert.doesNotMatch(bridgeSrc, /observer\?\.observe\(document\.body,\{subtree:true,childList:true,attributes:true/);
  assert.doesNotMatch(bridgeSrc, /const interval=setInterval\(update,1200\)/);
  assert.match(bridgeSrc, /event\?\.type==='scroll' && event\.target!==document/);

  const domWatchSrc = read('ui/injections/laolao-dom-watch.js');
  assert.match(domWatchSrc, /try \{ entry\.handler\(/);
});
