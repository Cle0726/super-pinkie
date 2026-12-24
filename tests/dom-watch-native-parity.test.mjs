// M3 rework differential & product regression tests:
// Runs identical DOM MutationObserver and timer scenarios against the browser's
// native APIs and the real ui/injections/laolao-dom-watch.js (no mocks/stubs),
// The reminder regression uses the shipped control-ui boot registry.
import {bootControlUi} from './helpers/control-ui-native.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const DOM_WATCH_SRC = fs.readFileSync(path.join(REPO_ROOT, 'ui/injections/laolao-dom-watch.js'), 'utf8');
async function reminderPage(page) {
  await page.route('http://pinkie.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="chat" data-pinkie-study-desk="chat"><head><style>.dashboard-header{display:flex;width:900px;height:40px}</style></head><body><div class="dashboard-header"><div class="dashboard-header__actions"></div></div></body></html>',
  }));
  await page.goto('http://pinkie.test/');
  await page.evaluate(() => {
    localStorage.setItem('laolao:active-mode', 'chat');
    window.__laolaoSidebar = {gwRequest: async () => ({exams: [{name: '高等数学', daysLeft: 12, date: '2026-12-03'}]})};
  });
  await bootControlUi(page, () => window.Pinkie?.learning?.reminder);
  await page.evaluate(() => {
    document.documentElement.dataset.laolaoMode = 'chat';
    document.documentElement.dataset.pinkieStudyDesk = 'chat';
  });
}

