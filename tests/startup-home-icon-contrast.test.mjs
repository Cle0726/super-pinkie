// B11·C1 (#375 chat walkthrough, docs/b11-walkthrough/chat.md C1): on the day chat start page the pink chat glyph left of
// each "继续之前的工作" row was the bare accent #e94f91 on a 14% accent square, under the 3:1 a UI icon needs. The page behind
// the rows is itself tinted (real page and real baselines read ~rgb(252,233..238,241)), so the bare accent is near 3:1 before
// any square is added and lightening the square cannot get there; on day pages the glyph is now the accent mixed with 15% black.
// Measured on real computed styles (theme + night + start page CSS) for all five modes, day over white and over the tinted
// backdrop, night over a dark backdrop, with a counter-example that puts main's glyph back and checks it would have failed.
// The DOM mirrors the real start page: the recent list is a sibling of .laolao-startup-home, not inside it.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';

const read = name => fs.readFileSync(fileURLToPath(new URL('../ui/injections/' + name, import.meta.url)), 'utf8');
const css = ['laolao-theme.css', 'laolao-night.css'].map(read).join('\n') + '\n' + await controlStyles('.laolao-startup-home__recent', '.laolao-startup-home__icon');
const MAIN = `html[data-laolao-startup-home="1"] .laolao-startup-home__recent .laolao-startup-home__icon { background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); }`;
const MODES = ['chat', 'project', 'thinking', 'learning', 'unrestricted'];
const BACKDROPS = {day: ['#ffffff', 'rgb(252, 233, 241)', 'rgb(252, 238, 241)'], night: ['#141017']};

const lum = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const x = lum(a), y = lum(b); return +((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2); };

