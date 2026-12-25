import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeSkillsPage, populateSkills, localSkill} from './helpers/native-skills-page.mjs';

test('skills native copy and registry are fixed in every mode, including rerenders', async t => {
  for (const mode of ['project','metre','chat']) {
    const page = await nativeSkillsPage(t, mode);
    const route = page.locator('openclaw-skills-page');
    await route.evaluate(async el => { el.routeData = {connected:false, agentsList:{agents:[]}, selectedAgentId:null, report:null, error:null}; await el.updateComplete; });
    assert.ok((await route.innerText()).includes('未连接网关'));
    await populateSkills(page, {agents:[{id:'unrestricted'}], skills:Array.from({length:12}, (_, i) => localSkill('demo-' + i)), connected:false});
    const text = await route.innerText();
    for (const label of ['全部','可用','待配置','已停用','显示 12 个','从 GitHub 安装']) assert.ok(text.includes(label), label);
    // WebKit doesn't include the selected option of a native select in ancestor innerText.
    const agentSelect = route.locator('select[name=skills-agent]');
    assert.ok(await agentSelect.isVisible());
    assert.equal(await agentSelect.evaluate(select => select.selectedOptions[0]?.label.trim()), '不限（默认）');
    assert.equal(await route.locator('[name=skills-filter]').getAttribute('placeholder'), '筛选已装技能');
    assert.equal(await route.locator('.card-sub').first().isVisible(), false);
    assert.equal(await route.locator('[name=clawhub-search]').isVisible(), false);
    assert.equal(await route.locator('.pk-skill-install').isVisible(), true);
    await route.evaluate(el => {
      const extra = document.createElement('button');
      extra.id = 'late-registry';
      extra.title = 'OpenClaw skill';
      extra.setAttribute('aria-label','ClawHub');
      extra.textContent = 'OpenClaw';
      el.append(extra);
      const tab = el.querySelector('.agent-tabs button');
      tab.firstChild.after(document.createTextNode('All'));
    });
    await page.waitForFunction(() => document.querySelector('#late-registry')?.getAttribute('aria-label') === '技能库' &&
      !document.querySelector('.agent-tabs button')?.textContent.includes('All'), null, {timeout:3200});
    const exposed = await route.evaluate(el => [...el.querySelectorAll('[title],[aria-label],[placeholder]')]
      .flatMap(n => ['title','aria-label','placeholder'].map(k => n.getAttribute(k) || '')).join(' '));
    assert.doesNotMatch((await route.innerText()) + ' ' + exposed, /ClawHub|OpenClaw/i);
    await page.close();
  }
});
