// Product regression contracts against the actual packaged native viewport.
// The browser supplies real DOM, scroll geometry and event dispatch. Observer
// deliveries and RAF are deliberately controlled for the original deterministic
// lifecycle/replacement negatives; the observer callbacks are native bundle code.
const test = require('node:test');

let browser;
let bootControlUi;
test.before(async () => {
  const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
  ({bootControlUi} = await import('./helpers/control-ui-native.mjs'));
  browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
});
test.after(async () => { await browser?.close(); });

function installFixture() {
  // Install before the real bundle captures these constructors. No production
  // code or native methods are patched; the test controls only observer delivery.
  const observers = {intersection: [], resize: [], mutation: []};
  const observer = kind => class {
    constructor(callback, options) { this.callback = callback; this.options = options; this.targets = new Set(); observers[kind].push(this); }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); this.disconnected = true; }
    fire(entries) { this.callback(entries); }
  };
  const OriginalMutationObserver = window.MutationObserver;
  // The previous VM oracle explicitly modeled content-visibility support.
  // Force only that feature gate for controlled observer delivery here; the
  // complementary real-browser cases below use the actual engine support.
  const supports = CSS.supports.bind(CSS);
  CSS.supports = (...args) => args[0] === 'content-visibility' && args[1] === 'hidden' ? true : supports(...args);
  window.IntersectionObserver = observer('intersection');
  window.ResizeObserver = observer('resize');
  window.MutationObserver = class extends OriginalMutationObserver {
    constructor(callback) { super(callback); observers.mutation.push(this); }
  };
  const eq = (actual, expected, label = '') => {
    if (!Object.is(actual, expected)) throw Error(label + ' expected ' + String(expected) + ', got ' + String(actual));
  };
  globalThis.assert = {
    equal: eq,
    deepEqual(actual, expected) {
      eq(actual.length, expected.length, 'array length');
      actual.forEach((value, i) => eq(value, expected[i], 'array index ' + i));
    },
  };
  globalThis.harness = () => {
    const api = window.__pinkieChatViewport;
    api.dispose();
    document.getElementById('viewport-fixture')?.remove();
    for (const list of Object.values(observers)) list.length = 0;
    const host = document.createElement('div');
    host.id = 'viewport-fixture';
    host.style.cssText = 'position:absolute;top:20px;left:20px;display:flex;gap:20px';
    const style = document.createElement('style');
    style.textContent = '#viewport-fixture .chat-thread{display:block;overflow:auto;overflow-anchor:none;width:800px;height:300px;box-sizing:border-box;flex:none;margin:0;padding:0;border:0;position:relative} #viewport-fixture .chat-thread-inner{display:block;box-sizing:border-box;width:auto;max-width:none;height:auto;min-height:0;padding:0;margin:0;border:0;gap:0} #viewport-fixture .chat-thread-inner > :is(.chat-group,.chat-virtual-row){display:block;box-sizing:border-box;min-height:0;max-width:none;width:auto;height:var(--fixture-row-height);margin:0;padding:0;border:0;gap:0}';
    host.append(style);
    document.body.append(host);
    const frames = new Map(), intervals = new Map(), listeners = new Map();
    let nextId = 1;
    window.requestAnimationFrame = fn => { const id = nextId++; frames.set(id, fn); return id; };
    window.cancelAnimationFrame = id => frames.delete(id);
    window.setInterval = fn => { const id = nextId++; intervals.set(id, fn); return id; };
    window.clearInterval = id => intervals.delete(id);
    listeners.set('resize', () => window.dispatchEvent(new Event('resize')));
    function addPane({native = false, count = 15, top = 450} = {}) {
      const thread = document.createElement('div'), inner = document.createElement('div');
      thread.className = 'chat-thread';
      inner.className = 'chat-thread-inner' + (native ? ' chat-thread-inner--virtual' : '');
      // The standalone browser fixture has no custom chat pane. Native viewport
      // resolves the real inner element as its scope; supply the same state
      // fields that the production pane owns.
      const pane = inner;
      pane.state = {sessionKey: 'session-' + host.children.length, chatUserNearBottom:false, chatFollowLocked:true};
      pane.updateComplete = Promise.resolve();
      thread.dispatch = (type, init) => thread.dispatchEvent(type === 'wheel' ? new WheelEvent(type, init) : new Event(type));
      let width = 800;
      Object.defineProperty(thread, 'width', {
        get: () => width,
        set(value) {
          width = value;
          thread.style.width = value + 'px';
          for (const row of inner.children) row.style.setProperty('--fixture-row-height', row.baseHeight * (width < 600 ? 2 : 1) + 'px');
        },
      });
      function addRow(id, baseHeight = 100) {
        const row = document.createElement('div');
        row.className = native ? 'chat-virtual-row' : 'chat-group';
        row.id = id;
        row.baseHeight = baseHeight;
        row.style.setProperty('--fixture-row-height', baseHeight * (width < 600 ? 2 : 1) + 'px');
        inner.append(row);
        return row;
      }
      const rows = Array.from({length:count}, (_,i) => addRow('message-' + i));
      thread.append(inner);
      host.append(thread);
      thread.scrollTop = top;
      return {pane, thread, inner, rows, addRow};
    }
    function start() { api.install(); return api; }
    async function flush() {
      for (let turn = 0; turn < 8; turn++) {
        await Promise.resolve();
        const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn(performance.now()));
      }
    }
    return {document, window, observers, frames, intervals, listeners, addPane, start, flush};
  };
}
function nativeTest(name, body) {
  test(name, async () => {
    const page = await browser.newPage({viewport: {width: 1800, height: 900}});
    try {
      await page.addInitScript(installFixture);
      const url = 'http://pinkie-viewport-fixture.test/';
      await page.route('**/*', route => route.request().url() === url
        ? route.fulfill({contentType:'text/html', body:'<!doctype html><html><head></head><body></body></html>'})
        : route.abort());
      await page.goto(url);
      await bootControlUi(page, () => !!window.__pinkieChatViewport && window.__laolaoPerf === true);
      await page.evaluate(body);
    } finally { await page.close(); }
  });
}

