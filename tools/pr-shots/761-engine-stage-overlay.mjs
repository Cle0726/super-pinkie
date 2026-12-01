#!/usr/bin/env node
// #761 的 PR 截图脚本（照 tools/pr-shots/127-engine-upstream.mjs 的约定）：
// node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl。
// 拍外部引擎对话页（有数据态：一段进行中的对话、待批准卡、改动统计）：
//   1) 整页——验证像素舞台图不再透过引擎台压住输入框和消息字（.pk-eng-stage 自带不透明底）；
//   2) 运行条位置——验证记忆芯片跟着引擎台自己的输入框（.pk-eng-input），不跟已经隐藏的原生输入框；
//   3) 顶栏标题——验证读的是引擎线自己的真实标题，不是外层会话的「新会话」。
// 1024 / 820 × 日 / 夜，共 4 张。页面是真的 Metre 皮肤、像素舞台背景、运行条、记忆芯片、引擎台样式和脚本；
// 网关是假的（只在页面里回目录），不连网关、不碰用户会话。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});

const read = (name) => fs.readFileSync(fileURLToPath(new URL('../../ui/injections/' + name, import.meta.url)), 'utf8');
const skinCss = read('laolao-metre-skin.css');
const backdropCss = read('laolao-metre-backdrop.css');
const runCss = read('laolao-run-status.css');
const catCss = read('laolao-metre-cat.css');
const engineCss = read('laolao-metre-engine.css');
const domWatchJs = read('laolao-dom-watch.js');
const catFramesJs = read('laolao-metre-cat-frames.js');
const catJs = read('laolao-metre-cat.js');
const runJs = read('laolao-run-status.js');
const homeJs = read('laolao-metre-home.js');
const engineJs = read('laolao-metre-engine.js');
const backdropJs = read('laolao-metre-backdrop.js');

const page = (night) => `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''} lang="zh-CN"><head>
<style>${skinCss}</style><style>${backdropCss}</style><style>${runCss}</style><style>${catCss}</style><style>${engineCss}</style>
<style>html,body{margin:0;height:100%}.content{height:100%;display:flex;flex-direction:column}.chat-main{position:relative;flex:1;overflow:hidden}</style>
</head><body>
<aside class="sidebar"><div id="laolao-session-manager">
  <div class="sidebar-recent-session session-row-host sidebar-recent-session--active" data-session-key="agent:metre:shots761">
    <a class="sidebar-recent-session__link"><span class="sidebar-recent-session__name"></span></a>
  </div>
</div></aside>
<main class="content content--chat">
<header class="dashboard-header"></header>
<div class="chat-main"><div class="chat-thread">native</div>
<div class="agent-chat__composer-combobox"></div>
<div class="agent-chat__input"></div>
<div class="agent-chat__composer-controls"><div class="pinkie-chip pinkie-baton"></div></div></div>
</main></body></html>`;

function mockGateway() {
  const view = {
    sessionKey: 'agent:metre:shots761', pref: {engine: 'claudeAgent', model: 'claude-opus-5-5', level: 'full-access', threadId: 't761'},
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
  window.__laolaoToast = () => {};
  window.__laolaoSidebar = {gwRequest: async (method, params) => {
    if (method === 'pinkie.engines.session') return view;
    if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, source: 'live', levels: [], engines: []};
    if (method === 'pinkie.engines.sessions') return {sessions: {}};
    if (method === 'pinkie.run.status') return {active: false};
    if (method === 'pinkie.plan.get') return {plan: null};
    if (method === 'pinkie.metre.memory' && params.action === 'stats') return {count: 7, folder: 'ui-k8-board', name: 'Super Pinkie UI', byCategory: {overview: 2, structure: 1, commands: 1, conventions: 1, decisions: 1, preferences: 0, pitfalls: 1, people: 0, open: 0}};
    return {};
  }};
}

const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const channel = process.env.PINKIE_UI_CHANNEL;
const browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' && channel ? {channel} : {})});
const lines = [];
const ORIGIN = 'http://127.0.0.1:30117';
try {
  for (const width of [1024, 820]) for (const night of [false, true]) {
    const height = 820, tag = `${width}-${night ? 'night' : 'day'}`;
    const ctx = await browser.newContext({viewport: {width, height}, colorScheme: night ? 'dark' : 'light', locale: 'zh-CN'});
    const tab = await ctx.newPage();
    try {
      await tab.route(ORIGIN + '/**', (route) => route.fulfill({contentType: 'text/html', body: page(night)}));
      await tab.goto(ORIGIN + '/chat?session=agent%3Ametre%3Ashots761');
      await tab.evaluate(mockGateway);
      await tab.addScriptTag({content: domWatchJs});
      await tab.addScriptTag({content: catFramesJs});
      await tab.addScriptTag({content: catJs});
      await tab.addScriptTag({content: runJs});
      await tab.addScriptTag({content: homeJs});
      await tab.addScriptTag({content: backdropJs});
      await tab.addScriptTag({content: engineJs});
      await tab.locator('.pk-eng-stage').waitFor({timeout: 15_000});
      await tab.waitForFunction(() => document.documentElement.dataset.pkEngineTitle, null, {timeout: 10_000});
      // 运行条默认 1 秒一拍才第一次画：手动催一次。第一次 render() 里 pinkie:run-view 先派发，
      // 这时 .pk-run__body 还没建好（build() 在 dispatch 之后才跑），猫脚本的 mount() 接不到芯片；
      // 第二次 render() 时 bar 已经在，mount() 成功挂上芯片，但这一轮记忆条数在第一次就已经取过
      // （laolao-metre-cat.js 的 d.key !== memoryFor 这条门槛已经关上），芯片还是空的。
      // 照 laolao-metre-cat.js 自己监听的 pinkie:gateway-event（metre_memory 工具用完）补一次真实触发，
      // 这条路径不看门槛、直接重新读条数，芯片才画上数字——和真实「引擎用过记忆工具」时同一条路径。
      await tab.evaluate(() => window.__pinkieRunStatus?.render?.(true));
      await tab.evaluate(() => window.__pinkieRunStatus?.render?.(true));
      await tab.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {payload: {stream: 'tool', data: {phase: 'result', name: 'metre_memory'}}}})));
      await tab.locator('.pk-metre-mem').waitFor({timeout: 10_000});
      await tab.waitForFunction(() => document.querySelector('.pk-metre-mem')?.textContent?.includes('7'), null, {timeout: 10_000});
      await tab.mouse.move(0, 0);
      await tab.waitForTimeout(400);
      const name = `761-${tag}`, file = name + '.png';
      const buf = await tab.screenshot({path: path.join(out, file)});
      lines.push({name, file, os: process.platform, browser: engine, width, height, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots #761: ${lines.length} 张 → ${out}`);
if (lines.length !== 4) { console.error('expected 4 shots'); process.exit(1); }
