#!/usr/bin/env node
// #761 的 PR 截图脚本（照 tools/pr-shots/757-ui5-polish.mjs 的约定：走真实开发版页面，不手搭 HTML）：
// node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl。
// 拍外部引擎对话页（有数据态：一段进行中的对话、待批准卡、改动统计），走真实的 Metre 看板场景
// （metre-board，已经是 data-laolao-mode="metre" 且绑好会话），用 __laolaoSidebar.gwRequest 的
// pinkie.engines.* 系列接口换成外部引擎数据，让 laolao-metre-engine.js 自己挂出引擎台：
//   1) 整页——验证像素舞台图（真实背景画布）不再被引擎台的消息流 / 输入框盖字；
//   2) 运行条位置——验证记忆芯片跟着引擎台自己的输入框（.pk-eng-input），不跟已经隐藏的原生输入框；
//   3) 顶栏标题——验证读的是引擎线自己的真实标题，不是外层会话的「新会话」；页面结构是真实顶栏
//      （.dashboard-header 配真实的侧栏 / 面包屑布局），不会再冒出一条空白圆角条。
// 1024 / 820 × 日 / 夜，共 4 张。网关是假的（只在页面里回目录），不连网关、不碰用户会话。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const at = process.argv.indexOf('--out');
const out = path.resolve(at >= 0 ? process.argv[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const lines = [], engine = H.resolveRealEngine() || 'chromium';

function engineFixture() {
  const view = {
    sessionKey: 'agent:metre:dashboard:harness0001',
    pref: {engine: 'claudeAgent', model: 'claude-opus-5-5', level: 'full-access', threadId: 't761'},
    summary: {
      thread: {id: 't761', engine: 'claudeAgent', engineName: 'Claude Code', model: 'claude-opus-5-5', level: 'full-access', title: '梳理 K8 看板按钮契约测试'},
      status: 'waiting', activeRunId: 'r761', runStartedAt: new Date(Date.now() - 42_000).toISOString(), runCompletedAt: null,
      pending: [{requestId: 'q1', kind: 'approval'}],
      changes: [{file: 'ui/injections/laolao-metre-engine.css', additions: 3, deletions: 0, edits: 1}, {file: 'ui/injections/laolao-run-status.js', additions: 2, deletions: 1, edits: 1}],
      turnCount: 4,
      items: [
        {id: 'u1', kind: 'you', status: 'completed', text: '帮我把看板按钮的契约测试补上'},
        {id: 'r1', kind: 'reply', status: 'completed', text: '好，我先看一下现在的测试覆盖范围。'},
        {id: 'c1', kind: 'command', status: 'completed', command: 'node --test tests/code-health-ratchet.test.mjs', output: 'pass 23', exitCode: 0},
        {id: 'u2', kind: 'you', status: 'completed', text: '顺便把 ratchet 的例外也理一下'},
        {id: 'a1', kind: 'approval', status: 'pending', requestId: 'q1', requestKind: 'command', prompt: 'git add tools/health/exceptions.json', open: true, options: []},
      ],
    },
  };
  let sidebar;
  Object.defineProperty(window, '__laolaoSidebar', {configurable: true, get: () => sidebar, set(value) {
    sidebar = value;
    if (!value || typeof value.gwRequest !== 'function') return;
    const request = value.gwRequest.bind(value);
    value.gwRequest = (method, params, timeout) => {
      if (method === 'pinkie.engines.session') return Promise.resolve(view);
      if (method === 'pinkie.engines.catalog') return Promise.resolve({enabled: true, running: true, source: 'live', levels: [], engines: []});
      if (method === 'pinkie.engines.sessions') return Promise.resolve({sessions: {}});
      if (method === 'pinkie.run.status') return Promise.resolve({active: false});
      if (method === 'pinkie.plan.get') return Promise.resolve({plan: null});
      if (method === 'pinkie.metre.memory' && params?.action === 'stats') return Promise.resolve({count: 7, folder: 'ui-k8-board', name: 'Super Pinkie UI', byCategory: {overview: 2, structure: 1, commands: 1, conventions: 1, decisions: 1, preferences: 0, pitfalls: 1, people: 0, open: 0}});
      return request(method, params, timeout);
    };
  }});
}

async function shoot(page, name) {
  const file = name + '.png';
  const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
  lines.push({name, file, os: process.platform, browser: engine, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
}

const installed = H.installRealControlUi({repoRoot: root});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: root, runDir: installed.runDir});
const browser = await H.launchRealBrowser(engine);
let failure;
try {
  for (const width of [1024, 820]) for (const theme of ['day', 'night']) {
    let ctx;
    try {
      ctx = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript: engineFixture});
      const {page} = ctx;
      await page.setViewportSize({width, height: 820});
      await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
      await page.locator('.pk-eng-stage').waitFor({timeout: 15_000});
      await page.waitForFunction(() => document.documentElement.dataset.pkEngineTitle, null, {timeout: 10_000});
      // 运行条默认 1 秒一拍才第一次画：手动催一次。第一次 render() 里 pinkie:run-view 先派发，
      // 这时 .pk-run__body 还没建好（build() 在 dispatch 之后才跑），猫脚本的 mount() 接不到芯片；
      // 第二次 render() 时 bar 已经在，mount() 成功挂上芯片，但这一轮记忆条数在第一次就已经取过
      // （laolao-metre-cat.js 的 d.key !== memoryFor 这条门槛已经关上），芯片还是空的。
      // 照 laolao-metre-cat.js 自己监听的 pinkie:gateway-event（metre_memory 工具用完）补一次真实触发，
      // 这条路径不看门槛、直接重新读条数，芯片才画上数字——和真实「引擎用过记忆工具」时同一条路径。
      await page.evaluate(() => window.__pinkieRunStatus?.render?.(true));
      await page.evaluate(() => window.__pinkieRunStatus?.render?.(true));
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {payload: {stream: 'tool', data: {phase: 'result', name: 'metre_memory'}}}})));
      await page.locator('.pk-metre-mem').waitFor({timeout: 10_000});
      await page.waitForFunction(() => document.querySelector('.pk-metre-mem')?.textContent?.includes('7'), null, {timeout: 10_000});
      await page.mouse.move(0, 0);
      await page.waitForTimeout(400);
      await shoot(page, `761-${width}-${theme}`);
    } catch (error) { failure ||= error; }
    finally { await ctx?.context.close(); }
  }
} finally {
  await browser.close(); await server.close(); installed.cleanup();
  fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
  console.log(`pr-shots #761: ${lines.length} 张 → ${out}`);
}
if (failure) throw failure;
if (lines.length !== 4) { console.error('expected 4 shots'); process.exit(1); }