nativeTest('native virtual rows retain sole ownership of DOM, scrolling, and width changes', async () => {
  const h = harness(), p = h.addPane({native: true, count: 18});
  const api = h.start(); await h.flush();
  assert.equal(h.observers.intersection.length, 0);
  assert.equal(h.observers.resize.length, 0);
  assert.equal(h.observers.mutation.length, 0);
  const children = [...p.inner.children];
  const result = api.preserve(p.pane, () => { p.thread.scrollTop = 725; return 'unchanged'; });
  api.restore(api.capture(p.pane));
  p.thread.width = 400;
  h.listeners.get('resize')(); await h.flush();
  assert.equal(result, 'unchanged');
  assert.equal(p.thread.scrollTop, 725);
  assert.deepEqual([...p.inner.children], children);
  assert.equal(p.inner.querySelectorAll('[data-pinkie-offscreen]').length, 0);
  assert.equal(api.inspect()[0].mountedRows, 18);
});

nativeTest('removing a history prefix preserves the visible message and its pixel offset', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  const before = p.rows[4].getBoundingClientRect().top;
  api.preserve(p.pane, () => { p.rows[0].remove(); p.rows[1].remove(); });
  await h.flush();
  assert.equal(p.thread.scrollTop, 250);
  assert.equal(p.rows[4].getBoundingClientRect().top, before);
});

nativeTest('multiple updates before the same paint retain the original reading anchor', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  const before = p.rows[4].getBoundingClientRect().top;
  api.preserve(p.pane, () => p.rows[0].remove());
  api.preserve(p.pane, () => p.rows[1].remove());
  await h.flush();
  assert.equal(p.thread.scrollTop, 250);
  assert.equal(p.rows[4].getBoundingClientRect().top, before);
});

nativeTest('the next visible message anchors when the first visible message is removed', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  const before = p.rows[5].getBoundingClientRect().top;
  api.preserve(p.pane, () => p.rows[4].remove());
  await h.flush();
  assert.equal(p.rows[5].getBoundingClientRect().top, before);
  assert.equal(p.thread.scrollTop, 350);
});

nativeTest('anchor lookup survives Lit replacing a message element with the same ID', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  const before = p.rows[4].getBoundingClientRect().top;
  const snapshot = api.capture(p.pane);
  const replacement = p.addRow('message-4');
  replacement.remove();
  p.rows[4].replaceWith(replacement);
  p.rows[0].remove();
  api.restore(snapshot); await h.flush();
  assert.equal(replacement.getBoundingClientRect().top, before);
});

