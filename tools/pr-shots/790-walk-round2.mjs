#!/usr/bin/env node
// PR #790: real isolated pages, 1440/820, day/night; no installed App or real gateway.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive:true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir:installed.controlUiDir, repoRoot, runDir:installed.runDir});
const browser = await H.launchRealBrowser(), lines = [], report = [];
try {
 for (const kind of ['usage','skills']) for (const theme of ['day','night']) for (const width of [1440,820]) {
  const scene = kind === 'usage' ? 'metre-board' : 'home-project', height = 900;
  const {context,page,pageErrors,meta} = await H.openRealScenePage(browser,server.origin,scene,theme);
  try {
   await page.setViewportSize({width,height});
   await page.goto(`${server.origin}/${kind}?harnessSession=active&session=${encodeURIComponent(meta.sessionKey)}`, {waitUntil:'load',timeout:60000});
   const selector = `openclaw-${kind}-page`;
   await page.waitForSelector(selector, {timeout:30000});
   if (kind === 'skills') {
    await page.waitForSelector('.pk-skill-install', {timeout:30000});
    // Route data is a local, deterministic skills.status fixture; native UI renders the list.
    await page.evaluate(() => {
     const el = document.querySelector('openclaw-skills-page');
     const item = (name,description) => ({name,description,skillKey:name,source:'openclaw-workspace',filePath:`/workspace/skills/${name}/SKILL.md`,baseDir:`/workspace/skills/${name}`,emoji:'',eligible:true,disabled:false,blockedByAllowlist:false,requirements:{bins:[],anyBins:[],env:[],config:[],os:[]},missing:{bins:[],anyBins:[],env:[],config:[],os:[]},install:[]});
     el.routeData = {connected:true,agentsList:{agents:[]},selectedAgentId:null,error:null,report:{workspaceDir:'/workspace',managedSkillsDir:'/skills',skills:[item('document-review','Review documents'),item('code-review','Review code')]}};
    });
    await page.waitForFunction(() => document.querySelector('openclaw-skills-page')?.innerText.includes('document-review'),null,{timeout:15000});
   } else {
    await page.waitForFunction(() => document.documentElement.dataset.laolaoMode === 'metre' && !!document.querySelector('.usage-empty-state'),null,{timeout:30000});
   }
   await page.waitForTimeout(1800);
   const info = await page.evaluate((s) => ({mode:document.documentElement.dataset.laolaoMode,text:document.querySelector(s)?.innerText?.slice(0,700)}),selector);
   const name=`790-walk-round2-${kind}-${theme}-${width}`, file=`${name}.png`;
   const buf=await page.screenshot({path:path.join(out,file),animations:'disabled',caret:'hide'});
   lines.push({name,file,os:process.platform,browser:H.resolveRealEngine() || 'chromium',width,height,bytes:buf.length,sha256:crypto.createHash('sha256').update(buf).digest('hex')});
   report.push({kind,theme,width,...info,errors:pageErrors.map(e=>String(e.message || e))});
  } finally {await context.close();}
 }
} finally {
 await browser.close(); await server.close(); installed.cleanup();
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
 fs.appendFileSync(path.join(out,'shots.jsonl'),lines.map(x=>JSON.stringify(x)+'\n').join(''));
}
if (lines.length !== 8) throw new Error(`expected 8 screenshots, got ${lines.length}`);
console.log(`pr-shots: ${lines.length} -> ${out}`);