// 11-24 T3 第一批 #2：Metre 草稿暂存（内核 metreStash），真浏览器里跑。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

const inj = (f) => fileURLToPath(new URL('../ui/injections/' + f, import.meta.url));
const read = (f) => fs.readFileSync(inj(f), 'utf8');
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const launch = () => playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: 'chrome'} : {})});

const page = (mode) => `<!doctype html><html data-laolao-mode="${mode}"><head><style>
  body{margin:0;font:14px sans-serif} .chat-main{width:900px;margin:300px auto 0}
  .agent-chat__composer-combobox{width:780px;padding:12px;border:1px solid #ccc} textarea{width:100%}
  .agent-chat__composer-controls{display:flex;align-items:center;gap:4px} .pk-eng-chip{height:28px}
</style></head><body><openclaw-chat-pane><div class="chat-main"><div class="agent-chat__input">
  <div class="agent-chat__composer-combobox"><textarea></textarea></div>
  <div class="agent-chat__composer-controls"><button class="pk-eng-chip">Metre</button></div>
</div></div></openclaw-chat-pane></body></html>`;

async function setup(browser, mode, {origin = 'http://stash.test/'} = {}) {
  const p = await browser.newPage({viewport: {width: 1200, height: 700}});
  const url = origin || 'http://no-storage.test/';
  await p.route(url, r => r.fulfill({contentType: 'text/html; charset=utf-8', body: page(mode)}));
  await p.goto(url);
  await p.evaluate(() => {
    const pane = document.querySelector('openclaw-chat-pane'), ta = pane.querySelector('textarea');
    window.drafts = [];
    pane.state = {sessionKey: 'agent:metre:s1', chatMessage: '', handleChatDraftChange(text) { this.chatMessage = text; ta.value = text; window.drafts.push(text); }};
    localStorage.clear(); localStorage.setItem('laolao:active-mode', document.documentElement.dataset.laolaoMode);
  });
  await p.addStyleTag({path: inj('laolao-metre-stash.css')});
  await bootControlUi(p, () => !!window.Pinkie?.metreStash);
  if (!origin) await p.evaluate(() => {
    Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('Storage denied', 'SecurityError'); }});
    window.Pinkie.metreStash.paint();
  });
  return p;
}
const type = (p, text) => p.evaluate((t) => { const ta = document.querySelector('textarea'); ta.value = t; ta.dispatchEvent(new Event('input', {bubbles: true})); }, text);
const state = (p) => p.evaluate(() => {
  const btn = document.querySelector('.pk-stash__btn'), count = document.querySelector('.pk-stash__count'), box = document.querySelector('.pk-stash');
  const menu = document.querySelector('.pk-stash-menu');
  let stored = []; try { stored = JSON.parse(localStorage.getItem('pinkie.metreStash.v1:agent:metre:s1') || '[]').map((x) => x.text); } catch {}
  return {
    box: !!box, inComposer: box?.parentElement?.classList.contains('agent-chat__composer-combobox') && box === box.parentElement.firstElementChild,
    disabled: btn ? btn.parentElement.getAttribute('aria-disabled') === 'true' : null, count: count && !count.hidden ? count.textContent : null,
    ta: document.querySelector('textarea').value, menu: !!menu, rows: menu ? [...menu.querySelectorAll('.pk-stash-menu__text')].map((n) => n.textContent) : [],
    stored, focus: String(document.activeElement?.className || ''), drafts: window.drafts.slice(),
  };
});

