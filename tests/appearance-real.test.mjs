import assert from 'node:assert/strict';
import {test} from 'node:test';
import {encodePng} from './visual/lib/png-diff.mjs';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('经典外观：光束连续，静态不再绘制；预览、图片校验、本机持久化、IP 保留与复原', {timeout: 210000}, async t => {
  const installed = installRealControlUi();
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({...installed, ports: [0]});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'home-learning', 'day', {
    withHistory: true, reducedMotion: 'no-preference',
  });
  t.after(() => context.close());
  const entry = page.locator('#pinkie-appearance-entry');
  const panel = page.locator('#pinkie-appearance');
  const wall = page.locator('#pinkie-appearance-wall');
  const choose = name => panel.getByRole('button', {name, exact: true}).click();
  const wallpaper = () => page.evaluate(() => [
    getComputedStyle(document.body, '::before').backgroundImage,
    getComputedStyle(document.querySelector('.shell'), '::before').backgroundImage,
  ]);
  const canvas = page.locator('canvas.pinkie-ambient');
  // The real harness disables ambient on every navigation; enable it only
  // after boot, independent of the browser's init-script ordering.
  const enableMotion = () => page.evaluate(() => {
    window.__pinkieBuddy.prefs.ambient = true;
    window.__pinkieBuddy.ambient.sync();
  });
  const playing = () => page.waitForFunction(() => document.querySelector('canvas.pinkie-ambient.is-on')?.width > 0);

  await entry.waitFor();
  assert.deepEqual(await entry.evaluate(el => [el.previousElementSibling.id, el.nextElementSibling.id]),
    ['pinkie-roundtable-entry', 'pinkie-power-entry']);
  const art = await wallpaper();
  assert.match(art[0], /laolao-wallpaper-learning\.png/);
  assert.match(art[1], /laolao-wallpaper-soft-learning\.jpg/);
  await enableMotion();
  await playing();
  // Sample the second and third beams either side of their former hard cut.
  // At local y=-12 the old rectangle had no pixels, even on a wide screen.
  await page.waitForFunction(() => {
    const cv = document.querySelector('canvas.pinkie-ambient.is-on');
    if (!cv?.width) return false;
    const ctx = cv.getContext('2d'), w = cv.width, h = cv.height;
    return [1, 2].every(i => {
      const center = w * (i * .16 + (.09 + i * .03) / 2);
      return [-12, 12].every(y => ctx.getImageData(
        Math.round(.08*w + center*Math.cos(.52) - y*Math.sin(.52)),
        Math.round(-.05*h + center*Math.sin(.52) + y*Math.cos(.52)), 1, 1,
      ).data[3] > 32);
    });
  }, null, {timeout: 5000});

  await entry.click();
  assert.deepEqual(await panel.locator('h3').allTextContents(), ['聊天背景', '氛围光']);
  await choose('自选底色');
  await panel.locator('input[type=color]').fill('#87b998');
  assert.equal(await wall.evaluate(el => getComputedStyle(el, '::before').backgroundColor), 'rgb(135, 185, 152)');
  for (const light of ['午后', '极光', '星夜', '无']) {
    await choose(light);
    assert.equal(await canvas.evaluate(el => el.width), 0);
    assert.equal(await wall.evaluate(el => getComputedStyle(el, '::after').backgroundImage === 'none'), light === '无');
  }
  await choose('取消');
  await wall.waitFor({state: 'detached'});
  await playing();
  assert.deepEqual(await wallpaper(), art);

  await entry.click();
  const file = panel.locator('input[type=file]');
  await file.setInputFiles({name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a png')});
  await panel.getByText('无法读取图片', {exact: false}).waitFor();
  assert.equal(await wall.count(), 0);
  const png = encodePng(8, 8, Buffer.alloc(8 * 8 * 4, 255));
  await file.setInputFiles({name: 'local.png', mimeType: 'image/png', buffer: png});
  await choose('适应');
  await choose('极光');
  await panel.locator('input[name=opacity]').press('End');
  await panel.locator('input[name=light]').press('Home');
  await panel.locator('input[name=light]').press('ArrowRight');
  assert.deepEqual(await wallpaper(), art, 'custom photo must not replace either illustration layer');
  assert.ok(await wall.evaluate(el => +getComputedStyle(el).zIndex < +getComputedStyle(document.body, '::before').zIndex));
  await choose('保存');
  await panel.waitFor({state: 'detached'});
  await page.reload({waitUntil: 'load'});
  await page.locator('#laolao-splash').waitFor({state: 'detached'});
  await entry.waitFor();
  await wall.waitFor();
  const stored = await wall.evaluate(el => {
    const bg = getComputedStyle(el, '::before'), light = getComputedStyle(el, '::after');
    return [bg.backgroundImage.startsWith('url("blob:'), bg.backgroundSize, bg.opacity, light.opacity];
  });
  assert.deepEqual(stored, [true, 'contain', '1', '0.05']);
  assert.deepEqual(await wallpaper(), art);
  await enableMotion();
  assert.equal(await page.locator('canvas.pinkie-ambient.is-on').count(), 0);
  await entry.click();
  await choose('恢复默认');
  await wall.waitFor({state: 'detached'});
  await page.keyboard.press('Escape');
  await wall.waitFor();
  await page.setViewportSize({width: 820, height: 450});
  await entry.click();
  assert.ok(await panel.evaluate(el => el.clientWidth >= el.scrollWidth && el.offsetHeight <= innerHeight));
  await choose('恢复默认');
  await choose('保存');
  await panel.waitFor({state: 'detached'});
  await page.reload({waitUntil: 'load'});
  await entry.waitFor();
  await enableMotion();
  await playing();
  assert.equal(await wall.count(), 0);
  assert.deepEqual(await wallpaper(), art);
  assert.deepEqual(pageErrors, []);
});