nativeTest('sidebar width changes invalidate parked heights and keep each pane independent', async () => {
  const h = harness(), left = h.addPane(), right = h.addPane({top: 600});
  const api = h.start(); await h.flush();
  const leftIO = h.observers.intersection.find((io) => io.targets.has(left.rows[0]));
  leftIO.fire([{target: left.rows[0], isIntersecting: false}]);
  assert.equal(left.rows[0].hasAttribute('data-pinkie-offscreen'), true);
  const anchorTop = left.rows[4].getBoundingClientRect().top;
  left.thread.width = 400;
  h.observers.resize.find((ro) => ro.targets.has(left.thread)).fire([]);
  await h.flush();
  assert.equal(left.rows[0].hasAttribute('data-pinkie-offscreen'), false);
  assert.equal(left.rows[4].getBoundingClientRect().top, anchorTop);
  assert.equal(left.thread.scrollTop, 850);
  assert.equal(right.thread.scrollTop, 600);
  assert.equal(api.inspect().length, 2);
});

nativeTest('only explicit unlocked follow at the bottom keeps following appended messages', async () => {
  const h = harness(), p = h.addPane({top: 1200});
  const api = h.start(); await h.flush();
  api.preserve(p.pane, () => p.addRow('unfollowed'));
  await h.flush();
  assert.equal(p.thread.scrollTop, 1200);
  p.thread.scrollTop = p.thread.scrollHeight - p.thread.clientHeight;
  p.pane.state.chatUserNearBottom = true; p.pane.state.chatFollowLocked = false;
  api.preserve(p.pane, () => p.addRow('followed'));
  await h.flush();
  assert.equal(p.thread.scrollTop, p.thread.scrollHeight - p.thread.clientHeight);
});

nativeTest('new reader input cancels a queued asynchronous anchor restoration', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  let commit;
  p.pane.updateComplete = new Promise((resolve) => { commit = resolve; });
  api.preserve(p.pane, () => p.rows[0].remove());
  p.thread.dispatch('wheel', {deltaY: -100});
  p.thread.scrollTop = 100; p.thread.dispatch('scroll');
  commit(); await h.flush();
  assert.equal(p.thread.scrollTop, 100);
  assert.equal(p.thread.style.getPropertyValue('overflow-anchor'), '');
});

nativeTest('preserve waits for both optional async work and Lit updateComplete', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  const anchorTop = p.rows[4].getBoundingClientRect().top;
  let finishWork, commit;
  const work = new Promise((resolve) => { finishWork = resolve; });
  p.pane.updateComplete = new Promise((resolve) => { commit = resolve; });
  assert.equal(api.preserve(p.pane, () => work), work);
  p.rows[0].remove(); await h.flush();
  assert.equal(p.thread.scrollTop, 450);
  finishWork(); await h.flush();
  assert.equal(p.thread.scrollTop, 450);
  commit(); await h.flush();
  assert.equal(p.rows[4].getBoundingClientRect().top, anchorTop);
});

nativeTest('session changes prevent old snapshots from restoring into the next conversation', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  api.preserve(p.pane, () => { p.rows[0].remove(); p.pane.state.sessionKey = 'different-session'; });
  await h.flush();
  assert.equal(p.thread.scrollTop, 450);
});

nativeTest('same-key resets and controller replacements cannot replay an old reading position', async () => {
  for (const reset of [
    (pane) => { pane.state.currentSessionId = 'new-incarnation'; },
    (pane) => { pane.state = {...pane.state}; },
  ]) {
    const h = harness(), p = h.addPane();
    const api = h.start(); await h.flush();
    api.preserve(p.pane, () => { p.rows[0].remove(); reset(p.pane); });
    await h.flush();
    assert.equal(p.thread.scrollTop, 450);
  }
});

nativeTest('removed rows and panes release all observer and snapshot references', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  const io = h.observers.intersection[0];
  io.fire([{target: p.rows[0], isIntersecting: false}]);
  p.rows[0].remove();
  // A real native ResizeObserver delivery schedules reconciliation on RAF.
  h.observers.resize[0].fire([]); await h.flush();
  assert.equal(io.targets.has(p.rows[0]), false);
  assert.equal(p.rows[0].hasAttribute('data-pinkie-offscreen'), false);
  assert.equal(api.inspect()[0].observed, 14);
  p.inner.remove();
  // Public lifecycle refresh (not the diagnostic inspect) prunes the old pane.
  api.install(); await h.flush();
  assert.equal(io.targets.size, 0);
  assert.equal(h.observers.resize[0].targets.size, 0);
  assert.equal(h.observers.mutation.length, 0);
  assert.equal(api.inspect().length, 0);
});

