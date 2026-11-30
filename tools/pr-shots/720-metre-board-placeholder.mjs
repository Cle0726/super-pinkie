#!/usr/bin/env node
// #720（feat/k8-4-metre-board-frontend，K8-4 前端去假示例）PR 截图，走 .github/workflows/pr-shots.yml 在 CI 上拍，本机不开浏览器。
// 约定同 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + 追加 <目录>/shots.jsonl，另写 report.json。
// 真正的骨架/数据层脚本（ui/injections/laolao-metre-board.js + laolao-metre-board-data.js），接到一个合成页面上，
// 只换 window.__laolaoSidebar.gwRequest 这一处——同 tests/metre-board-placeholder-e2e.test.mjs 的手法。
// 三态 × 1440 / 820 × 日 / 夜：
//   没有会话（页面不带 session 参数）、正在读取（gwRequest 挂起不回）、有数据（真实视图，验证「此刻」不重复「等你」卡数字）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});

const file = (name) => fileURLToPath(new URL('../../ui/injections/' + name, import.meta.url));
const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const HEIGHT = 900;
const PORT = 30125;

const lines = [], report = [];

async function newTab(browser, width, night) {
  const tab = await browser.newPage({viewport: {width, height: HEIGHT}, colorScheme: night ? 'dark' : 'light'});
  await tab.route(`http://127.0.0.1:${PORT}/**`, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''}><body style="margin:0">
<div class="shell" style="display:flex;height:100vh"><aside class="sidebar shell-nav" style="width:260px;flex:none"></aside>
<main style="flex:1;display:flex;flex-direction:column"><div class="chat-thread" style="flex:1"></div><div class="agent-chat__input" style="height:90px"></div></main></div></body></html>`,
  }));
  return tab;
}
const loadAssets = async (tab) => {
  for (const css of ['laolao-metre-board.css', 'laolao-metre-skin.css']) await tab.addStyleTag({path: file(css)});
  await Promise.all(['laolao-metre-board.js', 'laolao-metre-board-data.js'].map((js) => tab.addScriptTag({path: file(js)})));
};
const openBoard = (tab) => tab.evaluate(() => window.__pinkieMetreBoard.open());

// 「有数据」态用的假视图：两条声部（一条在跑、一条分身里带一条没动静）、一条计划、三条等你（数字只在卡标题出现一次）。
function liveView() {
  const now = Date.now();
  return {
    ok: true, at: now,
    overview: {state: '在跑（2）', running: 2, limit: 8, returned: 1, failed: 0, parentRunning: true},
    plan: {title: 'K8-4 总谱去假示例', items: [
      {text: '骨架去掉九张 SAMPLE 卡', status: 'done'},
      {text: '数据层收敛「此刻」文案', status: 'active'},
      {text: '出截图交协调者点头', status: 'pending'},
    ]},
    sessions: [
      {key: 'agent:metre:dashboard:720shots', title: '总谱去假示例', role: 'coordinator', model: 'claude-sonnet-5-5',
        status: 'running', state: 'run', statusText: '在跑', startedAt: now - 18 * 60_000, lastActiveAt: now - 5_000,
        doing: '核对三态截图', usage: {input: 41_000, output: 9_200},
        spans: [{from: now - 18 * 60_000, to: now, kind: 'run'}]},
      {key: 'agent:metre:subagent:720kid1', title: '分身：跑截图脚本', role: '截图', model: 'claude-haiku-5-5',
        status: 'running', state: 'wait', statusText: '等着', startedAt: now - 95_000, lastActiveAt: now - 92_000,
        spans: [{from: now - 95_000, to: now, kind: 'wait'}]},
    ],
    pending: [
      {id: 'p1', title: 'Metre', kind: 'ask_user', text: '截图范围是只拍总谱，还是连侧栏入口也拍？', askedAt: now - 30_000},
      {id: 'p2', title: 'Metre', kind: 'confirm', text: 'baseline.json 的这条例外可以就按 541→543 合了吗？', askedAt: now - 20_000},
      {id: 'p3', title: 'Metre', kind: 'ask_user', text: '要不要顺手把 pr-shots 的 run 号写回 ui.md？', askedAt: now - 10_000},
    ],
    timeline: [
      {at: now - 18 * 60_000, kind: 'dispatch', text: '分谱：去掉九张 SAMPLE 卡'},
      {at: now - 95_000, kind: 'dispatch', text: '分谱：跑截图脚本'},
      {at: now - 20_000, kind: 'message', text: '等协调者点头例外条目'},
    ],
    changes: [{title: '总谱去假示例', files: [
      {path: 'ui/injections/laolao-metre-board.js', added: 20, removed: 96},
      {path: 'ui/injections/laolao-metre-board-data.js', added: 24, removed: 2},
    ]}],
    runtime: {},
    raw: [],
  };
}

async function shoot(tab, name) {
  const fileName = `${name}.png`;
  const buf = await tab.screenshot({path: path.join(out, fileName)});
  lines.push({name, file: fileName, os: process.platform, browser: engine, width: tab.viewportSize().width, height: HEIGHT,
    bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
}

const browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: 'chrome'} : {})});
try {
  for (const night of [false, true]) {
    const theme = night ? 'night' : 'day';
    for (const width of [1440, 820]) {
      // ---- 没有会话：页面不带 session 参数，直接开总控台 ----
      {
        const tab = await newTab(browser, width, night);
        const name = `720-no-session-${width}-${theme}`;
        try {
          await tab.evaluate(() => { window.__laolaoSidebar = {gwRequest: async () => ({ok: true, items: []})}; });
          await tab.goto(`http://127.0.0.1:${PORT}/chat`);
          await loadAssets(tab);
          await openBoard(tab);
          await tab.waitForFunction(() => document.querySelector('[data-metre-stat="state"]')?.textContent === '还没起拍', null, {timeout: 15_000});
          await tab.waitForTimeout(200);
          await shoot(tab, name);
          report.push({state: 'no-session', theme, width,
            stat: await tab.evaluate(() => document.querySelector('[data-metre-stat="state"]')?.textContent)});
        } catch (error) {
          try { await shoot(tab, `${name}-error`); } catch {}
          report.push({state: 'no-session', theme, width, error: error.message});
        } finally {
          await tab.close();
        }
      }
      // ---- 正在读取：会话在，但 gwRequest 挂起不回 ----
      {
        const tab = await newTab(browser, width, night);
        const name = `720-loading-${width}-${theme}`;
        try {
          await tab.evaluate(() => { window.__laolaoSidebar = {gwRequest: () => new Promise(() => {})}; });
          await tab.goto(`http://127.0.0.1:${PORT}/chat?session=agent:metre:720shots`);
          await loadAssets(tab);
          await openBoard(tab);
          await tab.waitForFunction(() => document.querySelector('[data-metre-stat="state"]')?.textContent === '正在读取', null, {timeout: 15_000});
          await tab.waitForTimeout(200);
          await shoot(tab, name);
          report.push({state: 'loading', theme, width,
            stat: await tab.evaluate(() => document.querySelector('[data-metre-stat="state"]')?.textContent)});
        } catch (error) {
          try { await shoot(tab, `${name}-error`); } catch {}
          report.push({state: 'loading', theme, width, error: error.message});
        } finally {
          await tab.close();
        }
      }
      // ---- 有数据：真实视图，核对「此刻」不重复「等你」卡数字 ----
      {
        const tab = await newTab(browser, width, night);
        const name = `720-live-${width}-${theme}`;
        try {
          await tab.goto(`http://127.0.0.1:${PORT}/chat?session=agent:metre:720shots`);
          await tab.evaluate((view) => {
            window.__laolaoSidebar = {gwRequest: async (method) => {
              if (method === 'pinkie.metre.memory') return {ok: true, items: []};
              if (method === 'pinkie.fs.stat') return {stats: []};
              if (method === 'pinkie.metre.board') return view;
              return {ok: true};
            }};
          }, liveView());
          await loadAssets(tab);
          await openBoard(tab);
          await tab.waitForFunction(() => document.getElementById('pk-metre-board-pending')?.dataset.metreState === 'live', null, {timeout: 15_000});
          await tab.waitForTimeout(300);
          const stat = await tab.evaluate(() => document.querySelector('[data-metre-stat="state"]')?.textContent);
          const pendingBadge = await tab.evaluate(() => document.querySelector('#pk-metre-board-pending .pk-mb-count')?.textContent);
          await shoot(tab, name);
          report.push({state: 'live', theme, width, stat, pendingBadge,
            statRepeatsPendingCount: Boolean(pendingBadge) && stat?.includes(pendingBadge)});
        } catch (error) {
          try { await shoot(tab, `${name}-error`); } catch {}
          report.push({state: 'live', theme, width, error: error.message});
        } finally {
          await tab.close();
        }
      }
    }
  }
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const r of report) if (r.error) console.log(`pr-shots: ${r.state} ${r.theme} ${r.width} 出错：${r.error}`);
for (const r of report) if (r.statRepeatsPendingCount) console.log(`pr-shots: ${r.state} ${r.theme} ${r.width} 警告：「此刻」文案似乎重复了等你卡的数字（stat=${r.stat}, pendingBadge=${r.pendingBadge}）`);
