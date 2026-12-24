import {metrePage} from './helpers/metre-page.mjs';
import {test} from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import {playwright} from '../tools/study-desk/harness.mjs';
const src=n=>fs.readFileSync('ui/injections/'+n,'utf8');
const engine=process.env.PINKIE_IMAGE_UI_ENGINE||'chromium';
const launch=()=>playwright()[engine].launch({headless:true,...(engine==='chromium'?{channel:'chrome'}:{})});
test('model labels preserve versions, routes and ambiguous dates', async t => {
  const p = await metrePage(t, () => !!window.Pinkie?.modelNameUtil);
  const labels = ['Claude Opus 5 5 · aws-quick', 'Claude 3 5 Haiku 20241022', 'Claude Opus 4 6 Thinking', 'Claude Opus 5 5 High', 'Gemini 2.5', 'Claude Sonnet 4 5 20250929'];
  const actual = await p.evaluate(values => values.map(value => window.Pinkie.modelNameUtil.normalizeLabel(value)), labels);
  assert.deepEqual(actual, ['Claude Opus 5.5 · aws-quick', 'Claude 3.5 Haiku', 'Claude Opus 4.6 Thinking', 'Claude Opus 5.5 High', 'Gemini 2.5', 'Claude Sonnet 4.5']);
  assert.equal(await p.evaluate(() => window.Pinkie.modelNameUtil.normalizeLabel('Claude 3 5 Haiku 20241022', true)), 'Claude 3.5 Haiku 20241022');
});
test('usage localizes visible text and attributes without changing source data', async t => {
  const p = await metrePage(t, () => !!window.Pinkie?.metreUsage);
  const localizedTitle = await p.evaluate(() => {
    document.body.innerHTML = '<openclaw-usage-page><div id="usage-gateway-label" title="openclaw / gateway-injected">openclaw / gateway-injected</div><div id="usage-token-label">平均 TOKEN / 消息</div><span>0 tok</span><div class="usage-timeline-note">估算需要会话时间戳。</div></openclaw-usage-page>';
    window.Pinkie.metreUsage.ensure();
    // Read immediately after ensure: the native Metre tooltip owner subsequently
    // parks title in data-metre-title on pointer entry. Engines can dispatch
    // that entry asynchronously as soon as markup appears under the pointer.
    return document.getElementById('usage-gateway-label').getAttribute('title');
  });
  const usage = p.locator('openclaw-usage-page');
  const label = usage.locator('#usage-gateway-label');
  assert.equal(localizedTitle, '本机网关 / 本机网关');
  await label.hover();
  await p.waitForFunction(() => document.getElementById('usage-gateway-label')?.hasAttribute('data-metre-title'));
  assert.equal(await label.getAttribute('data-metre-title'), '本机网关 / 本机网关');
  assert.equal(await label.getAttribute('title'), null);
  await usage.locator('#usage-token-label').hover();
  await p.waitForFunction(() => document.getElementById('usage-gateway-label')?.hasAttribute('title'));
  assert.equal(await label.getAttribute('title'), '本机网关 / 本机网关');
  assert.equal(await label.getAttribute('data-metre-title'), null);
  assert.match(await usage.innerText(), /平均词元 \/ 消息/);
  assert.match(await usage.innerText(), /0 词元/);
  assert.equal(await usage.locator('.usage-timeline-note').isVisible(), false);
});
test('skills agent options stay distinct and default is localized',async()=>{const b=await launch();try{const p=await b.newPage();await p.setContent(`<html data-laolao-mode="metre"><body><openclaw-skills-page><div class="content-header"><div class="page-sub">技能和 API 密钥。</div></div><select><option value="main">main (default)</option><option value="metre-a">Metre</option><option value="metre-b">Metre</option></select></openclaw-skills-page></body></html>`);await p.addStyleTag({content:src('laolao-skill-install.css')});await p.addScriptTag({content:src('laolao-skill-install.js')});assert.deepEqual(await p.locator('option').allTextContents(),['main （默认）','Metre · metre-a','Metre · metre-b']);assert.equal(await p.locator('.page-sub').isVisible(),false);}finally{await b.close()}});
test('a local skill without a ClawHub report is labeled 本地技能 instead of 不可用',async()=>{const b=await launch();try{const p=await b.newPage();await p.setContent(`<html data-laolao-mode="metre"><body><openclaw-skills-page><div class="content-header"><div class="page-sub">技能和 API 密钥。</div></div><span class="skill-badge">Unavailable</span><span class="skill-status">Unavailable</span></openclaw-skills-page></body></html>`);await p.addScriptTag({content:src('laolao-skill-install.js')});await p.waitForFunction(()=>document.querySelector('.skill-badge')?.textContent==='本地技能',null,{timeout:4000});assert.deepEqual(await p.locator('.skill-badge, .skill-status').allTextContents(),['本地技能','本地技能']);}finally{await b.close()}});
