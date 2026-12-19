import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';

const read = name => readFileSync(new URL('../ui/injections/' + name, import.meta.url), 'utf8');
const theme = read('laolao-theme.css');
const night = read('laolao-night.css');

// The link's own text has zero font size. It is the generated text, not the
// link itself, that has to pick up the existing night colour.
test('Classic topbar: night override changes only the mode label foreground', () => {
  const rules = night.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]+)\}/g);
  const labels = [...rules].filter(([, selector]) => selector.includes('.dashboard-header__breadcrumb-link')
    && selector.includes('::after'));
  assert.equal(labels.length, 1);
  assert.match(labels[0][1], /\.topbar\s+\.dashboard-header__breadcrumb-link\[data-laolao-mode-label\]::after\s*$/);
  assert.match(labels[0][2], /^\s*color:\s*inherit;?\s*$/);
});

test('Classic topbar: painted single-pane mode names follow night contrast, not other views', async t => {
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  const options = engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {};
  let browser;
  try {
    browser = await playwright()[engine].launch({headless: true, ...options});
  } catch (error) {
    if (!/找不到本地 playwright|[Ee]xecutable doesn't exist|distribution .* is not found/.test(error.message)) throw error;
    return t.skip(error.message.split('\n')[0]);
  }
  t.after(() => browser.close());
  const page = await browser.newPage({reducedMotion: 'reduce'});
  await page.setContent('<!doctype html><html data-theme="light" data-laolao-classic-shell="1"><head>'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'
    + '</head><body><div class="shell shell--chat"><header class="topbar">'
    + '<a href="#offline" class="dashboard-header__breadcrumb-link" data-laolao-mode-label="项目模式">C.le.</a>'
    + '</header><div class="chat-split-view__drop-container"><openclaw-chat-pane></openclaw-chat-pane></div>'
    + '</div></body></html>');
  await page.addStyleTag({content: theme});
  await page.addStyleTag({content: night});

  const readLabel = (mode, dark, view = 'single') => page.evaluate(async ({mode, dark, view}) => {
    const root = document.documentElement;
    root.dataset.laolaoMode = mode;
    root.toggleAttribute('data-pinkie-night', dark);
    const host = document.querySelector('.chat-split-view__drop-container');
    for (const flag of ['workspace-split', 'workspace-dock', 'browser-workspace']) {
      if (view === flag) root.setAttribute('data-laolao-' + flag, '1');
      else root.removeAttribute('data-laolao-' + flag);
    }
    host.innerHTML = view === 'split' ? '<div class="chat-split-view"><openclaw-chat-pane></openclaw-chat-pane></div>'
      : '<openclaw-chat-pane></openclaw-chat-pane>';
    const link = document.querySelector('a');
    link.dataset.laolaoModeLabel = {chat: '唠嗑模式', project: '项目模式', thinking: '想法模式', metre: 'Metre'}[mode];
    // Even reduced motion uses a non-zero transition duration in the shared theme.
    await Promise.all(link.getAnimations({subtree: true}).filter(a => a.transitionProperty === 'color').map(a => a.finished));
    await new Promise(resolve => requestAnimationFrame(resolve));
    const painted = getComputedStyle(link, '::after');
    // Normalise both rgb() and color(srgb …) with the browser's own sRGB conversion.
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = painted.color;
    ctx.fillRect(0, 0, 1, 1);
    return {
      parent: getComputedStyle(link).color, colour: painted.color,
      text: painted.content, label: link.dataset.laolaoModeLabel,
      rgb: [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3),
    };
  }, {mode, dark, view});
  const luminance = rgb => rgb.reduce((sum, byte, i) => {
    const v = byte / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
  // Lightest night surface from b11-s7-topbar-search.test.mjs (#30263a).
  const background = luminance([48, 38, 58]);
  for (const mode of ['chat', 'project', 'thinking']) {
    const day = await readLabel(mode, false);
    const dark = await readLabel(mode, true);
    assert.ok(dark.text.includes(dark.label), mode);
    const ratio = (luminance(dark.rgb) + 0.05) / (background + 0.05);
    assert.ok(ratio >= 4.5, mode + ' night label contrast: ' + ratio);
    assert.equal(dark.colour, dark.parent, mode);
    assert.notEqual(dark.colour, day.colour);
    for (const view of ['split', 'workspace-split', 'workspace-dock', 'browser-workspace']) {
      assert.equal((await readLabel(mode, true, view)).colour, day.colour, view);
    }
    assert.equal((await readLabel(mode, false)).colour, day.colour);
  }
  assert.equal((await readLabel('metre', true)).colour, (await readLabel('metre', false)).colour);
});
