import test, {before,after} from 'node:test';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openNativePhrases,localizeSamples} from './helpers/native-phrases.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let phraseBrowser,phrasePage;
before(async()=>{phraseBrowser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');phrasePage=await openNativePhrases(phraseBrowser);});
after(async()=>{await phrasePage?.close();await phraseBrowser?.close();});

test('phrases chrome sanitizer replaces openclaw.json subtitle and openclaw-slack-router leak', async () => {
  const inputs=['编辑 openclaw.json','Edit openclaw.json','openclaw-slack-router'];
  const expected=['编辑本地高级配置文件。','编辑本地高级配置文件。','cle-slack-router'];
  assert.deepEqual(await localizeSamples(phrasePage,inputs.map(value=>({value,chain:[['div','cfg-field__help']]}))),expected);
  assert.deepEqual(await localizeSamples(phrasePage,inputs.map(value=>({value,chain:[['div','chat-bubble'],['div','chat-text'],['code','']]}))),inputs);
});

test('3-column markdown tables reserve 108px minimum cell width with break-word to avoid narrow word splitting', () => {
  const css = read('ui/injections/laolao-redesign.css');
  assert.match(css, /\.chat-group\.assistant \.chat-text :is\(th, td\) \{\s*overflow-wrap: break-word;/);
  assert.match(
    css,
    /table tr > :is\(th, td\):is\(:where\(:first-child\):nth-last-child\(n\+3\), :where\(:first-child:nth-last-child\(n\+3\)\) ~ :nth-child\(n\)\) \{ min-width: 108px; \}/,
  );
});

test('dark-mode stylesheets support html[data-pinkie-night]', async () => {
  const {controlStyles}=await import('../tools/study-desk/control-assets.mjs');
  const feedback=await controlStyles('.pinkie-feedback-modal');
  assert.match(feedback,/html\[data-pinkie-night\] \.pinkie-feedback-modal/,'native feedback dark selector');
  const toolStream = await controlStyles('.laolao-tool-live-badge', '.laolao-tool-stream-footer');
  const selectors = [...toolStream.matchAll(/([^{}]+)\{/g)].map(match => match[1]);
  for (const target of ['.chat-tool-msg-summary.laolao-tool-active', '.laolao-tool-stream-footer', '.laolao-tool-stream-footer--live']) {
    assert.ok(selectors.some(selector => selector.includes('[data-pinkie-night]') && selector.includes(target)), `native tool stream night ${target}`);
  }
  assert.doesNotMatch(read('ui/injections/laolao-head.fragment.html'), /laolao-tool-stream\.css/);
});

test('native command and model setup styles support data-pinkie-night', async () => {
  const css = await controlStyles('.laolao-composer-bang__command', '.pinkie-model-setup__danger');
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].map(match => match[1]);
  for (const target of ['.laolao-composer-bang__command', '.pinkie-model-setup__danger']) {
    assert.ok(selectors.some(selector => selector.includes('[data-pinkie-night]') && selector.includes(target)), target);
  }
});

// Exercise the packaged native tool-stream writer with the actual compiled CSS owner.
// The ordinary native chat timeline no longer emits the old activity-group
// layout for every turn; mount that compatible disclosure on the real page.
test('native tool-stream styles its independent activity writer in both themes without reopening a folded group', {timeout: 180_000}, async t => {
  const H = await import('./visual/lib/real-harness.mjs');
  let installed, server, browser;
  t.after(async () => { try { await browser?.close(); } finally { try { await server?.close(); } finally { installed?.cleanup(); } } });
  installed = H.installRealControlUi({repoRoot: ROOT});
  server = await H.startRealUiServer({...installed, repoRoot: ROOT, ports: [0]});
  browser = await H.launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  for (const theme of H.THEMES) {
    const scene = await H.openRealScenePage(browser, server.origin, 'long-conversation', theme, {lockPerfClock: true, timezoneId: 'UTC'});
    const {page} = scene;
    try {
      await H.assertRealPageLoaded(page);
      assert.equal(await page.locator('link[href*="laolao-tool-stream.css"]').count(), 0);
      assert.equal(await page.locator('script[src*="laolao-tool-stream.js"]').count(), 0);
      await page.evaluate(async () => {
        window.__fakeRunStatus = {active: true, phase: 'working', review: {phase: 'idle'}, continuations: {tier: 0, integrity: 0}, missing: []};
        await window.__fake.scenario('running-refresh', {tools: 6, gap: 10, userText: '检查持续工具流', uiRunId: 'tool-css-owner-run'});
        const host = document.createElement('div');
        host.id = 'tool-owner-fixture';
        host.className = 'chat-group tool chat-group--activity';
        host.style.cssText = 'position:fixed;top:80px;left:300px;width:640px;z-index:10000';
        host.innerHTML = '<div class="chat-group-messages"><div class="chat-activity-group"><button class="chat-activity-group__summary" aria-expanded="false">Activity: 2 tools</button><div class="chat-activity-group__body" hidden><div class="chat-bubble chat-bubble--tool-shell"><div class="chat-tools-inline"><button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">搜索网页</span><span class="chat-tool-msg-summary__names">fixture query</span></button></div></div><div class="chat-bubble chat-bubble--tool-shell"><div class="chat-tools-inline"><button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">读取文件</span><span class="chat-tool-msg-summary__names">fixture.txt</span></button></div></div></div></div></div>';
        const group = host.querySelector('.chat-activity-group');
        const summary = host.querySelector('.chat-activity-group__summary');
        const body = host.querySelector('.chat-activity-group__body');
        summary.addEventListener('click', () => {
          const open = group.classList.toggle('is-open');
          summary.setAttribute('aria-expanded', String(open));
          body.hidden = !open;
        });
        document.body.append(host);
        window.__laolaoToolStream.refresh();
      });
      const host = page.locator('#tool-owner-fixture');
      const summary = host.locator('.chat-activity-group__summary');
      await page.waitForTimeout(180); // the native compatibility refresh debounce is 80ms
      assert.equal(await summary.getAttribute('aria-expanded'), 'false');
      assert.equal(await host.locator('.laolao-tool-stream-footer').count(), 0);
      await summary.click();
      await page.evaluate(() => window.__laolaoToolStream.refresh());
      await host.locator('.laolao-tool-stream-footer--live').waitFor({state: 'visible'});
      assert.deepEqual(await host.evaluate(n => {
        const footer = n.querySelector('.laolao-tool-stream-footer--live');
        const rows = [...n.querySelectorAll('.chat-tool-msg-summary')];
        const dots = rows.map(row => row.querySelector('.laolao-tool-dot'));
        const badge = rows.at(-1).querySelector('.laolao-tool-live-badge');
        const css = (element, property) => getComputedStyle(element).getPropertyValue(property);
        return {
          footer: footer.textContent,
          footerColor: css(footer, 'color'), footerRadius: css(footer, 'border-radius'),
          footerCount: n.querySelectorAll('.laolao-tool-stream-footer').length,
          dotKinds: dots.map(dot => dot.dataset.kind), dotWidths: dots.map(dot => css(dot, 'width')),
          dotMargin: dots.map(dot => css(dot, 'margin-right')),
          badge: badge.textContent, badges: n.querySelectorAll('.laolao-tool-live-badge').length,
          activeBackground: css(rows.at(-1), 'background-color'),
          animation: css(badge, 'animation-name'),
        };
      }), {
        footer: '工具实时输出 · 已完成 2 项 · 搜索 1 · 读取 1',
        footerColor: theme === 'night' ? 'rgb(235, 158, 194)' : 'rgb(193, 70, 127)', footerRadius: '999px',
        footerCount: 1, dotKinds: ['search', 'read'], dotWidths: ['7px', '7px'], dotMargin: ['2px', '2px'],
        badge: '进行中', badges: 1,
        activeBackground: theme === 'night' ? 'rgba(230, 120, 170, 0.16)' : 'rgba(217, 80, 141, 0.1)',
        animation: 'none',
      });
      await summary.click();
      await page.evaluate(() => window.__laolaoToolStream.refresh());
      await page.waitForTimeout(180);
      assert.equal(await summary.getAttribute('aria-expanded'), 'false');
      assert.equal(await host.locator('.laolao-tool-stream-footer').count(), 0);
      assert.equal(await host.locator('.laolao-tool-dot').count(), 0);
      assert.deepEqual(scene.pageErrors, []);
      assert.deepEqual(scene.failedRequests, []);
    } finally { await scene.context.close(); }
  }
});
