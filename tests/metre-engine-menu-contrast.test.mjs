// Engine menu, night (assist pre-review of #120, 11-25 04:36): the line under the "Engine" title was #272725 on the
// #232321 panel (1.05:1) and the hovered row was --mk-hover, mixed over --metre-bg (darker than the panel at night),
// so it came out 1.01:1 — you could not tell which row the pointer was on. Now the separator and the hovered / pressed
// rows are mixed over the panel colour itself, so they show in day and night alike, and text on them stays readable.
// Measured on real computed styles (the Metre skin + keys + engine CSS), day and night, with a counter-example that puts
// main's colours back and checks the same measurement would have failed.
import {metreKeysCss} from './helpers/metre-native-style-subsets.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';

const read = name => fs.readFileSync(fileURLToPath(new URL('../ui/injections/' + name, import.meta.url)), 'utf8');
const css = [read('laolao-metre-skin.css'), read('laolao-metre-board.css'), await metreKeysCss()].join('\n');
// What main had: separator on --metre-line, hover on the keys file's own --mk-hover (6% text over --metre-bg).
const MAIN = `.pk-eng-menu { --pk-menu-rule: var(--metre-line); --mk-hover: color-mix(in srgb, var(--metre-text) 6%, var(--metre-bg)); }`;

const lum = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const x = lum(a), y = lum(b); return +((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2); };

test('in a browser: the engine menu separator and hovered row can be seen on the panel, day and night', {timeout: 90_000}, async t => {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await launchRealBrowser(engine, lib); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  try {
    for (const [night, old] of [[false, false], [true, false], [false, true], [true, true]]) {
      const tab = await browser.newPage({viewport: {width: 1024, height: 768}});
      const page = `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night="1"' : ''}><head><style>${css}</style></head><body style="margin:0">
        <div class="chat-main" style="position:relative;height:100vh"><div class="chat-thread">native</div>
        <div class="agent-chat__composer-controls"><div class="pinkie-chip pinkie-baton"></div></div></div></body></html>`;
      await tab.route('http://127.0.0.1:30118/**', route => route.fulfill({contentType: 'text/html', body: page}));
      await tab.goto('http://127.0.0.1:30118/chat?session=agent%3Ametre%3Ab');
      await tab.evaluate(() => {
        const row = (id, name) => ({id, name, state: 'ready', text: '', enabled: true, installed: true, signedIn: true, quota: {state: 'unknown'},
          setup: {canInstall: false, canAuthenticate: false}, guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
          models: [{slug: 'm1', name: 'Model One', isDefault: true}]});
        const levels = [{id: 'ask', name: '先问我', hint: ''}, {id: 'auto', name: '只改文件', hint: ''}];
        window.__laolaoToast = () => {};
        window.__laolaoSidebar = {gwRequest: async method => {
          if (method === 'pinkie.engines.session') return {sessionKey: 'agent:metre:b', pref: {engine: 'metre'}, summary: null, error: '', service: {running: true}};
          if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, source: 'live', levels, engines: [row('claudeAgent', 'Claude Code'), row('codex', 'Codex')]};
          return {};
        }};
      });
      await bootControlUi(tab, () => !!window.Pinkie?.metreEngine, {inlineStyles: true});
      // Keep the original negative control after the actual compiled native styles.
      if (old) await tab.addStyleTag({content: MAIN});
      const chip = tab.locator('.agent-chat__composer-controls > .pk-eng-chip');
      await chip.waitFor({timeout: 10_000});
      await chip.click();
      await tab.locator('.pk-eng-menu__levels').waitFor();
      const item = tab.locator('.pk-eng-menu__item:not([aria-checked="true"])').first();
      await item.hover();
      // The keys file fades the hover in from transparent; after a fixed wait a slow runner could still read oklab(0 0 0 / 0)
      // and measure it as black. Wait until the hovered row's fill paints opaque and holds for two frames.
      await tab.waitForFunction(() => {
        const el = [...document.querySelectorAll('.pk-eng-menu__item')].find(e => e.matches(':hover'));
        if (!el) return false;
        const ctx = (window.__qaHoverCtx ||= Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true}));
        ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = getComputedStyle(el).backgroundColor; ctx.fillRect(0, 0, 1, 1);
        const px = ctx.getImageData(0, 0, 1, 1).data.join(), same = px === window.__qaHoverPx;
        window.__qaHoverPx = px;
        window.__qaHoverHeld = same ? (window.__qaHoverHeld || 0) + 1 : 0;
        return px.endsWith(',255') && window.__qaHoverHeld >= 2;
      }, null, {polling: 'raf', timeout: 10_000});
      const got = await tab.evaluate(() => {
        // Paint each computed colour on a 1x1 canvas and read the pixel back, so whatever syntax the engine serialises
        // color-mix() to (rgb, color(srgb …), display-p3, oklab …) is converted to sRGB 0–255 by the browser itself.
        const ctx = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true});
        const raw = [];
        const rgb = text => { raw.push(text); ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = text; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
        const menu = document.querySelector('.pk-eng-menu'), s = e => getComputedStyle(e);
        const hovered = [...menu.querySelectorAll('.pk-eng-menu__item')].find(e => e.matches(':hover'));
        const probe = document.createElement('i'); probe.style.color = 'var(--mk-run)'; menu.append(probe);
        const out = {panel: rgb(s(menu).backgroundColor), head: rgb(s(menu.querySelector('.pk-eng-menu__head')).borderBottomColor),
          levels: rgb(s(menu.querySelector('.pk-eng-menu__levels')).borderTopColor), hover: rgb(s(hovered).backgroundColor),
          text: rgb(s(hovered.querySelector('.pk-eng-menu__name')).color), focus: rgb(s(probe).color)};
        probe.remove();
        const note = hovered.querySelector('.pk-eng-menu__note'); if (note) out.note = rgb(s(note).color);
        out.raw = raw.join(' | ');
        return out;
      });
      const at = `${night ? 'night' : 'day'}${old ? ' (main colours)' : ''}`;
      const head = ratio(got.head, got.panel), levels = ratio(got.levels, got.panel), hover = ratio(got.hover, got.panel);
      if (old) {
        assert.ok(Math.min(head, hover) < 1.3, `${at}: counter-example — with main's colours the same measurement is too faint (head ${head}, hover ${hover})`);
      } else {
        assert.ok(head >= 1.5, `${at}: the line under the title shows on the panel (${head}:1, got ${got.head} on ${got.panel})`);
        assert.ok(levels >= 1.5, `${at}: the line above the levels shows on the panel (${levels}:1)`);
        assert.ok(hover >= 1.3, `${at}: the hovered row shows on the panel (${hover}:1, got ${got.hover} on ${got.panel})`);
        assert.ok(ratio(got.text, got.hover) >= 4.5, `${at}: the row name stays readable on the hover (${ratio(got.text, got.hover)}:1, got ${got.text} on ${got.hover}; computed: ${got.raw})`);
        if (got.note) assert.ok(ratio(got.note, got.hover) >= 3, `${at}: the grey note stays readable on the hover (${ratio(got.note, got.hover)}:1)`);
        assert.ok(ratio(got.focus, got.panel) >= 3, `${at}: the keyboard focus ring shows on the panel (${ratio(got.focus, got.panel)}:1)`);
      }
      await tab.close();
    }
  } finally { await browser.close(); }
});
