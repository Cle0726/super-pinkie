const test = require('node:test');
const assert = require('node:assert/strict');
let harnessModule, launchRealBrowser;
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'webkit';
const controlUIRoots = [process.env.PINKIE_CONTROL_UI_ROOT, '/Applications/超級碧琪.app/Contents/Resources/SuperPinkie/runtime/openclaw/dist/control-ui', require('node:path').resolve(__dirname, '../../sandbox/try/dist/control-ui')].filter(Boolean);
const needsControlUI = controlUIRoots.some(root => require('node:fs').existsSync(require('node:path').join(root, 'index.html'))) ? {} : {skip: '没有构建好的 control-ui'};
test.before(async () => {
  harnessModule = await import('../tools/study-desk/harness.mjs');
  ({launchRealBrowser} = await import('./visual/lib/real-harness.mjs'));
});

// Border contrast against what is actually painted behind it: translucent borders and
// backgrounds are composited up the ancestor chain, onto white when nothing is opaque.
function borderContrast(selector) {
  const rgba = c => { const v = c.match(/[\d.]+/g).map(Number); return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; };
  const over = (top, base) => [0, 1, 2].map(i => top[i] * top[3] + base[i] * (1 - top[3])).concat(1);
  const node = document.querySelector(selector);
  const layers = [];
  for (let n = node; n && n.nodeType === 1; n = n.parentElement) {
    const bg = rgba(getComputedStyle(n).backgroundColor);
    if (bg[3] > 0) layers.push(bg);
    if (bg[3] >= 1) break;
  }
  let base = [255, 255, 255, 1];
  for (const layer of layers.reverse()) base = over(layer, base);
  const edge = over(rgba(getComputedStyle(node).borderTopColor), base);
  const lum = c => c.slice(0, 3).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const a = lum(edge), b = lum(base);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

test('bookshelf search box and primary buttons keep a ≥3:1 border in day and night (#250 L8)', needsControlUI, async () => {
  const service = await harnessModule.isolatedService();
  const harness = await harnessModule.startHarness({legacyUI: true, handler(method, params) {
    if (method === 'pinkie.learning.game.state') throw Error('unknown method: ' + method);
    return service.handler(method, params);
  }});
  const browser = await harnessModule.launchWithHarness(harness, () => launchRealBrowser(engine, harnessModule.playwright()));
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(harness.url);
    await page.locator('#pinkie-study-desk').waitFor();
    await page.getByRole('button', {name: '书架', exact: true}).click({modifiers: ['Alt']});
    await page.locator('.pinkie-library:not([hidden]) .pinkie-library__search').waitFor();
    assert.equal(await page.locator('link[href*="laolao-learning-library.css"]').count(), 0);
    assert.ok(await page.locator('link[href*="assets/"][href$=".css"]').count() > 0, 'packaged native styles are mounted');
    const low = [];
    for (const theme of ['day', 'night']) {
      if (theme === 'night') await page.getByRole('button', {name: '切换日间和夜间'}).click();
      const night = await page.evaluate(() => document.documentElement.hasAttribute('data-pinkie-night'));
      assert.equal(night, theme === 'night', `${theme}: theme switch did not apply`);
      for (const selector of ['.pinkie-library .pinkie-library__search', '.pinkie-library .pinkie-library__primary']) {
        const ratio = await page.evaluate(borderContrast, selector);
        if (ratio < 3) low.push(`${theme} ${selector} ${ratio.toFixed(2)}`);
      }
    }
    assert.deepEqual(low, [], 'border contrast below 3:1');
    assert.deepEqual(errors, []);
  } finally { try { await browser.close(); } finally { try { await harness.close(); } finally { await service.close(); } } }
});