test('in a browser: the start page chat glyph shows on its square at 3:1, every mode, day and night', {timeout: 120_000}, async t => {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' && process.env.PINKIE_UI_CHANNEL !== 'headless-shell' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  try {
    const failedOnMain = [];
    for (const old of [false, true]) {
      // One page per stylesheet set; mode and night are switched on <html> in place (a fresh WebKit page per
      // combination is slow enough on a loaded runner to blow the timeout).
      const tab = await browser.newPage({viewport: {width: 800, height: 600}});
      const page = `<!doctype html><html data-theme="light" data-laolao-startup-home="1" data-laolao-startup-ready="1">
        <head><style>${css}</style>${old ? `<style>${MAIN}</style>` : ''}</head><body style="margin:0"><div class="chat-main">
        <div class="laolao-startup-home"></div>
        <section class="laolao-startup-home__recent"><h3>继续之前的工作</h3>
        <button class="laolao-startup-home__item" type="button"><span class="laolao-startup-home__icon"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg></span>
        <span class="laolao-startup-home__item-body"><span class="laolao-startup-home__item-title">单词小游戏</span></span></button></section></div></body></html>`;
      await tab.route('http://127.0.0.1:30119/**', route => route.request().resourceType() === 'document'
        ? route.fulfill({contentType: 'text/html', body: page}) : route.fulfill({status: 204, body: ''}));
      await tab.goto('http://127.0.0.1:30119/chat', {waitUntil: 'domcontentloaded'});
      for (const night of [false, true]) {
        for (const mode of MODES) {
          const measure = () => tab.evaluate(({mode, night, backdrops}) => {
            const html = document.documentElement;
            html.setAttribute('data-laolao-mode', mode);
            if (night) html.setAttribute('data-pinkie-night', '1'); else html.removeAttribute('data-pinkie-night');
            const icon = document.querySelector('.laolao-startup-home__recent .laolao-startup-home__icon');
            const svg = icon.querySelector('svg'), path = svg.querySelector('path'), style = getComputedStyle(path);
            // The path can override inherited stroke, stroke-width and stroke-opacity. Only opacity stacks.
            const hasArea = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
            const opacity = value => value.endsWith('%') ? parseFloat(value) / 100 : Number(value);
            const opacityTo = (el, stop = null) => {
              let alpha = 1;
              for (; el !== stop; el = el.parentElement) alpha *= opacity(getComputedStyle(el).opacity);
              return alpha;
            };
            const visible = style.visibility === 'visible' && style.stroke !== 'none' && parseFloat(style.strokeWidth) > 0
              && hasArea(svg) && hasArea(path);
            const stroke = style.stroke, strokeAlpha = visible ? opacity(style.strokeOpacity) * opacityTo(path, icon) : 0;
            const box = getComputedStyle(icon), square = box.visibility === 'visible' && hasArea(icon) ? box.backgroundColor : 'transparent';
            const groupAlpha = opacityTo(icon);

            // Compose the glyph over the square first. Fading the row fades both together over the page.
            const pixel = () => Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true});
            const group = pixel(), ctx = pixel();
            const paint = (backdrop, withStroke) => {
              group.clearRect(0, 0, 1, 1);
              group.globalAlpha = 1;
              group.fillStyle = square;
              group.fillRect(0, 0, 1, 1);
              if (withStroke) {
                group.globalAlpha = strokeAlpha;
                group.fillStyle = 'transparent'; // SVG 'none' is not a canvas colour; don't let it reuse a previous paint.
                group.fillStyle = stroke;
                group.fillRect(0, 0, 1, 1);
              }
              ctx.globalAlpha = 1;
              ctx.fillStyle = backdrop;
              ctx.fillRect(0, 0, 1, 1);
              ctx.globalAlpha = groupAlpha;
              ctx.drawImage(group.canvas, 0, 0);
              return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
            };
            const raw = `${square} | ${stroke} (stroke alpha ${strokeAlpha}, group alpha ${groupAlpha})`;
            return backdrops.map(backdrop => ({backdrop, bg: paint(backdrop, false), fg: paint(backdrop, true), raw}));
          }, {mode, night, backdrops: BACKDROPS[night ? 'night' : 'day']});
          for (const one of await measure()) {
            const k = ratio(one.fg, one.bg), at = `${mode} ${night ? 'night' : 'day'} over ${one.backdrop}`;
            if (old) { if (k < 3) failedOnMain.push(`${at} ${k}`); }
            else assert.ok(k >= 3, `${at}: the chat glyph shows on its square (${k}:1, got ${one.fg} on ${one.bg}; computed: ${one.raw})`);
          }
          if (!old && !night && mode === 'chat') {
            // Check the sampler itself on the synthetic fixture. Remove each override before the next case.
            const icon = 'html .laolao-startup-home__recent .laolao-startup-home__icon';
            for (const [rule, pass] of [
              [`${icon} path { stroke: none }`, false],
              [`${icon} path { stroke-width: 0 }`, false],
              [`${icon} path { stroke-opacity: 0 }`, false],
              [`${icon} path { visibility: hidden }`, false],
              [`${icon} path { stroke-opacity: .2 }`, false],
              [`${icon} svg { stroke-opacity: .2 }`, false],
              [`${icon} path { opacity: .2 }`, false],
              [`${icon} svg { opacity: .2 }`, false],
              [`${icon} { opacity: .2 }`, false],
              [`${icon} svg { stroke: transparent; stroke-opacity: 0 } ${icon} path { stroke: currentColor; stroke-opacity: .8 }`, true],
            ]) {
              const tag = await tab.addStyleTag({content: `${icon} { background: white; color: black } ${rule}`});
              try {
                for (const one of await measure()) {
                  const k = ratio(one.fg, one.bg);
                  assert.equal(k >= 3, pass, `synthetic ${rule} over ${one.backdrop}: ${k}:1 (${one.raw})`);
                }
              } finally { await tag.evaluate(el => el.remove()); }
            }
          }
        }
      }
      await tab.close();
    }
    assert.ok(failedOnMain.some(s => s.startsWith('chat day over rgb')),
      `counter-example — with main's glyph the day chat icon on the tinted page measures under 3:1 (under 3 on main: ${failedOnMain.join(', ') || 'none'})`);
  } finally { await browser.close(); }
});