async function launchBrowser() {
  const {chromium} = playwright();
  const engine = process.env.PINKIE_VISUAL_ENGINE || '';
  const opts = {headless: true};
  if (engine === 'msedge' || engine === 'chrome') {
    return chromium.launch({...opts, channel: engine});
  }
  const attempts = [opts, {...opts, channel: 'chrome'}, {...opts, channel: 'msedge'}];
  let lastError;
  for (const attempt of attempts) {
    try {
      return await chromium.launch(attempt);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

// One browser for the whole file. The launch promise is created once; a failure
// is remembered and rethrown for every test, not turned into a skip. Each
// scenario still opens its own context and closes it, so documents, timers,
// and page errors stay isolated.
let shared = null;
async function sharedBrowser() {
  shared ??= launchBrowser().then(
    (browser) => ({browser}),
    (error) => ({error}),
  );
  const got = await shared;
  if (got.error) throw got.error;
  return got.browser;
}

after(async () => {
  if (!shared) return;
  const got = await shared;
  if (got.browser) await got.browser.close();
});

async function runPair(browser, body) {
  const out = {};
  for (const kind of ['native', 'shared']) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
    try {
      await page.setContent('<!doctype html><html><head></head><body></body></html>');
      if (kind === 'shared') {
        await page.addScriptTag({content: DOM_WATCH_SRC});
      }
      const value = await page.evaluate(async ({mode, script}) => {
        window.__timeoutCalls = 0;
        const rawSetTimeout = window.setTimeout.bind(window);
        window.setTimeout = (...args) => {
          window.__timeoutCalls += 1;
          return rawSetTimeout(...args);
        };
        const wait = (ms) => new Promise((resolve) => rawSetTimeout(resolve, ms));
        const add = (tag = 'div') => document.body.appendChild(document.createElement(tag));
        const mk = (cb) => mode === 'shared'
          ? window.Pinkie.domWatch.createObserver(cb)
          : new MutationObserver(cb);
        const startPoll = (fn, ms) => {
          if (mode === 'shared') {
            const handle = window.Pinkie.domWatch.poll(fn, ms);
            return () => handle.stop();
          }
          const id = window.setInterval(fn, ms);
          return () => window.clearInterval(id);
        };
        const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
        const runner = new AsyncFn('wait', 'add', 'mk', 'startPoll', 'mode', script);
        return runner(wait, add, mk, startPoll, mode);
      }, {mode: kind, script: body});
      out[kind] = {value, pageErrors};
    } finally {
      await context.close();
    }
  }
  return out;
}

test('M3 differential: domWatch observers and polling match native browser APIs', async (t) => {
  const browser = await sharedBrowser();

  await t.test('multi-target observe and mixed observe+watch do not overwrite earlier targets', async () => {
    const res = await runPair(browser, `
      const a = add(), b = add();
      const hits = [];
      const o = mk((recs) => {
        for (const r of recs) hits.push({type: r.type, target: r.target === a ? 'a' : r.target === b ? 'b' : 'other', attr: r.attributeName});
      });
      o.observe(a, {attributes: true, attributeFilter: ['data-a']});
      if (mode === 'shared') o.watch(b, {childList: true});
      else o.observe(b, {childList: true, subtree: true});
      a.setAttribute('data-a', '1');
      a.setAttribute('data-ignored', '1');
      b.append('x');
      await wait(40);
      o.disconnect();
      return hits;
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.equal(res.shared.value.length, 2);
  });

  await t.test('re-observing the same target replaces options without losing earlier queued records', async () => {
    const res = await runPair(browser, `
      const a = add();
      const events = [];
      const o = mk((recs) => {
        for (const r of recs) events.push({type: r.type, attr: r.attributeName});
      });
      o.observe(a, {childList: true});
      a.append('before');
      o.observe(a, {attributes: true, attributeFilter: ['data-keep']});
      a.append('after');
      a.setAttribute('data-skip', '1');
      a.setAttribute('data-keep', '2');
      await wait(40);
      o.disconnect();
      return events;
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.deepEqual(res.shared.value, [
      {type: 'childList', attr: null},
      {type: 'attributes', attr: 'data-keep'},
    ]);
  });

  await t.test('disconnect discards pending records and disconnect->mutate->observe does not self-trigger', async () => {
    const res = await runPair(browser, `
      const a = add();
      let droppedCalls = 0;
      const d = mk(() => { droppedCalls += 1; });
      d.observe(a, {childList: true});
      a.append('discard-me');
      d.disconnect();
      await wait(30);

      const b = add();
      let loopCalls = 0;
      let o;
      o = mk(() => {
        loopCalls += 1;
        if (loopCalls > 40) return;
        o.disconnect();
        b.append('self');
        o.observe(b, {childList: true});
      });
      o.observe(b, {childList: true});
      b.append('seed');
      await wait(200);
      o.disconnect();
      return {droppedCalls, loopCalls};
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.deepEqual(res.shared.value, {droppedCalls: 0, loopCalls: 1});
  });

  await t.test('observe ignores mutations that happened before registration without dropping records for existing observers', async () => {
    const res = await runPair(browser, `
      const a = add();
      let existingCount = 0;
      let lateCount = 0;
      const existing = mk((recs) => { existingCount += recs.length; });
      existing.observe(a, {childList: true, attributes: true, subtree: true});
      a.append('before');
      a.setAttribute('data-k', 'before');
      const late = mk((recs) => { lateCount += recs.length; });
      late.observe(a, {childList: true, attributes: true, subtree: true});
      await wait(40);
      a.setAttribute('data-k', 'after');
      await wait(40);
      existing.disconnect();
      late.disconnect();
      return {existingCount, lateCount};
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.deepEqual(res.shared.value, {existingCount: 3, lateCount: 1});
  });

  await t.test('takeRecords returns queued records, clears queue, and does not steal records from other observers', async () => {
    const res = await runPair(browser, `
      const a = add();
      let o1Cb = 0, o2Cb = 0;
      const o1 = mk(() => { o1Cb += 1; });
      const o2 = mk((recs) => { o2Cb += recs.length; });
      o1.observe(a, {childList: true});
      o2.observe(a, {childList: true});
      a.append('x');
      a.append('y');
      const firstTake = o1.takeRecords();
      const secondTake = o1.takeRecords();
      await wait(40);
      o1.disconnect();
      o2.disconnect();
      return {
        firstTakeLen: firstTake.length,
        secondTakeLen: secondTake.length,
        isMutationRecord: firstTake.every((r) => r instanceof MutationRecord),
        o1Cb,
        o2Cb,
      };
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.deepEqual(res.shared.value, {
      firstTakeLen: 2,
      secondTakeLen: 0,
      isMutationRecord: true,
      o1Cb: 0,
      o2Cb: 2,
    });
  });

  await t.test('all options including oldValue, empty attributeFilter, characterData, and invalid option TypeErrors match native', async () => {
    const res = await runPair(browser, `
      const a = add();
      const txt = document.createTextNode('init');
      a.append(txt);

      const withOld = [];
      const oOld = mk((recs) => {
        for (const r of recs) withOld.push({type: r.type, attr: r.attributeName, oldValue: r.oldValue});
      });
      oOld.observe(a, {attributeOldValue: true, characterDataOldValue: true, subtree: true});

      const withoutOld = [];
      const oPlain = mk((recs) => {
        for (const r of recs) withoutOld.push({type: r.type, attr: r.attributeName, oldValue: r.oldValue});
      });
      oPlain.observe(a, {attributes: true, characterData: true, subtree: true});

      let emptyFilterCount = 0;
      const oEmpty = mk(() => { emptyFilterCount += 1; });
      oEmpty.observe(a, {attributeFilter: []});

      a.setAttribute('data-v', '1');
      a.setAttribute('data-v', '2');
      txt.data = 'next';
      await wait(40);
      oOld.disconnect();
      oPlain.disconnect();
      oEmpty.disconnect();

      const invalidThrows = [];
      const oErr = mk(() => {});
      for (const bad of [
        {},
        {attributes: false, attributeFilter: ['id']},
        {attributes: false, attributeOldValue: true},
        {characterData: false, characterDataOldValue: true},
      ]) {
        try {
          oErr.observe(a, bad);
          invalidThrows.push('no-throw');
        } catch (err) {
          invalidThrows.push(err.name);
        }
      }

      return {withOld, withoutOld, emptyFilterCount, invalidThrows};
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.deepEqual(res.shared.value.withOld, [
      {type: 'attributes', attr: 'data-v', oldValue: null},
      {type: 'attributes', attr: 'data-v', oldValue: '1'},
      {type: 'characterData', attr: null, oldValue: 'init'},
    ]);
    assert.deepEqual(res.shared.value.withoutOld, [
      {type: 'attributes', attr: 'data-v', oldValue: null},
      {type: 'attributes', attr: 'data-v', oldValue: null},
      {type: 'characterData', attr: null, oldValue: null},
    ]);
    assert.equal(res.shared.value.emptyFilterCount, 0);
    assert.deepEqual(res.shared.value.invalidThrows, ['TypeError', 'TypeError', 'TypeError', 'TypeError']);
  });

  await t.test('detached targets, detached-after-observe targets, shadowRoot, document, and documentElement without subtree match native', async () => {
    const res = await runPair(browser, `
      const detached = document.createElement('div');
      let detachedCalls = 0;
      const oDetached = mk(() => { detachedCalls += 1; });
      oDetached.observe(detached, {childList: true});
      detached.append('x');

      const host = add();
      const shadow = host.attachShadow({mode: 'open'});
      const shadowInner = shadow.appendChild(document.createElement('span'));
      let shadowCalls = 0, shadowInnerCalls = 0;
      const oShadow = mk(() => { shadowCalls += 1; });
      oShadow.observe(shadow, {childList: true});
      const oShadowInner = mk(() => { shadowInnerCalls += 1; });
      oShadowInner.observe(shadowInner, {attributes: true});
      shadow.append(document.createElement('b'));
      shadowInner.setAttribute('data-s', '1');

      const docElDesc = add();
      let htmlNoSubtreeChild = 0, htmlNoSubtreeAttr = 0, docNoSubtree = 0;
      const oHtmlChild = mk(() => { htmlNoSubtreeChild += 1; });
      oHtmlChild.observe(document.documentElement, {childList: true});
      const oHtmlAttr = mk(() => { htmlNoSubtreeAttr += 1; });
      oHtmlAttr.observe(document.documentElement, {attributes: true});
      const oDoc = mk(() => { docNoSubtree += 1; });
      oDoc.observe(document, {childList: true});

      const willDetach = add();
      let afterDetachCalls = 0;
      const oAfterDetach = mk(() => { afterDetachCalls += 1; });
      oAfterDetach.observe(willDetach, {childList: true});

      await wait(30);
      docElDesc.append('descendant');
      document.documentElement.setAttribute('data-html-direct', '1');
      willDetach.remove();
      await wait(40);
      willDetach.append('mutated-while-detached');
      await wait(40);

      oDetached.disconnect();
      oShadow.disconnect();
      oShadowInner.disconnect();
      oHtmlChild.disconnect();
      oHtmlAttr.disconnect();
      oDoc.disconnect();
      oAfterDetach.disconnect();

      return {
        detachedCalls,
        shadowCalls,
        shadowInnerCalls,
        htmlNoSubtreeChild,
        htmlNoSubtreeAttr,
        docNoSubtree,
        afterDetachCalls,
      };
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.deepEqual(res.shared.value, {
      detachedCalls: 1,
      shadowCalls: 1,
      shadowInnerCalls: 1,
      htmlNoSubtreeChild: 0,
      htmlNoSubtreeAttr: 1,
      docNoSubtree: 0,
      afterDetachCalls: 1,
    });
  });

  await t.test('removed-before-delivery, moved-between-subtrees, and transient observers match native', async () => {
    const res = await runPair(browser, `
      const a = add(), c = add();
      const b1 = document.createElement('i');
      const b2 = document.createElement('i');
      const b3 = document.createElement('i');
      a.append(b1, b2, b3);
      await wait(20);

      let aAttrRecords = 0, cAttrRecords = 0;
      const oA = mk((recs) => { aAttrRecords += recs.length; });
      const oC = mk((recs) => { cAttrRecords += recs.length; });
      oA.observe(a, {attributes: true, subtree: true});
      oC.observe(c, {attributes: true, subtree: true});

      // 1. Mutate b1 then remove b1 before delivery
      b1.setAttribute('data-step', '1');
      b1.remove();

      // 2. Mutate b2 while in a, then move b2 to c before delivery
      b2.setAttribute('data-step', '2');
      c.append(b2);

      // 3. Remove b3 from a, then mutate b3 in the same microtask (transient observer)
      b3.remove();
      b3.setAttribute('data-step', '3');

      await wait(40);
      oA.disconnect();
      oC.disconnect();
      return {aAttrRecords, cAttrRecords};
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.deepEqual(res.shared.value, {aAttrRecords: 3, cAttrRecords: 0});
  });

  await t.test('observer callback exceptions are reported to console/pageerror and do not block other observers', async () => {
    const res = await runPair(browser, `
      const a = add();
      let secondCalls = 0;
      const o1 = mk(() => { throw new Error('m3-observer-boom'); });
      const o2 = mk(() => { secondCalls += 1; });
      o1.observe(a, {childList: true});
      o2.observe(a, {childList: true});
      a.append('boom');
      await wait(40);
      o1.disconnect();
      o2.disconnect();
      return {secondCalls};
    `);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.equal(res.shared.value.secondCalls, 1);
    assert.ok(res.native.pageErrors.some((e) => e.includes('m3-observer-boom')), `native pageErrors: ${JSON.stringify(res.native.pageErrors)}`);
    assert.ok(res.shared.pageErrors.some((e) => e.includes('m3-observer-boom')), `shared pageErrors: ${JSON.stringify(res.shared.pageErrors)}`);
  });

  await t.test('polling runs normally while document.hidden is true (both poll and every)', async () => {
    const hidden = await runPair(browser, `
      Object.defineProperty(document, 'hidden', {get: () => true, configurable: true});
      let ticks = 0;
      const stop = startPoll(() => { ticks += 1; }, 100);
      let everyTicks = 0;
      const stopEvery = mode === 'shared'
        ? (() => { const h = window.Pinkie.domWatch.every(100, () => { everyTicks += 1; }); return () => h.stop(); })()
        : (() => { const id = window.setInterval(() => { everyTicks += 1; }, 100); return () => window.clearInterval(id); })();
      await wait(1100);
      stop();
      stopEvery();
      return {ticks, everyTicks};
    `);
    assert.ok(hidden.native.value.ticks >= 8, `native hidden ticks=${hidden.native.value.ticks}`);
    assert.ok(hidden.shared.value.ticks >= 8, `shared hidden ticks=${hidden.shared.value.ticks}`);
    assert.ok(hidden.native.value.everyTicks >= 8, `native everyTicks=${hidden.native.value.everyTicks}`);
    assert.ok(hidden.shared.value.everyTicks >= 8, `shared everyTicks=${hidden.shared.value.everyTicks}`);
  });

  await t.test('late short interval registered after long interval wakes up on its own cadence', async () => {
    const lateShort = await runPair(browser, `
      const stopLong = startPoll(() => {}, 5000);
      await wait(20);
      let ticks = 0;
      const stopShort = startPoll(() => { ticks += 1; }, 100);
      await wait(1500);
      stopLong();
      stopShort();
      return {ticks};
    `);
    assert.ok(lateShort.native.value.ticks >= 10, `native lateShort ticks=${lateShort.native.value.ticks}`);
    assert.ok(lateShort.shared.value.ticks >= 10, `shared lateShort ticks=${lateShort.shared.value.ticks}`);
  });

  await t.test('registering a new interval inside a timer callback does not spawn parallel timeout chains', async () => {
    const insideHandler = await runPair(browser, `
      let once = 0;
      let stopChild = null;
      const stopParent = startPoll(() => {
        if (!once) {
          once = 1;
          stopChild = startPoll(() => {}, 100);
        }
      }, 100);
      await wait(400);
      const before = window.__timeoutCalls;
      await wait(1000);
      const timeoutsPerSecond = window.__timeoutCalls - before;
      stopParent();
      stopChild?.();
      return {timeoutsPerSecond};
    `);
    assert.equal(insideHandler.native.value.timeoutsPerSecond, 0);
    assert.equal(insideHandler.shared.value.timeoutsPerSecond, 0);
  });

  await t.test('polling callback exceptions are reported to console/pageerror like native setInterval', async () => {
    const pollErr = await runPair(browser, `
      let stop;
      stop = startPoll(() => {
        stop();
        throw new Error('m3-poll-boom');
      }, 40);
      await wait(160);
      return {done: true};
    `);
    assert.ok(pollErr.native.pageErrors.some((e) => e.includes('m3-poll-boom')), `native poll errors: ${JSON.stringify(pollErr.native.pageErrors)}`);
    assert.ok(pollErr.shared.pageErrors.some((e) => e.includes('m3-poll-boom')), `shared poll errors: ${JSON.stringify(pollErr.shared.pageErrors)}`);
  });

  await t.test('mixed connected + shadowRoot targets on the same observer deliver interleaved records and stop cleanly on disconnect', async () => {
    const res = await runPair(browser, `
      const connected = add();
      const host = add();
      const shadow = host.attachShadow({mode: 'open'});
      const order = [];
      const o = mk((recs) => {
        for (const r of recs) order.push(r.target === connected ? 'connected' : r.target === shadow ? 'shadow' : 'other');
      });
      o.observe(connected, {childList: true});
      o.observe(shadow, {childList: true});
      connected.append('1');
      shadow.append(document.createElement('i'));
      connected.append('2');
      await wait(40);
      o.disconnect();
      connected.append('after-disconnect');
      shadow.append(document.createElement('b'));
      await wait(40);
      return order;
    `);
    assert.deepEqual(res.shared.pageErrors, res.native.pageErrors);
    assert.deepEqual(res.shared.value, res.native.value);
    assert.deepEqual(res.shared.value, ['connected', 'shadow', 'connected']);
  });
});

// B72: on GitHub runners the whole fuzz takes ~42 s (25 blocks x ~1.7 s). A stalled page used to
// leave page.evaluate waiting forever, so the step printed nothing until the 30-min job cancel.
// Each block now gets 60 s and the whole test 5 min; a normal run is not slowed and the count is unchanged.
const FUZZ_BLOCK_LIMIT_MS = 60_000;
const FUZZ_TOTAL_LIMIT_MS = 300_000;

function withinLimit(promise, ms, what) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms} ms`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

test('M3 differential fuzz: fixed-seed randomized differential (2500 sequences, 0 mismatches vs native MutationObserver)', {timeout: FUZZ_TOTAL_LIMIT_MS}, async () => {
  const browser = await sharedBrowser();
  const TOTAL_BLOCKS = 25;
  const PER_BLOCK = 100;
  let total = 0;
  let nonEmpty = 0;
  const mismatches = [];

  for (let block = 0; block < TOTAL_BLOCKS; block += 1) {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.setContent('<!doctype html><html><head></head><body></body></html>');
      await page.addScriptTag({content: DOM_WATCH_SRC});
      const res = await withinLimit(page.evaluate(async ({blockIndex, count}) => {
        const bad = [];
        let nonEmptyLocal = 0;
        for (let t = 0; t < count; t += 1) {
          let seed = blockIndex * 1000 + t + 1;
          const nextRand = () => {
            seed = (seed * 1664525 + 1013904223) % 4294967296;
            return seed / 4294967296;
          };
          const pick = (arr) => arr[Math.floor(nextRand() * arr.length)];
          const root = document.body.appendChild(document.createElement('div'));
          const ns = [root];
          let k = 0;
          const names = new Map([
            [root, 'root'],
            [document.documentElement, 'html'],
            [document.body, 'body'],
            [document, 'doc'],
          ]);
          const mkNode = () => {
            const n = nextRand() < 0.8 ? document.createElement('i') : document.createTextNode('t');
            names.set(n, 'n' + (++k));
            return n;
          };
          for (let i = 0; i < 7; i += 1) {
            const n = mkNode();
            pick(ns.filter((x) => x.nodeType === 1)).appendChild(n);
            ns.push(n);
          }
          await new Promise((r) => setTimeout(r, 0));

          const log = {native: [], shared: []};
          const ser = (recs) => recs.map((r) => [
            r.type,
            names.get(r.target) || '?',
            r.attributeName,
            r.oldValue,
            [...r.addedNodes].map((n) => names.get(n) || '?'),
            [...r.removedNodes].map((n) => names.get(n) || '?'),
          ]);
          const pairs = [0, 1, 2].map((id) => ({
            n: new MutationObserver((r) => log.native.push([id, ...ser(r)])),
            s: window.Pinkie.domWatch.createObserver((r) => log.shared.push([id, ...ser(r)])),
          }));
          const obs = (id) => {
            const o = {};
            if (nextRand() < 0.7) o.childList = true;
            if (nextRand() < 0.4) {
              o.attributes = true;
              if (nextRand() < 0.4) o.attributeFilter = ['a'];
              if (nextRand() < 0.15) o.attributeOldValue = true;
            }
            if (nextRand() < 0.3) {
              o.characterData = true;
              if (nextRand() < 0.15) o.characterDataOldValue = true;
            }
            if (!o.childList && !o.attributes && !o.characterData) o.childList = true;
            const useSubtree = nextRand() < 0.6;
            if (useSubtree) o.subtree = true;
            const tg = nextRand() < 0.12
              ? pick([document.documentElement, document.body, document])
              : pick(ns);
            pairs[id].n.observe(tg, o);
            if (useSubtree && nextRand() < 0.5) {
              const withoutSubtree = {...o};
              delete withoutSubtree.subtree;
              pairs[id].s.watch(tg, withoutSubtree);
            } else {
              pairs[id].s.observe(tg, o);
            }
          };
          obs(0);
          if (nextRand() < 0.8) obs(1);
          if (nextRand() < 0.5) obs(2);

          for (let i = 0; i < 22; i += 1) {
            const x = nextRand();
            const els = ns.filter((n) => n.nodeType === 1);
            try {
              if (x < 0.22) pick(els).appendChild(pick(ns.slice(1)));
              else if (x < 0.34) {
                const n = mkNode();
                pick(els).appendChild(n);
                ns.push(n);
              } else if (x < 0.46) pick(ns.slice(1)).remove();
              else if (x < 0.58) pick(els).setAttribute(pick(['a', 'b']), String(i));
              else if (x < 0.66) {
                const ts = ns.filter((n) => n.nodeType === 3);
                if (ts.length) pick(ts).data = String(i);
              } else if (x < 0.74) obs(Math.floor(nextRand() * 3));
              else if (x < 0.80) {
                const j = Math.floor(nextRand() * 3);
                pairs[j].n.disconnect();
                pairs[j].s.disconnect();
              } else if (x < 0.85) {
                const j = Math.floor(nextRand() * 3);
                log.native.push(['take', j, ...ser(pairs[j].n.takeRecords())]);
                log.shared.push(['take', j, ...ser(pairs[j].s.takeRecords())]);
              } else if (x < 0.93) await new Promise((r) => setTimeout(r, 0));
            } catch (e) {
              if (e.name !== 'HierarchyRequestError') bad.push({blockIndex, t, err: e.message});
            }
          }
          await new Promise((r) => setTimeout(r, 0));
          const canon = (entries) => {
            const byId = {};
            for (const e of entries) {
              const take = e[0] === 'take';
              const id = take ? e[1] : e[0];
              (byId[id] = byId[id] || []).push([take, e.slice(take ? 2 : 1)]);
            }
            return JSON.stringify([byId[0] || [], byId[1] || [], byId[2] || []]);
          };
          const a = canon(log.native);
          const c = canon(log.shared);
          if (a.length > 15) nonEmptyLocal += 1;
          if (a !== c && bad.length < 20) {
            bad.push({blockIndex, t, native: a.slice(0, 400), shared: c.slice(0, 400)});
          }
          pairs.forEach((q) => { q.n.disconnect(); q.s.disconnect(); });
          root.remove();
        }
        return {bad, nonEmptyLocal};
      }, {blockIndex: block, count: PER_BLOCK}), FUZZ_BLOCK_LIMIT_MS, `fuzz block ${block}`);
      total += PER_BLOCK;
      nonEmpty += res.nonEmptyLocal;
      if (res.bad.length > 0) mismatches.push(...res.bad);
    } finally {
      await context.close();
    }
  }

  assert.equal(total, TOTAL_BLOCKS * PER_BLOCK);
  assert.ok(nonEmpty >= 2000, `expected >= 2000 non-empty fuzz sequences, got ${nonEmpty}`);
  assert.equal(
    mismatches.length,
    0,
    `random differential fuzz found ${mismatches.length} mismatch(es) across ${total} sequences; first: ${JSON.stringify(mismatches[0])}`,
  );
});

test('M3 product regression: native reminder reacts to both html attributes and body subtree mutations', async () => {
  const browser = await sharedBrowser();

  // 1. Direct reproduction of the coordinator's product.cjs check
  for (const attr of ['data-pinkie-study-desk', 'data-laolao-mode']) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message || String(e)));
    try {
      await reminderPage(page);
      // 脚本初始化会同步调用 queue()，把首次 reconcile() 排到下一帧；等两帧 rAF
      // 跑完再换计数包装，避免和这次初始调度抢同一帧。
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const scheduled = await page.evaluate(async (attrName) => {
        let count = 0;
        const realRaf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (fn) => {
          count += 1;
          return realRaf(fn);
        };
        document.documentElement.setAttribute(attrName, 'changed');
        await new Promise((r) => setTimeout(r, 200));
        return count;
      }, attr);
      assert.deepEqual(errs, []);
      assert.ok(
        scheduled >= 1,
        `expected native reminder to schedule reconcile when html[${attr}] changes, got ${scheduled}`,
      );
    } finally {
      await context.close();
    }
  }

  // 2. End-to-end mount/unmount behavior on real header DOM with the native reminder
  const context = await browser.newContext();
  const page = await context.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message || String(e)));
  try {
    await reminderPage(page);
    // 脚本初始化同步调用 queue()，把首次 reconcile() 排到下一帧；等两帧 rAF
    // 跑完，再断言这次 reconcile() 的结果（chat 模式下不挂载）。
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    // Initially in chat mode: reminder should not be mounted
    assert.equal(await page.evaluate(() => Boolean(document.getElementById('pinkie-learning-reminder'))), false);

    // Switch html[data-laolao-mode] -> learning: reminder must mount and render exam countdown
    await page.evaluate(() => {
      history.replaceState(null, '', '/?session=agent:learning:main');
      // Production leaves the countdown disabled; exercise the explicitly opted-in
      // native preview, as the original active reminder fixture did.
      document.documentElement.setAttribute('data-pinkie-desk-preview', '');
      document.documentElement.dataset.laolaoMode = 'learning';
      window.dispatchEvent(new CustomEvent('laolao:modechange'));
    });
    await page.waitForSelector('#pinkie-study-desk', {state: 'attached'});
    await page.evaluate(() => window.Pinkie.learning.desk.go('chat'));
    await page.waitForFunction(() => document.getElementById('pinkie-learning-reminder')?.textContent?.includes('高等数学'), null, {timeout: 2000});

    // Switch html[data-pinkie-study-desk] -> desk: reminder must unmount
    await page.evaluate(() => window.Pinkie.learning.desk.go('today'));
    await page.waitForFunction(() => !document.getElementById('pinkie-learning-reminder'), null, {timeout: 2000});

    // Switch html[data-pinkie-study-desk] -> chat: reminder must remount
    await page.evaluate(() => window.Pinkie.learning.desk.go('chat'));
    await page.waitForFunction(() => Boolean(document.getElementById('pinkie-learning-reminder')), null, {timeout: 2000});

    // Body subtree mutation (replacing header): reminder must remount into the new header
    await page.evaluate(() => {
      document.querySelector('.dashboard-header')?.remove();
      const nextHeader = document.createElement('div');
      nextHeader.className = 'dashboard-header';
      nextHeader.innerHTML = '<div class="dashboard-header__actions"></div>';
      document.body.append(nextHeader);
    });
    await page.waitForFunction(
      () => Boolean(document.querySelector('.dashboard-header #pinkie-learning-reminder')),
      null,
      {timeout: 2000},
    );

    assert.deepEqual(errs, []);
  } finally {
    await context.close();
  }
});