nativeTest('dispose cancels pending work and install can reactivate without duplicate observers', async () => {
  const h = harness(), p = h.addPane();
  const api = h.start(); await h.flush();
  api.preserve(p.pane, () => p.rows[0].remove());
  api.dispose(); await h.flush();
  assert.equal(api.inspect().length, 0);
  assert.equal(h.intervals.size, 0);
  assert.equal(h.frames.size, 0);
  assert.equal(p.thread.scrollTop, 450);
  api.install(); api.install(); await h.flush();
  assert.equal(api.inspect().length, 1);
  assert.equal(h.intervals.size, 0, 'native lifecycle has no legacy polling interval');
  assert.equal(h.observers.intersection.filter((io) => !io.disconnected).length, 1);
});

nativeTest('an upward programmatic clamp keeps the native follow state unlocked',async()=>{
 const h=harness(),p=h.addPane({top:1200});p.pane.state.chatUserNearBottom=true;p.pane.state.chatFollowLocked=false;
 h.start();await h.flush();const state=p.pane.state;
 // The native scroll handler used to classify any negative delta as reading.
 state.chatLastScrollTop=1200;state.chatIsProgrammaticScroll=true;
 for(const row of p.rows.slice(0,4))row.remove();p.thread.scrollTop=800;state.chatProgrammaticScrollTarget=p.thread.scrollHeight;
 p.thread.addEventListener('scroll',()=>{const delta=p.thread.scrollTop-state.chatLastScrollTop;state.chatLastScrollTop=p.thread.scrollTop;
  if(state.chatIsProgrammaticScroll&&delta>=0&&p.thread.scrollTop>=state.chatProgrammaticScrollTarget-p.thread.clientHeight)return;
  if(delta<0&&p.thread.scrollHeight-p.thread.scrollTop-p.thread.clientHeight>100)state.chatFollowLocked=true;
 });
 p.thread.dispatch('scroll');assert.equal(state.chatLastScrollTop,800);assert.equal(state.chatFollowLocked,false);assert.equal(state.chatUserNearBottom,true);
 await h.flush();assert.equal(state.chatIsProgrammaticScroll,false);
});

nativeTest('viewport restoration publishes the exact native scroll baseline before layout events',async()=>{
 const h=harness(),p=h.addPane({top:450}),api=h.start();await h.flush();
 api.preserve(p.pane,()=>{p.rows[0].remove();});
 p.thread.scrollTop=200;p.thread.dispatch('scroll');assert.equal(p.pane.state.chatLastScrollTop,200);assert.equal(p.pane.state.chatIsProgrammaticScroll,true);
 await h.flush();assert.equal(p.pane.state.chatLastScrollTop,p.thread.scrollTop);
});

nativeTest('an explicit send cancels an old reader anchor and follows the next append',async()=>{
 const h=harness(),p=h.addPane({top:450}),api=h.start();await h.flush();
 api.preserve(p.pane,()=>{p.rows[0].remove();});api.follow(p.pane);
 p.pane.state.chatFollowLocked=false;p.pane.state.chatUserNearBottom=true;
 api.preserve(p.pane,()=>p.addRow('new-user',200));await h.flush();
 assert.equal(p.thread.scrollTop,p.thread.scrollHeight-p.thread.clientHeight);
});

nativeTest('Lit reusing a row for a different message cannot replace the reading anchor', async () => {
  const h = harness(), p = h.addPane();
  for (let i=0;i<p.rows.length;i++) {
    p.rows[i].id=''; const bubble=h.document.createElement('div');bubble.className='chat-bubble';bubble.id=`msg:assistant:${1000+i}:${i}`;p.rows[i].append(bubble);
  }
  const api=h.start();await h.flush();const before=p.rows[4].getBoundingClientRect().top;
  const snapshot=api.capture(p.pane);
  // Lit keeps the group nodes and patches their content after the leading two
  // messages leave the page. The old node now contains a different message.
  for(let i=0;i<p.rows.length;i++)p.rows[i].querySelector('.chat-bubble').id=`msg:assistant:${1002+i}:${i}`;
  api.restore(snapshot);await h.flush();
  assert.equal(p.rows[2].getBoundingClientRect().top,before);
  assert.equal(p.thread.scrollTop,250);
});

