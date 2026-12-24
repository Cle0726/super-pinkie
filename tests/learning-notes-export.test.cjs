const test = require('node:test');
const assert = require('node:assert/strict');

test('notes exports never use another exam’s loaded manuscript or cards during a directory change', async t => {
  const {startHarness, playwright} = await import('../tools/study-desk/harness.mjs');
  let release, requests = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const manuscript = title => ({section: {title, sections: [], markdown: '# ' + title}});
  const server = await startHarness({async handler(method, params) {
    if (method.endsWith('notes.toc')) {
      return {exams: ['A', 'B'].map(id => ({id, name: id, subjects: [{name: '语法', count: 1}]}))};
    }
    if (method.endsWith('notes.section.get') && params.exam === 'B') {
      if (++requests === 1) return pending;
      if (requests === 2) throw Error('加载失败');
    }
    if (method.endsWith('notes.section.get')) return manuscript(params.exam);
    return {notes: [{id: 'one', title: params.exam}]};
  }});
  t.after(() => { release(manuscript('B')); return server.close(); });
  const browser = await playwright().chromium.launch({headless: true, channel: 'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1366, height: 850}, reducedMotion: 'reduce'});
  await page.addInitScript(() => {
    window.downloads = [];
    const click = HTMLAnchorElement.prototype.click, create = URL.createObjectURL.bind(URL);
    const blobs = new Map();
    URL.createObjectURL = blob => { const url = create(blob); blobs.set(url, blob); return url; };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) window.downloads.push(blobs.get(this.href).text());
      else click.call(this);
    };
  });
  await page.goto(server.url);
  await page.waitForFunction(() => !!window.Pinkie.learning.desk);
  await page.evaluate(() => window.Pinkie.learning.desk.go('notes', {exam: 'A', subject: '语法'}));
  const save = async name => {
    await page.getByRole('button', {name: '笔记本更多'}).click();
    await page.getByRole('menuitem', {name}).click();
    return page.evaluate(() => Promise.all(window.downloads.splice(0)));
  };
  const md = '导出 Markdown', csv = '导出 Anki CSV';
  await page.locator('.n-paper h3').filter({hasText: 'A'}).waitFor();
  const cards = page.locator('.n-segment [data-mode="cards"]');
  await cards.click();
  await page.locator('.n-card').waitFor();
  assert.deepEqual(await save(md), ['# A'], 'same exam may still export its loaded manuscript');
  await page.locator('.n-toc-row .n-toc-entry').nth(1).click();
  await page.locator('.n-scroll[aria-busy=true]').waitFor({state: 'attached'});
  assert.deepEqual(await save(md), []);
  assert.deepEqual(await save(csv), []);
  await cards.click();
  await page.locator('.n-card').filter({hasText: 'B'}).waitFor();
  release(manuscript('B'));
  assert.deepEqual(await save(md), [], 'out-of-order response must not replace the cards snapshot');
  assert.match((await save(csv))[0], /\r\n"B",/);
  await page.locator('.n-segment [data-mode="manuscript"]').click();
  await page.locator('.n-empty').filter({hasText: '加载失败'}).waitFor();
  assert.deepEqual(await save(md), []);
  assert.deepEqual(await save(csv), []);
  await page.getByRole('button', {name: '重试', exact: true}).click();
  await page.locator('.n-paper h3').filter({hasText: 'B'}).waitFor();
  assert.deepEqual(await save(md), ['# B']);
});
