const test = require('node:test');
const assert = require('node:assert/strict');
async function fixture(t, file) {
  const {materialBrowser, materialFixture} = await import('./helpers/material-preview-native.mjs');
  const browser = await materialBrowser(t);
  const h = await materialFixture(browser, '<div class="laolao-delivery-card" data-laolao-material-path="/mock/' + file + '"></div>');
  t.after(() => h.context.close());
  await h.wait(1);
  const card = h.page.locator('.laolao-delivery-card');
  const stage = card.locator('.laolao-delivery-card__stage');
  // Test the same aria-label > title > visible-text precedence, recursively
  // excluding aria-hidden icons. Negative below proves this is not vacuous.
  const unnamed = () => card.locator('button').evaluateAll(buttons => {
    const text = node => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
      if (node.getAttribute?.('aria-hidden') === 'true') return '';
      return Array.from(node.childNodes).map(text).join('');
    };
    return buttons.filter(b => !(b.getAttribute('aria-label') || b.title || text(b)).trim()).map(b => b.className);
  });
  return {...h, card, stage, unnamed};
}
for (const [file, name, title] of [['shot.png', '查看大图：shot.png', '点击查看大图'], ['clip.mp4', '播放视频：clip.mp4', '点击播放']]) test(file + '交付卡片：大按钮一建出来就有名字，不等原生回应', async t => {
  const h = await fixture(t, file);
  assert.equal((await h.requests())[0].action, 'check');
  assert.equal(await h.stage.evaluate(e => e.tagName), 'BUTTON');
  assert.equal(await h.stage.getAttribute('aria-label'), name);
  assert.equal(await h.stage.getAttribute('title'), title);
  assert.deepEqual(await h.unnamed(), []);
  const old = await h.stage.elementHandle();
  await h.reply(0, {ok: true, size: 42}); await h.wait(2);
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPioAAAAASUVORK5CYII=';
  const imageFile = file.endsWith('.png');
  assert.equal((await h.requests())[1].action, imageFile ? 'open' : 'describe');
  await h.reply(1, imageFile ? {ok:true,url:image} : {ok:true,size:4096,thumbnailUrl:image});
  await h.stage.locator('.laolao-delivery-card__image').waitFor({state:'attached'});
  await h.page.waitForFunction(() => document.querySelector('.laolao-delivery-card__stage')?.classList.contains('is-ready'));
  if (!imageFile) assert.equal(await h.card.locator('video').count(),0,'video still waits for explicit play');
  assert.equal(await old.evaluate(e => e.isConnected), true);
  assert.equal(await h.stage.getAttribute('aria-label'), name);
  assert.equal(await h.stage.getAttribute('title'), title);
  assert.deepEqual(await h.unnamed(), []);
});
test('原生说文件不在：大按钮换回图标，剩下的按钮仍然都有名字', async t => {
  const h = await fixture(t, 'shot.png');
  await h.reply(0, {ok: false, message: '文件不在'});
  await h.stage.waitFor({state: 'detached'});
  assert.ok(await h.card.locator('button').count() > 0);
  assert.deepEqual(await h.unnamed(), []);
});
test('反例：只有图标、没写名字的按钮会被名字检查器抓出来', async t => {
  const h = await fixture(t, 'shot.png');
  await h.card.evaluate(card => {
    const b = document.createElement('button');
    b.className = 'icon-only';
    b.innerHTML = '<svg aria-hidden="true"></svg>';
    card.append(b);
  });
  assert.deepEqual(await h.unnamed(), ['icon-only']);
  await h.card.locator('.icon-only').evaluate(b => b.setAttribute('aria-label', 'named'));
  assert.deepEqual(await h.unnamed(), []);
});