// The observer still runs the browser's real intersection algorithm. Track
// actual target membership only so assertions can precede diagnostic inspect().
function trackNativeViewportObservers() {
  const io = window.IntersectionObserver;
  const ro = window.ResizeObserver;
  const records = {intersection:[], resize:[]};
  window.__viewportObserverRecords = records;
  function track(Original, kind) {
    return class extends Original {
      constructor(callback, options) {
        super(callback, options);
        this.targets = new Set();
        this.fixtureRoot = options?.root || null;
        records[kind].push(this);
      }
      observe(target, options) { this.targets.add(target); super.observe(target, options); }
      unobserve(target) { this.targets.delete(target); super.unobserve(target); }
      disconnect() { this.targets.clear(); super.disconnect(); }
    };
  }
  if (io) window.IntersectionObserver = track(io,'intersection');
  if (ro) window.ResizeObserver = track(ro,'resize');
}

// Complement the deterministic negatives with the browser's actual observers,
// RAF/scroll and CSS support (not the controlled observer deliveries above).
test('native viewport in the real browser owns 18 virtual rows and releases an ordinary removed row', async () => {
  const page = await browser.newPage({viewport: {width: 1400, height: 900}});
  try {
    await page.addInitScript(trackNativeViewportObservers);
    const url = 'http://pinkie-viewport-fixture.test/';
    await page.route('**/*', route => route.request().url() === url
      ? route.fulfill({contentType:'text/html', body:'<!doctype html><html><head></head><body></body></html>'})
      : route.abort());
    await page.goto(url);
    await bootControlUi(page, () => !!window.__pinkieChatViewport && window.__laolaoPerf === true);
    const result = await page.evaluate(async () => {
      const api = window.__pinkieChatViewport;
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const fixture = (virtual, count) => {
        const thread = document.createElement('div');
        thread.className = 'chat-thread';
        thread.style.cssText = 'width:800px;height:300px;overflow:auto;overflow-anchor:none;display:block';
        const inner = document.createElement('div');
        inner.className = 'chat-thread-inner' + (virtual ? ' chat-thread-inner--virtual' : '');
        inner.style.cssText = 'width:auto;max-width:none;display:block;padding:0;margin:0;gap:0';
        const rows = Array.from({length:count}, (_,i) => {
          const row = document.createElement('div');
          row.className = virtual ? 'chat-virtual-row' : 'chat-group';
          row.style.cssText = 'height:100px;box-sizing:border-box;margin:0;padding:0;display:block';
          row.textContent = 'Synthetic row ' + i;
          inner.append(row);
          return row;
        });
        thread.append(inner);document.body.append(thread);
        return {thread, inner, rows};
      };
      api.dispose();
      const virtual = fixture(true, 18), ordinary = fixture(false, 15);
      virtual.thread.scrollTop = 450;
      api.install();
      await frame();
      const observer = window.__viewportObserverRecords.intersection.find(record => record.fixtureRoot === ordinary.thread);
      const resize = window.__viewportObserverRecords.resize.find(record => record.targets.has(ordinary.thread));
      const initial = api.inspect();
      api.preserve(virtual.inner, () => {virtual.thread.scrollTop = 725;});
      api.restore(api.capture(virtual.inner));
      virtual.thread.style.width = '400px';
      window.dispatchEvent(new Event('resize'));
      ordinary.rows[0].remove();
      await frame(); await frame();
      const observedBeforeDiagnostic = observer ? {count:observer.targets.size, retained:observer.targets.has(ordinary.rows[0])} : null;
      const updated = api.inspect();
      const virtualStable = virtual.rows.every((row,i) => virtual.inner.children[i] === row);
      const top = virtual.thread.scrollTop;
      const parked = virtual.inner.querySelectorAll('[data-pinkie-offscreen]').length;
      ordinary.thread.remove();virtual.thread.remove();
      api.install();
      const disconnectedBeforeDiagnostic = {observed:observer?.targets.size ?? 0, resize:resize?.targets.size ?? 0};
      const final = api.inspect();
      return {initial, updated, virtualStable, top, parked, final, observedBeforeDiagnostic, disconnectedBeforeDiagnostic};
    });
    const assert = require('node:assert/strict');
    assert.deepEqual(result.initial, [{native:true, observed:0, mountedRows:18}, {native:false, observed:15, mountedRows:15}]);
    assert.deepEqual(result.updated, [{native:true, observed:0, mountedRows:18}, {native:false, observed:14, mountedRows:14}]);
    assert.equal(result.virtualStable, true);
    assert.equal(result.top, 725);
    assert.equal(result.parked, 0);
    if (result.observedBeforeDiagnostic) assert.deepEqual(result.observedBeforeDiagnostic,{count:14,retained:false});
    assert.deepEqual(result.disconnectedBeforeDiagnostic,{observed:0,resize:0});
    assert.deepEqual(result.final, []);
  } finally { await page.close(); }
});

