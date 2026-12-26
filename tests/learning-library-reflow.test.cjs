const test = require('node:test');
const assert = require('node:assert/strict');

test('reader zoom keeps the scrolled location through a slow redraw, repeated zoom and reopen', async t => {
  const {startHarness} = await import('../tools/study-desk/harness.mjs');
  const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
  const id = '1234567890abcdef12345678';
  const book = {id, type: 'article', title: '长篇原文', locations: 2};
  const pages = [{label: '甲', location: 1}, {label: '乙', location: 2}];
  const html = '<p>光合作用与呼吸作用</p>'.repeat(150);
  const writes = [];
  let delay, release;
  const server = await startHarness({legacyUI: true, async handler(method, params) {
    if (method.endsWith('library.list')) return {books: [book]};
    if (method.endsWith('library.book')) return {book, locations: pages};
    if (method.endsWith('library.range')) {
      if (delay) await delay;
      return {pages: [{html}]};
    }
    if (method.endsWith('library.progress')) {
      writes.push(params);
      book.progress = {location: params.location, scroll: params.scroll, zoom: params.zoom};
      return {book};
    }
    return {};
  }});
  t.after(() => { release?.(); return server.close(); });
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chrome');
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1280, height: 780}, reducedMotion: 'reduce'});
  const button = name => page.getByRole('button', {name, exact: true});
  const body = page.locator('.pinkie-reader__body');
  const content = page.locator('.pinkie-reader__content p').first();
  const ratio = () => body.evaluate(b => b.scrollTop / (b.scrollHeight - b.clientHeight));
  const enter = async () => {
    await button('书架').click();
    await page.locator('.pinkie-library__open').filter({hasText: book.title}).click();
    await content.waitFor();
  };
  await page.goto(server.url);
  await enter();
  await body.evaluate(b => { b.scrollTop = (b.scrollHeight - b.clientHeight) * 0.63; });
  const before = await ratio();
  assert.ok(before > 0.6);
  delay = new Promise(resolve => { release = resolve; });
  await button('放大原文').click();
  await page.locator(".pinkie-reader__zoom").filter({hasText: "110%"}).waitFor();
  const start = writes.length;
  // Deliberately outlast the 500ms debounced scroll save while the new page is pending.
  await page.waitForTimeout(650);
  await button('放大原文').click();
  await page.locator('.pinkie-reader__zoom').filter({hasText: '120%'}).waitFor();
  release();
  await content.waitFor();
  await page.waitForFunction(() => window.Pinkie.learning.library.state.book.progress?.zoom === 1.2);
  assert.ok(Math.abs(await ratio() - before) < 0.01);
  assert.ok(writes.slice(start).every(item => Math.abs(item.scroll - before) < 0.01));
  await page.reload();
  await enter();
  assert.ok(Math.abs(await ratio() - before) < 0.01);
  await button('下一页或章').click();
  await content.waitFor();
  assert.equal(await ratio(), 0, 'ordinary page navigation should still start at the top');
});
