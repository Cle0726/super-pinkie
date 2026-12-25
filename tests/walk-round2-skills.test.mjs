import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {mountControlStyles} from './helpers/control-ui-native.mjs';

test('skills native copy and registry are fixed in every mode, including rerenders', async () => {
 const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
 try {
  const page = await browser.newPage();
  await page.setContent(`<html data-laolao-mode="project"><body><openclaw-skills-page><section class="pk-skill-install">从 GitHub 安装</section><section class="card"><div class="row"><div class="card-sub">Installed skills and their status.</div></div><div class="agent-tabs"><button>All</button><button>Ready</button><button>Needs Setup</button><button>Disabled</button></div><select><option>unrestricted (default)</option></select><input name="skills-filter" placeholder="Filter installed skills"><div class="filters"><span class="muted">12<!--lit--> shown</span></div><div id="registry"><div>ClawHub</div><input name="clawhub-search" placeholder="Search ClawHub skills…"><div>Search and install skills from the registry</div></div><div>Not connected to gateway.</div><div title="OpenClaw skill" aria-label="ClawHub">OpenClaw</div></section></openclaw-skills-page></body></html>`);
  await mountControlStyles(page);
  await page.evaluate(() => { window.Pinkie = {domWatch: {poll: (fn, ms) => setInterval(fn, ms)}}; });
  await page.addScriptTag({content:fs.readFileSync('ui/injections/laolao-skill-install.js','utf8')});
  for (const mode of ['project','metre','chat']) {
   await page.locator('html').evaluate((e,m)=>e.dataset.laolaoMode=m,mode);
   await page.waitForFunction(()=>document.querySelector('openclaw-skills-page').innerText.includes('待配置'),null,{timeout:4000});
   const text=await page.locator('openclaw-skills-page').innerText();
   for (const s of ['全部','可用','待配置','已停用','不限（默认）','显示 12 个','未连接网关','从 GitHub 安装']) assert.ok(text.includes(s),s);
   assert.equal(await page.locator('[name=skills-filter]').getAttribute('placeholder'),'筛选已装技能');
   assert.equal(await page.locator('.card-sub').isVisible(),false);
   assert.equal(await page.locator('#registry').isVisible(),false);
   assert.equal(await page.locator('.pk-skill-install').isVisible(),true);
   const exposed=await page.locator('openclaw-skills-page').evaluate(e=>[...e.querySelectorAll('[title],[aria-label],[placeholder]')].flatMap(x=>['title','aria-label','placeholder'].map(a=>x.getAttribute(a)||'')).join(' '));
   assert.doesNotMatch(text+' '+exposed,/ClawHub|OpenClaw/i);
  }
  await page.locator('.agent-tabs button').first().evaluate(e=>e.textContent='All');
  await page.waitForFunction(()=>document.querySelector('.agent-tabs button').textContent==='全部',null,{timeout:4000});
 } finally {await browser.close();}
});
