import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {launchVisualBrowser} from './visual/lib/harness.mjs';

const source = fileURLToPath(new URL('../ui/injections/laolao-dom-watch.js', import.meta.url));

test('long chats: empty feature selectors stay cheap without missing new controls', async t => {
  const browser = await launchVisualBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<!doctype html><main></main><textarea></textarea><aside></aside>');
  await page.addScriptTag({path: source});
  const result = await page.evaluate(async () => {
    const {watch} = window.Pinkie.domWatch;
    const history = document.querySelector('main');
    history.innerHTML = '<article><p>复习计划</p></article>'.repeat(320);
    const input = document.querySelector('textarea');
    const sidebar = document.querySelector('aside');
    const selector = '.pk-eng-menu, [data-pinkie-picker-surface]';
    const calls = [], lengths = [], other = [], frames = [];
    const query = document.querySelectorAll.bind(document);
    document.querySelectorAll = s => {
      if (s === selector) calls.push(s);
      return query(s);
    };
    const tick = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const handles = [
      watch(selector, nodes => lengths.push(nodes.length), {always: true, immediate: true}),
      watch(selector, nodes => other.push(nodes.length), {immediate: true}),
      watch('.mode .item, #picker', nodes => frames.push(nodes.map(n => n.id)), {immediate: true}),
    ];
    await tick();
    for (let i = 0; i < 6; i++) {
      input.style.height = (30 + i) + 'px';
      history.firstChild.toggleAttribute('data-pinkie-offscreen');
      history.lastChild.append('新字');
      await tick();
    }
    const scans = calls.length;
    sidebar.innerHTML = '<div><button class="pk-eng-menu item" id="item"></button></div>';
    await tick();
    const item = sidebar.querySelector('button');
    item.classList.remove('pk-eng-menu');
    await tick();
    sidebar.className = 'mode';
    item.dataset.pinkiePickerSurface = '';
    await tick();
    sidebar.replaceChildren();
    await tick();
    sidebar.id = 'picker';
    await tick();
    handles.forEach(h => h.disconnect());
    return {scans, lengths, other, frames};
  });
  assert.deepEqual(errors, []);
  assert.equal(result.scans, 1, 'typing, scroll bookkeeping and text deltas must not rescan the document');
  assert.deepEqual(result.lengths, [0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0]);
  assert.deepEqual(result.other, [1, 1]);
  assert.deepEqual(result.frames, [['item'], ['picker']]);
});

test('DOM watch: synchronous mounts are visible in order; their records still arrive next frame', async t => {
  const browser = await launchVisualBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<!doctype html><main><span></span></main>');
  await page.addScriptTag({path: source});
  const result = await page.evaluate(async () => {
    const {watch} = window.Pinkie.domWatch;
    const menu = document.querySelector('span');
    const log = [], fallback = [], childOnly = [];
    const tick = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const handles = [
      watch(null, () => { if (!menu.className) menu.className = 'mounted'; }),
      watch('.mounted', (nodes, records) => log.push([nodes.length, records.map(r => r.attributeName)]), {immediate: true}),
      watch('main:has(.mounted)', nodes => fallback.push(nodes.length), {immediate: true}),
      watch('.mounted', nodes => childOnly.push(nodes.length), {attributes: false, immediate: true}),
    ];
    await tick();
    menu.title = '唤起菜单';
    await tick();
    await tick();
    menu.append('内容');
    await tick();
    handles.forEach(h => h.disconnect());
    return {log, fallback, childOnly};
  });
  assert.deepEqual(result.log, [[1, ['title']], [1, ['class']], [1, [null]]]);
  assert.deepEqual(result.fallback, [1, 1, 1]);
  assert.deepEqual(result.childOnly, [1]);
});

test('DOM watch: plain class, id, and tag selectors resolve via live index without querySelectorAll', async t => {
  const browser = await launchVisualBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<!doctype html><main><div id="solo" class="chip"></div><section></section></main>');
  await page.addScriptTag({path: source});
  const result = await page.evaluate(async () => {
    const {watch} = window.Pinkie.domWatch;
    const qsaCalls = [];
    const origQsa = document.querySelectorAll.bind(document);
    document.querySelectorAll = sel => {
      qsaCalls.push(sel);
      return origQsa(sel);
    };
    const seen = {cls: [], id: [], tag: []};
    const tick = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const handles = [
      watch('.chip', nodes => seen.cls.push(nodes.length), {immediate: true}),
      watch('#solo', nodes => seen.id.push(nodes.length), {immediate: true}),
      watch('section', nodes => seen.tag.push(nodes.length), {immediate: true}),
    ];
    await tick();
    const extra = document.createElement('div');
    extra.className = 'chip';
    document.querySelector('main').append(extra);
    await tick();
    handles.forEach(h => h.disconnect());
    return {qsaCalls, seen};
  });
  assert.deepEqual(result.qsaCalls, []);
  assert.deepEqual(result.seen.cls, [1, 2]);
  assert.equal(result.seen.id.at(-1), 1);
  assert.equal(result.seen.tag.at(-1), 1);
});