test('embedded shelf: return from reading, refresh progress and dismiss one layer at a time', async t => {
  const fs = require('node:fs'), path = require('node:path');
  const {LearningLibrary, registerLearningLibrary} = await import('../services/mode-architecture/learning-library.mjs');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'learning-return-'));
  const library = new LearningLibrary({root}), methods = new Map();
  t.after(() => { library.db.close(); fs.rmSync(root, {recursive: true, force: true}); });
  const id = '1234567890abcdef12345678';
  library.commitBook({id, title: '回到书架', type: 'article'}, [{text: '临时正文', label: '第一节'}]);
  library.commitBook({id: '2234567890abcdef12345678', title: '第二份资料', type: 'article'}, [{text: '另一本书', label: '开头'}]);
  registerLearningLibrary({on() {}, registerGatewayMethod: (key, fn) => methods.set(key, fn)}, {library});
  const service = await harnessModule.isolatedService();
  t.after(() => service.close());
  const harness = await harnessModule.startHarness({legacyUI: true, handler(method, params) {
    if (!methods.has(method)) return service.handler(method, params);
    return new Promise((resolve, reject) => methods.get(method)({params, respond: (ok, data, error) =>
      ok ? resolve(data) : reject(new Error(error.message))}));
  }});
  t.after(() => harness.close());
  const browser = await launchRealBrowser(engine, harnessModule.playwright());
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 820, height: 840}, reducedMotion: 'reduce'});
  const button = name => page.getByRole('button', {name, exact: true});
  const shelf = page.locator('.pinkie-library');
  await page.goto(harness.url);
  await button('书架').click();
  await shelf.getByText('回到书架', {exact: true}).click();
  await page.locator('.pinkie-reader__content').getByText('临时正文').waitFor();
  const close = button('关闭阅读器');
  assert.ok(await close.evaluate(node => {
    const r = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), 'hidden page tools must not intercept the close button');
  await button('查找').click();
  const search = page.getByRole('searchbox', {name: '查找原文'});
  await search.fill('临时正文');
  await search.press('Enter');
  await page.locator('.pinkie-reader__content mark').waitFor();
  assert.ok(await button('下一处').isEnabled());
  await close.click();
  await shelf.getByText(/100%/).first().waitFor();
  assert.ok(library.get(id).lastOpenedAt);
  await shelf.getByText('第二份资料', {exact: true}).click();
  await page.locator('.pinkie-reader__content').getByText('另一本书').waitFor();
  await button('查找').click();
  assert.equal(await search.inputValue(), '');
  assert.ok(await button('下一处').isDisabled(), 'the previous book’s search results must not move this reader');
  await search.fill('另一本书');
  await search.press('Enter');
  await page.locator('.pinkie-reader__content mark').waitFor();
  await search.fill('新查询');
  assert.ok(await button('下一处').isDisabled());
  await close.click();
  await button('剪藏网页').click();
  await page.getByRole('textbox', {name: '要剪藏的网页网址'}).press('Escape');
  assert.ok(await shelf.isVisible());
  assert.ok(await button('剪藏网页').evaluate(node => node === document.activeElement));
  await button('关闭资料库').click();
  await page.locator('.desk-page[data-view="today"]').waitFor();
  await button('书架').click();
  await shelf.getByText(/100%/).first().waitFor();
});

test('PDF fit width uses the full reading area without widening prose or disabling zoom', async t => {
  const browser = await launchRealBrowser(engine, harnessModule.playwright());
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1366, height: 850}});
  await page.setContent('<section class="pinkie-reader"><div class="pinkie-reader__body"><article class="pinkie-reader__content">正文</article></div></section>');
  const {mountControlStyles} = await import('./helpers/control-ui-native.mjs');
  await mountControlStyles(page);
  const sizes = await page.locator('.pinkie-reader__content').evaluate(content => {
    const prose = content.clientWidth, body = content.parentElement;
    const pdf = document.createElement('div');
    pdf.className = 'pinkie-reader__pdf';
    pdf.style.height = '80px';
    pdf.style.width = (body.clientWidth - 44) + 'px'; // Same fit calculation as the PDF renderer.
    content.replaceChildren(pdf);
    const fitOverflow = body.scrollWidth - body.clientWidth;
    pdf.style.width = (body.clientWidth * 1.5) + 'px';
    return {prose, fitOverflow, zoomOverflow: body.scrollWidth > body.clientWidth};
  });
  assert.deepEqual(sizes, {prose: 640, fitOverflow: 0, zoomOverflow: true});
});
