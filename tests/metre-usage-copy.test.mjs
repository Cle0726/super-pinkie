import {test} from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import {playwright} from '../tools/study-desk/harness.mjs';
test('only Metre hides the usage subtitle and filter tip, not session counts or other pages', async () => {
 const browser=await playwright().chromium.launch({headless:true,channel:'chrome'}); try {const page=await browser.newPage();
 await page.setContent('<html data-laolao-mode="metre"><body><openclaw-usage-page><section class="content-header"><div><div class="page-title">Usage</div><div class="page-sub">Subtitle</div></div></section><div class="usage-query-actions"><span class="usage-query-hint" id="count">Count</span></div><div class="usage-filter-row"><span class="usage-query-hint" id="tip">Tip</span></div></openclaw-usage-page><openclaw-cron-page><div class="page-sub" id="other">Other</div></openclaw-cron-page></body></html>');
 await page.addStyleTag({content:fs.readFileSync('ui/injections/laolao-metre-usage.css','utf8')});
 const visible=async sel=>page.locator(sel).isVisible(); assert.equal(await visible('openclaw-usage-page .page-sub'),false); assert.equal(await visible('#tip'),false); assert.equal(await visible('#count'),true); assert.equal(await visible('#other'),true);
 await page.locator('html').evaluate(e=>e.dataset.laolaoMode='chat'); assert.equal(await visible('openclaw-usage-page .page-sub'),true); assert.equal(await visible('#tip'),true);
 } finally {await browser.close();}
});
