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
  for (const name of ['dom-watch','chat-live','process-card']) {
    await page.addScriptTag({content:file('laolao-' + name + '.js')});
  }
  await page.evaluate(() => {
    document.documentElement.removeAttribute('data-pinkie-lite');
    window.__pinkieMotion.set(true);
    document.body.innerHTML = '<div class="pinkie-public-progress"><summary class="pinkie-process__summary">' +
      '<span class="cle-glyph cle-glyph--live"><canvas style="width:100%;height:100%"></canvas></span>' +
      '<span class="cle-glyph cle-glyph--static"></span></summary><div class="chat-thread"><div class="chat-group assistant r3-in--assistant"><div class="chat-bubble streaming fade-in" data-pinkie-streaming="true"><div class="chat-text"><p>旧段落</p></div><span class="pinkie-stream-cursor"></span></div></div></div></div>';
  });
  const width = selector => page.locator(selector).evaluate(el => el.getBoundingClientRect().width);
  const badge = () => page.locator('.chat-bubble').evaluate(el => getComputedStyle(el,'::after').content);
  assert.equal(await width('.cle-glyph--live canvas'),84);
  assert.equal(await width('.cle-glyph--static'),46);
  assert.equal(await badge(),'none');
  assert.equal(await page.locator('.pinkie-stream-cursor').isVisible(),false);
  await page.setViewportSize({width:375,height:680});
  await page.waitForFunction(() => document.querySelector('.cle-glyph--live canvas').getBoundingClientRect().width === 60);
  assert.equal(await width('.cle-glyph--live canvas'),60);
  await page.evaluate(()=>window.__pinkieMotion.set(false));
  assert.equal(await badge(),'none');
  const bubble=page.locator('.chat-bubble');
  assert.equal(await bubble.evaluate(el=>getComputedStyle(el).animationName),'pinkie-arrive');
  assert.equal(await page.locator('.chat-group').evaluate(el=>getComputedStyle(el).transform),'none');
  const text=page.locator('.chat-text');
  const highlighted = () => page.evaluate(()=>[...CSS.highlights].filter(([key])=>key.startsWith('pinkie-ink-'))
    .flatMap(([,h])=>[...h].map(r=>r.startContainer.data.slice(r.startOffset,r.endOffset))).join(''));
  async function settle() {
    await page.waitForFunction(()=>![...CSS.highlights.keys()].some(k=>k.startsWith('pinkie-ink-')));
  }
  async function chunk(html) {
    await text.evaluate(htmlNode=>htmlNode.parentElement.parentElement.classList.remove('r3-in--assistant'));
    await text.evaluate((el, value)=>el.innerHTML=value,html);
    await page.waitForFunction(()=>[...CSS.highlights.keys()].some(k=>k.startsWith('pinkie-ink-')));
  }
  await chunk('<p>旧段落</p><p>第一行</p>');
  await settle();
  await chunk('<p>旧段落</p><p>第一行</p><p><strong>新增</strong>内容👩‍💻</p>');
  const fading = await highlighted();
  assert.doesNotMatch(fading,/旧段落|第一行/);
  assert.match(fading,/新增|内容|👩‍💻/);
  assert.equal(await text.innerText().then(s=>s.replace(/\s/g,'')),'旧段落第一行新增内容👩‍💻');
  await settle();
  await page.evaluate(()=>window.__pinkieMotion.set(true));
  await text.evaluate(el=>el.insertAdjacentHTML('beforeend','<p>静态输出</p>'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.equal(await highlighted(),'');
});