// Exercise the actual production Lit pane's update and disconnect entrypoints.
// Unlike inspect(), neither diagnostic query is allowed to cause the cleanup.
test('native pane update and disconnect release real observer targets before diagnostics', {timeout: 120_000}, async () => {
  const assert = require('node:assert/strict');
  const {installRealControlUi, startRealUiServer, openRealScenePage, assertRealPageLoaded} =
    await import('./visual/lib/real-harness.mjs');
  const installed = installRealControlUi();
  let server, context;
  try {
    server = await startRealUiServer({controlUiDir:installed.controlUiDir, runDir:installed.runDir, version:installed.version, ports:[0]});
    const opened = await openRealScenePage(browser,server.origin,'long-conversation','day',{initScript:trackNativeViewportObservers});
    context = opened.context;
    const {page} = opened;
    await assertRealPageLoaded(page);
    const setup = await page.evaluate(() => {
      const pane = document.querySelector('openclaw-chat-pane');
      const thread = pane?.querySelector('.chat-thread');
      const inner = thread?.querySelector('.chat-thread-inner');
      if (!pane || !thread || !inner || typeof pane.updated !== 'function') throw Error('missing actual native pane lifecycle');
      if (inner.classList.contains('chat-thread-inner--virtual')) throw Error('ordinary row lifecycle fixture expected');
      const canPark = CSS.supports('content-visibility','hidden');
      const records = window.__viewportObserverRecords;
      const io = records.intersection.find(record => record.fixtureRoot === thread);
      const ro = records.resize.find(record => record.targets.has(thread));
      if (canPark && !io) throw Error('native intersection observer not attached');
      if (!ro) throw Error('native resize observer not attached');
      const spacer = document.createElement('div');
      spacer.style.cssText = 'height:4000px;min-height:4000px;flex:none';
      inner.prepend(spacer);
      const addRow = () => {
        const row = document.createElement('div');
        row.className = 'chat-group';
        row.style.cssText = 'height:100px;min-height:100px;display:block;margin:0';
        row.textContent = 'Synthetic observer row';
        inner.prepend(row);
        // Actual native Lit post-update hook invokes viewport.sync(this).
        pane.updated();
        thread.scrollTop = thread.scrollHeight - thread.clientHeight;
        return row;
      };
      const row = addRow();
      window.__viewportLifecycle = {pane, thread, inner, spacer, addRow, row, io, ro, canPark};
      return {canPark};
    });
    if (setup.canPark) await page.waitForFunction(() => window.__viewportLifecycle.io.targets.has(window.__viewportLifecycle.row) && window.__viewportLifecycle.row.hasAttribute('data-pinkie-offscreen'));
    const released = await page.evaluate(async () => {
      const f = window.__viewportLifecycle;
      f.row.remove();
      f.pane.updated();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      // Native update/observer frame already cleaned the detached node:
      // deliberately do not call __pinkieChatViewport.inspect() here.
      const removed = {observed:f.io?.targets.has(f.row) ?? false, parked:f.row.hasAttribute('data-pinkie-offscreen')};
      f.row = f.addRow();
      return removed;
    });
    assert.deepEqual(released,{observed:false,parked:false});
    if (setup.canPark) await page.waitForFunction(() => window.__viewportLifecycle.io.targets.has(window.__viewportLifecycle.row) && window.__viewportLifecycle.row.hasAttribute('data-pinkie-offscreen'));
    const disconnected = await page.evaluate(() => {
      const f = window.__viewportLifecycle;
      // Actual custom element disconnection calls viewport.release(this).
      f.pane.remove();
      const beforeDiagnostic = {observed:f.io?.targets.size ?? 0, resize:f.ro.targets.size, parked:f.row.hasAttribute('data-pinkie-offscreen')};
      return beforeDiagnostic;
    });
    assert.deepEqual(disconnected,{observed:0,resize:0,parked:false});
    assert.deepEqual(opened.pageErrors,[]);
    assert.deepEqual(opened.failedRequests,[]);
  } finally {
    await context?.close();
    await server?.close();
    installed.cleanup();
  }
});
