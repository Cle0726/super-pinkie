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
  assert.match(page.url(), /^http:\/\/pinkie-native-fixture\.test\//);
  assert.equal(await page.locator('#native-test-sentinel').textContent(), 'native boot content');
  assert.equal(await page.evaluate(() => { localStorage.setItem('fixture', 'ok'); return localStorage.getItem('fixture'); }), 'ok');
});
