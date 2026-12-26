import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';
import {controlAssets, controlStyleText, controlStyles} from '../tools/study-desk/control-assets.mjs';
import {bootControlUi, mountControlStyles} from './helpers/control-ui-native.mjs';

test('native fixture shares packed asset metadata and stylesheet text within a process', async () => {
  const a = controlAssets(), b = controlAssets();
  assert.equal(a, b);
  const {styles} = await a;
  assert.ok(styles.length > 0);
  const css = await controlStyles();
  assert.equal(css, (await Promise.all(styles.map(controlStyleText))).join('\n'));
  await assert.rejects(controlStyles('__missing_control_fixture_selector__'));
});

test('changing fixture source does not reuse official packed metadata or CSS', async t => {
  const original = await controlAssets();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-control-fixture-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  fs.mkdirSync(path.join(root, 'assets'));
  fs.writeFileSync(path.join(root, 'index.html'), '<script type="module" src="./assets/entry.js"></script><link href="./assets/fixture.css">');
  fs.writeFileSync(path.join(root, 'assets/fixture.css'), '.fixture-only { color: red; }');
  const previous = process.env.PINKIE_CONTROL_UI_ROOT;
  try {
    process.env.PINKIE_CONTROL_UI_ROOT = root;
    const fixture = await controlAssets();
    assert.notEqual(fixture, original);
    assert.equal(fixture.root, root);
    assert.equal(await controlStyles('.fixture-only'), '.fixture-only { color: red; }');
  } finally {
    if (previous === undefined) delete process.env.PINKIE_CONTROL_UI_ROOT;
    else process.env.PINKIE_CONTROL_UI_ROOT = previous;
  }
  assert.equal(await controlAssets(), original);
  await assert.rejects(controlStyles('.fixture-only'));
});

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
test('native fixture routes actual Codicon CSS and font from an opaque document', async t => {
  const browser = await playwright()[engine].launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html data-theme-mode="light"><body><span id="icon" class="codicon codicon-add"></span></body></html>');
  const responses = new Map();
  page.on('response', res => {
    if (new URL(res.url()).pathname.startsWith('/laolao-vendor-codicons/')) responses.set(new URL(res.url()).pathname, res.status());
  });
  await mountControlStyles(page);
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('#icon').evaluate(el => getComputedStyle(el).fontFamily), 'codicon');
  assert.equal(responses.get('/laolao-vendor-codicons/codicon.css'), 200);
  assert.equal(responses.get('/laolao-vendor-codicons/codicon.ttf'), 200);
});

test('native boot preserves static fixture markup and provides a local document origin', async t => {
  const browser = await playwright()[engine].launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html data-theme-mode="light" data-laolao-mode="chat"><body><div id="native-test-sentinel">native boot content</div></body></html>');
  await page.route('**/*', r => r.abort());
  await bootControlUi(page, () => !!window.Pinkie?.metre?.fav);
  assert.match(page.url(), /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(await page.locator('#native-test-sentinel').textContent(), 'native boot content');
  assert.equal(await page.evaluate(() => { localStorage.setItem('fixture', 'ok'); return localStorage.getItem('fixture'); }), 'ok');
});

test('native module fixture serves the entry and local stylesheet resources at a nested route', async t => {
  const browser = await playwright()[engine].launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = 'http://pinkie-native-fixture.test/settings/general';
  const requests = [];
  const responses = new Map();
  page.on('requestfailed', request => requests.push(request.url()));
  page.on('response', response => responses.set(new URL(response.url()).pathname, [response.status(), response.headers()['content-type']]));
  await page.route('**/*', route => route.abort());
  await page.route(url, route => route.fulfill({contentType: 'text/html; charset=utf-8', body: '<!doctype html><html data-laolao-mode="metre"><body><div id="fixture-resource" style="font-family:PinkieUI">native fixture</div></body></html>'}));
  await page.goto(url);
  const {entry} = await controlAssets();
  await bootControlUi(page, () => typeof window.PinkieMetreList?.decorate === 'function', {inlineStyles:true});
  const entryPath = new URL(entry, new URL(url).origin).pathname;
  assert.equal(responses.get(entryPath)?.[0], 200);
  assert.match(responses.get(entryPath)?.[1] || '', /^(?:text|application)\/javascript/);
  assert.ok(!requests.some(url => new URL(url).pathname.startsWith('/settings/assets/')));
  const font = await page.evaluate(async () => (await fetch('/fonts/PinkieUI-NotoSansSC.woff2')).status);
  const wallpaper = await page.evaluate(async () => (await fetch('/laolao-wallpaper.png')).status);
  assert.equal(font, 200);
  assert.equal(wallpaper, 200);
});

test('opaque fixture boots actual compiled module over loopback without asset interception', async t => {
  const browser = await playwright()[engine].launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html data-laolao-mode="metre"><body><div id="fallback-sentinel">native fallback</div></body></html>');
  // Deterministic guard: owned loopback must not use route.fulfill for the
  // entry or imported module graph, even when callers installed a broad abort.
  const originalRoute = page.route.bind(page);
  let assetInterceptions = 0;
  page.route = async (pattern, handler, options) => {
    if (typeof pattern === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/assets\/\*\*$/.test(pattern)) {
      assetInterceptions++;
      return;
    }
    return originalRoute(pattern, handler, options);
  };
  await originalRoute('**/*', route => route.abort());
  const responses = new Map(), failures = [];
  page.on('response', response => responses.set(new URL(response.url()).pathname, [response.status(), response.headers()['content-type'], response.headers()['x-pinkie-fixture-transport']]));
  page.on('requestfailed', request => failures.push(request.url()));
  await bootControlUi(page, () => typeof window.PinkieMetreList?.decorate === 'function', {inlineStyles: true});
  const {entry} = await controlAssets();
  const entryPath = new URL(entry, new URL(page.url()).origin).pathname;
  assert.equal(assetInterceptions, 0, 'loopback does not register an asset interception');
  assert.equal(responses.get(entryPath)?.[0], 200);
  assert.match(responses.get(entryPath)?.[1] || '', /^(?:text|application)\/javascript/);
  assert.equal(responses.get(entryPath)?.[2], 'loopback');
  assert.deepEqual(failures, []);
  assert.equal(await page.locator('#fallback-sentinel').textContent(), 'native fallback');
});