test(`Metre stash: Rest stashes and clears the composer, the count menu restores without losing text, per session, other modes untouched (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const p = await setup(browser, 'metre');
    let s = await state(p);
    assert.deepEqual([s.box, s.inComposer, s.disabled, s.count], [true, true, true, null], `empty composer: Rest at the fixed composer insertion point, disabled, no count: ${JSON.stringify(s)}`);

    for (let i = 0; i < 3; i++) {
      await p.evaluate(() => { const row = document.querySelector('.agent-chat__composer-controls'); row.prepend(row.lastElementChild); window.dispatchEvent(new Event('pinkie:composer-chips')); });
      assert.equal((await state(p)).inComposer, true);
      assert.equal(await p.locator('.agent-chat__composer-controls .pk-stash').count(), 0);
    }

    await type(p, '第一段写到一半');
    assert.equal((await state(p)).disabled, false, 'typing enables Rest');
    await p.click('.pk-stash__btn');
    s = await state(p);
    assert.deepEqual([s.ta, s.count, s.stored, s.drafts.at(-1)], ['', '1', ['第一段写到一半'], ''], `stash clears via handleChatDraftChange and counts 1: ${JSON.stringify(s)}`);
    assert.equal(s.disabled, true, 'Rest is disabled again once the composer is empty');

    await type(p, '另一句');
    await p.click('.pk-stash__count');
    s = await state(p);
    assert.deepEqual([s.menu, s.rows], [true, ['第一段写到一半']], `count opens the menu: ${JSON.stringify(s)}`);
    assert.equal(await p.locator('.pk-stash-menu__btn--take').isDisabled(), true);
    assert.equal(await p.evaluate(() => window.Pinkie.metreStash.restore(JSON.parse(localStorage.getItem('pinkie.metreStash.v1:agent:metre:s1'))[0].id)), false);
    assert.deepEqual([(await state(p)).ta, (await state(p)).stored], ['另一句', ['第一段写到一半']]);
    await type(p, '');
    assert.equal(await p.locator('.pk-stash-menu__btn--take').isDisabled(), false);
    await p.click('.pk-stash-menu__btn--take');
    s = await state(p);
    assert.deepEqual([s.ta, s.menu, s.count, s.stored, s.drafts.at(-1)], ['第一段写到一半', false, null, [], '第一段写到一半']);

    await type(p, '另一句'); await p.click('.pk-stash__btn');
    await p.click('.pk-stash__count');
    await p.keyboard.press('Escape');
    s = await state(p);
    assert.deepEqual([s.menu, /pk-stash__count/.test(s.focus)], [false, true], `Escape closes and returns focus to the count: ${JSON.stringify(s)}`);

    await p.click('.pk-stash__count');
    await p.click('.pk-stash-menu__btn--drop');
    s = await state(p);
    assert.deepEqual([s.menu, s.count, s.stored], [false, null, []], `deleting the last entry closes the menu and hides the count: ${JSON.stringify(s)}`);

    await type(p, '会话一的草稿'); await p.click('.pk-stash__btn');
    await p.evaluate(() => { document.querySelector('openclaw-chat-pane').state.sessionKey = 'agent:metre:s2'; window.dispatchEvent(new Event('pinkie:session-selected')); });
    await p.waitForTimeout(300);
    assert.equal((await state(p)).count, null, 'another session has its own (empty) stash');
    await p.evaluate(() => { document.querySelector('openclaw-chat-pane').state.sessionKey = 'agent:metre:s1'; window.dispatchEvent(new Event('pinkie:session-selected')); });
    // K5-5: apply-composer-drafts.mjs migrated into cle-core; inline the same durable input capture contract here.
    const capture = `function pinkieCaptureComposerInput(gatewayKey, sessionKey) {
      if (globalThis.__pinkieDurableComposerInput || !globalThis.document?.querySelectorAll) return;
      globalThis.__pinkieDurableComposerInput = true;
      document.addEventListener('input', event => {
        const textarea = event.target?.closest?.('.agent-chat__composer-combobox textarea');
        const owner = textarea?.closest?.('openclaw-chat-pane');
        const state = owner?.state || (document.documentElement?.hasAttribute?.('data-laolao-startup-home') ? document.querySelector('openclaw-chat-pane')?.state : null);
        if (!textarea || !state?.sessionKey || typeof textarea.value !== 'string' || pinkieComposerReadOnly(state)) return;
        try {
          const key = 'pinkie.composerDraft.v2:' + gatewayKey(state.settings?.gatewayUrl) + ':' + encodeURIComponent(sessionKey(state, state.sessionKey));
          if (textarea.value) localStorage.setItem(key, JSON.stringify({draft: textarea.value, updatedAt: Date.now()}));
          else localStorage.removeItem(key);
        } catch {}
      }, true);
    }`;
    await p.addScriptTag({content: `function pinkieComposerReadOnly() { return false; }\n${capture}\npinkieCaptureComposerInput(() => 'gateway', (state, session) => session);`});
    await p.waitForTimeout(250);
    const nativeKey = 'pinkie.composerDraft.v2:gateway:' + encodeURIComponent('agent:metre:s1');
    await type(p, '同步给原生草稿'); await p.click('.pk-stash__btn');
    assert.equal(await p.evaluate(key => localStorage.getItem(key), nativeKey), null);
    await p.click('.pk-stash__count'); await p.locator('.pk-stash-menu__btn--take').first().click();
    assert.equal(JSON.parse(await p.evaluate(key => localStorage.getItem(key), nativeKey)).draft, '同步给原生草稿');
    await p.evaluate(() => { localStorage.setItem('pinkie.metreStash.v1:agent:metre:s1', JSON.stringify(Array.from({length:20}, (_, i) => ({id:String(i),text:'旧草稿 '+i,at:1})))); window.Pinkie.metreStash.paint(); });
    await type(p, '第21条');
    assert.equal(await p.locator('.pk-stash__btn').isDisabled(), true);
    assert.equal(await p.locator('.pk-stash__notice').textContent(), '暂存已满，请先取回或删除');
    assert.equal(await p.evaluate(() => window.Pinkie.metreStash.stashNow()), false);
    assert.equal((await state(p)).ta, '第21条'); assert.equal((await state(p)).stored.length, 20);
    await p.evaluate(() => { localStorage.setItem('pinkie.metreStash.v1:agent:metre:s1', '{bad json'); window.Pinkie.metreStash.paint(); });
    assert.equal(await p.evaluate(() => window.Pinkie.metreStash.stashNow()), false);
    assert.equal(await p.evaluate(() => localStorage.getItem('pinkie.metreStash.v1:agent:metre:s1')), '{bad json');
    assert.equal(await p.locator('.pk-stash__notice').textContent(), '暂存不可用，原文保留在输入框');
    assert.equal((await state(p)).ta, '第21条');
    await p.close();

  } finally { await browser.close(); }
});

test(`Metre stash: unavailable storage and quota errors keep drafts (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const r = await setup(browser, 'metre', {origin: null});
    await type(r, '存不了也不能丢');
    assert.equal(await r.locator('.pk-stash__btn').isDisabled(), true);
    assert.equal(await r.evaluate(() => window.Pinkie.metreStash.stashNow()), false);
    const s = await state(r);
    assert.deepEqual([s.ta, s.count, s.drafts], ['存不了也不能丢', null, []], `no local storage: the composer keeps its text: ${JSON.stringify(s)}`);
    await r.close();

    const w = await setup(browser, 'metre');
    await type(w, '写入失败不能丢');
    await w.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('quota'); }; });
    await w.click('.pk-stash__btn');
    assert.equal(await w.locator('.pk-stash__notice').textContent(), '暂存不可用，原文保留在输入框');
    assert.equal((await state(w)).ta, '写入失败不能丢');
    await w.close();

  } finally { await browser.close(); }
});

