#!/usr/bin/env node
// 隔离的真实控制台：侧栏、含失败行的总谱、原生用量页，夜间两种宽度。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const at = process.argv.indexOf('--out');
const out = path.resolve(at >= 0 ? process.argv[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive:true});
const lines = [], report = [], engine = H.resolveRealEngine() || 'chromium';
const source = fs.readFileSync(path.join(root, 'tools/pr-shots/b85-metre-hidpi.mjs'), 'utf8');
const marker = 'const initScript = new Function(`';
const start = source.indexOf(marker) + marker.length, end = source.indexOf('`);\n\nconst installed', start);
if (start < marker.length || end < 0) throw Error('无法读取隔离用量夹具');
const usageSource = source.slice(start, end).replace('${JSON.stringify(NAMES)}', JSON.stringify(['README.md', 'package.json', 'src/app.js']))
  .replace("'sessions.usage': (p) => USAGE(p).result,", "'sessions.usage': (p) => { const r = USAGE(p).result; r.totals = zeroT(); return r; },");
const usageFixture = new Function(usageSource);
function boardFixture() {
  let sidebar;
  Object.defineProperty(window, '__laolaoSidebar', {configurable:true, get:() => sidebar, set(value) {
    sidebar = value;
    if (!value || typeof value.gwRequest !== 'function') return;
    const request = value.gwRequest.bind(value);
    value.gwRequest = (method, params, timeout) => {
      if (method === 'sessions.list') return Promise.resolve({sessions: [
        {key:'agent:project:shot-failed', label:'失败的项目会话', status:'error', lastRunError:'failed', lastMessagePreview:'Agent failed before reply: All models failed', updatedAt:Date.now()-8*86400000},
        {key:'agent:project:shot-internal', label:'另一个项目会话', lastMessagePreview:'[System] Your previous turn was interrupted', updatedAt:Date.now()-9*86400000},
      ]});
      if (method === 'exec.approval.list' || method === 'plugin.approval.list') return Promise.resolve({approvals:[]});
      return request(method, params, timeout);
    };
  }});
}
async function shoot(page, name) {
  const file = name + '.png', buf = await page.screenshot({path:path.join(out,file), animations:'disabled', caret:'hide'});
  lines.push({name,file,os:process.platform,browser:engine,width:buf.readUInt32BE(16),height:buf.readUInt32BE(20),bytes:buf.length,sha256:crypto.createHash('sha256').update(buf).digest('hex')});
}
const installed = H.installRealControlUi({repoRoot:root});
const server = await H.startRealUiServer({controlUiDir:installed.controlUiDir,repoRoot:root,runDir:installed.runDir});
const browser = await H.launchRealBrowser(engine);
let failure;
try {
  for (const width of [1440,820]) {
    let ctx;
    try {
      ctx = await H.openRealScenePage(browser, server.origin, 'metre-board', 'night', {initScript:boardFixture});
      const {page, pageErrors} = ctx;
      await page.setViewportSize({width,height:900});
      await page.evaluate(() => window.__pinkieMetreBoard.close());
      await page.waitForSelector('aside.sidebar .sidebar-recent-session:visible', {timeout:15000});
      if (width < 1100) {
        await page.locator('button[aria-label="展开侧边栏"]:visible, button[aria-label="打开侧边栏"]:visible').first().click();
        await page.waitForFunction(() => document.querySelector('aside.sidebar')?.getBoundingClientRect().left >= 0, null, {timeout:5000});
      }
      // 两种原生 awayRow 结构：错误行原来没有时间节点，普通行已有时间节点；交给真实侧栏装饰器处理。
      await page.evaluate(() => {
        const groups = document.querySelector('#laolao-session-manager .laolao-managed-groups');
        if (!groups || !window.PinkieMetreList) throw Error('侧栏未就绪');
        const fixture = document.createElement('div');
        fixture.className = 'laolao-group';
        fixture.innerHTML = '<div class="laolao-group__list"><div class="pinkie-session-date">派发会话（截图夹具）</div>' +
          '<div class="sidebar-recent-session session-row-host pinkie-session-part" data-session-key="shot1"><a class="sidebar-recent-session__link"><span class="sidebar-recent-session__name">出错的派发会话</span></a><span class="session-row-aside"><span class="pinkie-session-origin pinkie-session-part__mode">项目</span><span class="laolao-row-actions"></span></span></div>' +
          '<div class="sidebar-recent-session session-row-host pinkie-session-part" data-session-key="shot2"><a class="sidebar-recent-session__link"><span class="sidebar-recent-session__name">完成的派发会话</span></a><span class="session-row-aside"><span class="pinkie-session-origin pinkie-session-part__mode">项目</span><time class="pinkie-session-time"></time><span class="laolao-row-actions"></span></span></div></div>';
        groups.prepend(fixture);
        window.PinkieMetreList.decorate(fixture, [{key:'shot1',status:'error',updatedAt:Date.now()-8*86400000},{key:'shot2',updatedAt:Date.now()-9*86400000}], {});
      });
      await shoot(page, `757-sidebar-night-${width}`);
      await page.evaluate(() => window.__pinkieMetreBoard.open('all'));
      await page.waitForFunction(() => document.querySelector('.pk-sb-metre')?.textContent.includes('模型回复失败'), null, {timeout:15000});
      await page.locator('.pk-sb-metre').scrollIntoViewIfNeeded();
      await shoot(page, `757-ensemble-night-${width}`);
      report.push({width,scene:'board',pageErrors});
    } catch (error) { failure ||= error; report.push({width,scene:'board',error:String(error)}); }
    finally { await ctx?.context.close(); }
    try {
      ctx = await H.openRealScenePage(browser, server.origin, 'metre-board', 'night', {initScript:usageFixture});
      const {page,pageErrors} = ctx;
      await page.setViewportSize({width,height:900});
      await page.evaluate(() => { window.__pinkieMetreBoard.close(); const shell = document.querySelector('openclaw-app-shell'); const nav = [shell,shell?.context].find(x => typeof x?.navigate === 'function'); if (!nav) throw Error('原生路由不可用'); nav.navigate('usage'); });
      await page.waitForSelector('openclaw-usage-page .usage-summary-card', {timeout:20000});
      await shoot(page, `757-usage-night-${width}`);
      report.push({width,scene:'usage',pageErrors});
    } catch (error) { failure ||= error; report.push({width,scene:'usage',error:String(error)}); }
    finally { await ctx?.context.close(); }
  }
} finally {
  await browser.close(); await server.close(); installed.cleanup();
  fs.writeFileSync(path.join(out,'shots.jsonl'),lines.map(x => JSON.stringify(x)+'\n').join(''));
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
}
if (failure) throw failure;
