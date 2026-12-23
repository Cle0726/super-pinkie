import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {metrePage} from './helpers/metre-page.mjs';
import {test} from 'node:test'; import assert from 'node:assert/strict'; import {playwright} from '../tools/study-desk/harness.mjs';
test('only Metre hides the usage subtitle and filter tip, not session counts or other pages', async () => {
 const browser=await playwright().chromium.launch({headless:true,channel:'chrome'}); try {const page=await browser.newPage();
 await page.setContent('<html data-laolao-mode="metre"><body><openclaw-usage-page><section class="content-header"><div><div class="page-title">Usage</div><div class="page-sub">Subtitle</div></div></section><div class="usage-query-actions"><span class="usage-query-hint" id="count">Count</span></div><div class="usage-header-title"><span class="usage-query-hint" id="header-tip">Tip</span></div><section class="usage-empty-state"><div class="usage-empty-state__title">??</div><div class="usage-empty-state__subtitle" id="empty-tip">Tip</div><div class="usage-empty-state__features" id="features">Tags</div><button>??</button></section><div class="usage-filter-row"><span class="usage-query-hint" id="tip">Tip</span></div></openclaw-usage-page><openclaw-cron-page><div class="page-sub" id="other">Other</div></openclaw-cron-page></body></html>');
 await page.addStyleTag({content:await controlStyles('.pk-metre-nav--usage')});
 const visible=async sel=>page.locator(sel).isVisible(); assert.equal(await visible('openclaw-usage-page .page-sub'),false); assert.equal(await visible('#tip'),false); for (const id of ['header-tip','empty-tip','features']) assert.equal(await visible('#'+id),false); assert.equal(await visible('.usage-empty-state button'),true); assert.equal(await visible('#count'),true); assert.equal(await visible('#other'),true);
 await page.locator('html').evaluate(e=>e.dataset.laolaoMode='chat'); assert.equal(await visible('openclaw-usage-page .page-sub'),true); assert.equal(await visible('#tip'),true); for (const id of ['header-tip','empty-tip','features']) assert.equal(await visible('#'+id),true);
 } finally {await browser.close();}
});

test('usage placeholder follows mode and survives updates', async t => {
  const page = await metrePage(t, () => !!window.Pinkie?.metreUsage);
  await page.evaluate(() => {
    document.body.innerHTML = '<openclaw-usage-page><input class="usage-query-input" placeholder="筛选会话（例如 key:agent）"></openclaw-usage-page>';
    window.Pinkie.metreUsage.ensure();
  });

  const input=page.locator('.usage-query-input');
  assert.equal(await input.getAttribute('placeholder'),'筛选会话');
  await page.evaluate(()=>{document.documentElement.dataset.laolaoMode='project'; window.dispatchEvent(new Event('laolao:modechange'));});
  assert.equal(await input.getAttribute('placeholder'),'筛选会话（例如 key:agent）');
  await page.evaluate(()=>{document.documentElement.dataset.laolaoMode='metre'; window.dispatchEvent(new Event('laolao:modechange'));});
  assert.equal(await input.getAttribute('placeholder'),'筛选会话');

});
