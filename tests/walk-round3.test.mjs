import {nativeSkillsPage, populateSkills, localSkill} from './helpers/native-skills-page.mjs';
import {metrePage} from './helpers/metre-page.mjs';
import {test} from 'node:test'; import assert from 'node:assert/strict';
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

test('skills agent options stay distinct and default is localized', async t => {
  const page = await nativeSkillsPage(t, 'metre');
  await populateSkills(page, {agents:[{id:'main'}, {id:'metre-a', name:'Metre'}, {id:'metre-b', name:'Metre'}]});
  assert.deepEqual((await page.locator('select[name=skills-agent] option').allTextContents()).map(label => label.trim()), ['main （默认）','Metre · metre-a','Metre · metre-b']);
  assert.equal(await page.locator('openclaw-skills-page .page-sub').isVisible(), false);
});

test('a local skill without a ClawHub report is labeled 本地技能 instead of 不可用', async t => {
  const page = await nativeSkillsPage(t, 'metre');
  const entry = {...localSkill('local-no-report'), clawhub:{status:'linked', valid:true, slug:'local-no-report', installedVersion:'1.0', registry:'fixture'}};
  await populateSkills(page, {agents:[{id:'main'}], skills:[entry]});
  const row = page.locator('openclaw-skills-page .list-item').filter({hasText:'local-no-report'});
  assert.equal((await row.locator('.chip').innerText()).trim(), '本地技能');
  await row.getByRole('button', {name:'local-no-report'}).click();
  const detail = page.locator('openclaw-skills-page dialog[open] .callout .chip').first();
  assert.equal((await detail.innerText()).trim(), '本地技能');
});