for (const mode of ['chat', 'project', 'thinking', 'learning', 'unrestricted']) {
  test(`Metre stash: no button in ${mode} (${engine})`, {timeout: 60_000}, async t => {
    const browser = await launch();
    t.after(() => browser.close());
    const q = await setup(browser, mode);
    assert.equal((await state(q)).box, false, `${mode} gets no stash button`);
  });
}

test('wiring: laolao-metre-stash.css rules are in the head, owned by the Metre region, Metre-only, and add no forbidden patterns', () => {
  const head = read('laolao-head.fragment.html');
  assert.match(head, /<link rel="stylesheet" href="\/laolao-metre-stash\.css\?v=@hash">/);
  assert.doesNotMatch(head, /laolao-metre-stash\.js/);
  const regions = JSON.parse(read('regions.json'));
  for (const f of ['laolao-metre-stash.css']) {
    assert.equal((regions.regions || regions).find((g) => (g.files || []).includes(f))?.id, 'metre', f + ' is owned by the Metre region');
  }
  const css = read('laolao-metre-stash.css');
  for (const bad of [/MutationObserver/, /setInterval/, /window\.__\w+\s*=(?!=)/, /!important/]) { assert.doesNotMatch(css, bad); }
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]*\{[^{}]*\{[^}]*\}\s*\}/g, '').split('}')
    .map((s) => s.trim().replace(/^@media[^{]*\{\s*/, '')).filter(Boolean);
  for (const rule of rules) assert.match(rule, /^html\[data-laolao-mode="metre"\]/, `every rule is Metre-only: ${rule.slice(0, 80)}`);
});
