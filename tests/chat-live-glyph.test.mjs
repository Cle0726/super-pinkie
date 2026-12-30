import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openNativeCleStage} from './helpers/native-cle-stage-fixture.mjs';

test('live Three.js canvas has room to draw, closed steps stay compact and streaming respects reduced motion', async t => {
  const file = name => readFileSync(new URL('../ui/injections/' + name, import.meta.url), 'utf8');
  assert.match(file('laolao-head.fragment.html'), /href="\/laolao-chat-live\.css\?v=@hash"/);
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const page = await openNativeCleStage(browser);
  await page.addStyleTag({content: file('laolao-chat-live.css')});
  await page.evaluate(() => {
    document.documentElement.removeAttribute('data-pinkie-lite');
    window.__pinkieMotion.set(true);
    document.body.innerHTML = '<div class="pinkie-public-progress"><summary class="pinkie-process__summary">' +
      '<span class="cle-glyph cle-glyph--live"><canvas style="width:100%;height:100%"></canvas></span>' +
      '<span class="cle-glyph cle-glyph--static"></span></summary><div class="chat-bubble streaming"></div></div>';
  });
  const width = selector => page.locator(selector).evaluate(el => el.getBoundingClientRect().width);
  const animation = () => page.locator('.chat-bubble').evaluate(el => getComputedStyle(el,'::after').animationName);
  assert.equal(await width('.cle-glyph--live canvas'),84);
  assert.equal(await width('.cle-glyph--static'),46);
  assert.doesNotMatch(await animation(),/pinkie-output-bars/);
  await page.setViewportSize({width:375,height:680});
  await page.waitForFunction(() => document.querySelector('.cle-glyph--live canvas').getBoundingClientRect().width === 60);
  assert.equal(await width('.cle-glyph--live canvas'),60);
  await page.evaluate(()=>window.__pinkieMotion.set(false));
  assert.match(await animation(),/pinkie-output-bars/);
  for (const flag of ['data-pinkie-reduce-motion','data-pinkie-lite','data-pinkie-lite-mode']) {
    await page.evaluate(key=>document.documentElement.setAttribute(key,''),flag);
    assert.doesNotMatch(await animation(),/pinkie-output-bars/);
    await page.evaluate(key=>document.documentElement.removeAttribute(key),flag);
  }
  await page.locator('.chat-bubble').evaluate(el=>el.classList.remove('streaming'));
  assert.doesNotMatch(await animation(),/pinkie-output-bars/);
});
