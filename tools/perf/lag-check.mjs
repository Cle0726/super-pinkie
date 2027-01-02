#!/usr/bin/env node
// 卡顿自测：把真的聊天页装起来，打开一个长对话，让它干几十步活、写一段长回复，再放着不动。
// 量的是「干了多少活」（重算了多少元素、重画了多少东西、闲着时还在跑什么），不是跑了几毫秒，
// 所以快电脑慢电脑结果差不多，分数不会忽高忽低。上限在 limits.json，规矩在 docs/NO-LAG.md。
//
//   node tools/perf/lag-check.mjs                     量当前工作区
//   node tools/perf/lag-check.mjs --core ../cle-core  换成本机编好的内核界面（dist/control-ui）
//   node tools/perf/lag-check.mjs --browser msedge    指定用本机的哪个浏览器（chrome、msedge）
//   node tools/perf/lag-check.mjs --json out.json     另存全部数字
//   node tools/perf/lag-check.mjs --report out.md     另存那张结果表
//
// 退出码：0 没变卡；1 量出变卡；2 没量成（缺浏览器、缺内核包、页面没打开），不算变卡。
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {installRealControlUi, REPO_ROOT, startRealUiServer} from '../../tests/visual/lib/real-harness.mjs';
import {loadPlaywright} from '../study-desk/harness.mjs';
import {installProbe, playChat} from './page-probe.mjs';
import {judge, report} from './verdict.mjs';

const option = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? '' : process.argv[at + 1] || ''; };
const SESSION = 'agent:main:dashboard:lag0001';
const TYPED = '帮我把这几个模块从头到尾讲一遍再动手改';
const TURNS = 40, WARM_STEPS = 50, STEPS = 15, PIECES = 60, IDLE_SECONDS = 5;

function history(turns) {
  const out = [], start = Date.now() - turns * 60_000;
  const text = (value) => [{type: 'text', text: value}];
  for (let i = 1; i <= turns; i += 1) {
    const at = start + i * 60_000;
    out.push({role: 'user', content: text(`第 ${i} 轮：看看这个模块还有什么问题，顺手整理一下。`), timestamp: at});
    out.push({role: 'assistant', content: [{type: 'thinking', thinking: `我先看第 ${i} 个模块的入口。`}, ...text('我先读一下代码。'),
      {type: 'toolCall', id: `old_read_${i}`, name: 'read', arguments: {path: `src/module-${i}.mjs`}}], stopReason: 'toolUse', timestamp: at + 1000});
    out.push({role: 'toolResult', toolCallId: `old_read_${i}`, toolName: 'read', timestamp: at + 2000,
      content: text(Array.from({length: 40}, (_, n) => `export const value${n} = compute(${n}, "module-${i}");`).join('\n'))});
    out.push({role: 'assistant', content: [{type: 'toolCall', id: `old_exec_${i}`, name: 'exec', arguments: {command: `node --test tests/module-${i}.test.mjs`}}], stopReason: 'toolUse', timestamp: at + 3000});
    out.push({role: 'toolResult', toolCallId: `old_exec_${i}`, toolName: 'exec', content: text('# pass 20\n# fail 0\n'.repeat(10)), timestamp: at + 4000});
    out.push({role: 'assistant', stopReason: 'stop', timestamp: at + 5000,
      content: text(`第 ${i} 轮看完了。\n\n## 结论\n\n- 入口没有问题\n- 我找到两处重复计算\n- 测试全部通过\n\n\`\`\`js\nfunction total(list) {\n  return list.reduce((sum, item) => sum + item.value, 0);\n}\n\`\`\`\n\n| 文件 | 行数 | 状态 |\n| --- | --- | --- |\n| module-${i}.mjs | 120 | 已整理 |\n| module-${i}.test.mjs | 40 | 通过 |\n\n下一步可以把重复计算挪到一个地方。`)});
  }
  return out;
}

function longReply(sections = 14) {
  const parts = [];
  for (let i = 1; i <= sections; i += 1) {
    parts.push(`## 第 ${i} 部分：模块整理`, `我看了第 ${i} 个模块。入口没有问题，但是里面有两处重复计算，建议挪到一个地方，顺手把测试补上。`,
      `**结论：**可以直接改，风险不大。改完以后跑一遍 \`node --test tests/module-${i}.test.mjs\` 就行。`,
      '- 先读入口文件\n- 再看调用它的地方\n- 最后改重复的那两段',
      '```js\nconst totals = new Map();\nfor (const item of list) {\n  totals.set(item.key, (totals.get(item.key) || 0) + item.value);\n}\n```');
    if (i % 3 === 0) parts.push('| 文件 | 行数 | 状态 |\n| --- | --- | --- |\n| entry.mjs | 120 | 已整理 |\n| entry.test.mjs | 40 | 通过 |');
  }
  return `${parts.join('\n\n')}\n\n以上就是全部。`;
}

// 用本机编好的内核界面，套上当前工作区的碧琪文件。摆法和正式包一样，安装脚本要看旁边的两个清单。
function installLocalCore(coreDir) {
  const core = path.resolve(coreDir), ui = path.join('dist', 'control-ui');
  if (!fs.existsSync(path.join(core, ui, 'index.html'))) throw new Error(`${path.join(core, ui)} 还没编出来：先在内核仓库跑 pnpm ui:build`);
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-lag-core-')), pack = path.join(runDir, 'openclaw');
  for (const part of ['package.json', 'pinkie-patches.json', ui]) fs.cpSync(path.join(core, part), path.join(pack, part), {recursive: true});
  const controlUiDir = path.join(pack, ui), python = process.platform === 'win32' ? 'python' : 'python3';
  execFileSync(python, [path.join(REPO_ROOT, 'tools/ui-parity/bundle.py'), 'install', '--root', REPO_ROOT, '--control-ui', controlUiDir], {stdio: 'pipe'});
  execFileSync(process.execPath, [path.join(REPO_ROOT, 'tools/assets/stamp.mjs'), '--root', REPO_ROOT, '--control-ui', controlUiDir], {stdio: 'pipe'});
  return {controlUiDir, runDir: undefined, cleanup: () => fs.rmSync(runDir, {recursive: true, force: true})};
}

async function launch() {
  const {chromium} = loadPlaywright();
  const args = ['--enable-precise-memory-info'];
  const wanted = option('browser');
  const channels = wanted ? [wanted] : ['', process.platform === 'win32' ? 'msedge' : 'chrome'];
  let failure;
  for (const channel of channels) {
    try { return await chromium.launch({headless: true, args, ...(channel ? {channel} : {})}); } catch (error) { failure = error; }
  }
  throw new Error(`没有能用的浏览器。装一个：npx playwright install chromium-headless-shell，或用 --browser chrome / msedge 指定本机的。\n${failure.message}`);
}

// 浏览器自己记的账：每次重算样式算了几个元素，每次排版动了几块，是不是被脚本逼着当场排版。
function readTrace(events) {
  const out = {styled: 0, styleRuns: 0, laidOut: 0, layouts: 0, forced: 0, forcedBy: new Map()};
  for (const event of events) {
    if (event.name === 'UpdateLayoutTree') { out.styleRuns += 1; out.styled += event.args?.elementCount || 0; }
    if (event.name !== 'UpdateLayoutTree' && event.name !== 'Layout') continue;
    if (event.name === 'Layout') { out.layouts += 1; out.laidOut += event.args?.beginData?.dirtyObjects || 0; }
    const frame = event.args?.beginData?.stackTrace?.[0];
    if (!frame) continue;
    out.forced += 1;
    const file = `${String(frame.url || '').split('?')[0].split('/').pop() || '页面自己'}:${frame.lineNumber}`;
    out.forcedBy.set(file, (out.forcedBy.get(file) || 0) + 1);
  }
  return {...out, forcedBy: [...out.forcedBy].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([from, n]) => ({from, n}))};
}

async function measure(page, cdp, during) {
  const events = [], keep = ({value}) => { for (const e of value) if (e.name === 'UpdateLayoutTree' || e.name === 'Layout') events.push(e); };
  await page.evaluate(() => window.__lagProbe.reset());
  cdp.on('Tracing.dataCollected', keep);
  await cdp.send('Tracing.start', {transferMode: 'ReportEvents', traceConfig: {includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack']}});
  const cpuBefore = await taskSeconds(cdp), started = Date.now();
  await during();
  const seconds = (Date.now() - started) / 1000, cpu = await taskSeconds(cdp) - cpuBefore;
  const page_ = await page.evaluate(() => window.__lagProbe.read());
  const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', keep);
  const trace = readTrace(events);
  return {...page_, ...trace, seconds, cpu, top: {...page_.top, forced: trace.forcedBy}};
}
const taskSeconds = async (cdp) => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value;

async function run(origin) {
  const began = Date.now();
  let browser;
  try {
    browser = await launch();
    const context = await browser.newContext({viewport: {width: 1265, height: 763}, deviceScaleFactor: 1.25, locale: 'zh-CN', reducedMotion: 'no-preference', serviceWorkers: 'block'});
    await context.addInitScript(installProbe);
    await context.addInitScript(({session, seed}) => {
      performance.setResourceTimingBufferSize(4000);
      localStorage.clear(); sessionStorage.clear();
      sessionStorage.setItem('laolao:startup-home-seen', '1');
      localStorage.setItem('laolao:active-mode', 'chat');
      localStorage.setItem('laolao.workspaceMode.v1', 'chat');
      localStorage.setItem('laolao:last-session:chat', session);
      localStorage.setItem('openclaw.i18n.locale', 'zh-CN');
      const gatewayUrl = location.origin.replace(/^http/, 'ws');
      const settings = JSON.stringify({gatewayUrl, token: 'lag-check', sessionKey: session, lastActiveSessionKey: session, themeMode: 'light', chatShowThinking: true, navCollapsed: false, navWidth: 238});
      localStorage.setItem('openclaw.control.settings.v1', settings);
      localStorage.setItem(`openclaw.control.settings.v1:${gatewayUrl}`, settings);
      localStorage.setItem(`openclaw.control.currentGateway.v1:${gatewayUrl}`, gatewayUrl);
      window.__fakeSeedHistory = seed;
    }, {session: SESSION, seed: history(TURNS)});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    const phases = {};

    phases.open = await measure(page, cdp, async () => {
      await page.goto(`${origin}/chat?harnessSession=active&session=${encodeURIComponent(SESSION)}`, {waitUntil: 'load', timeout: 90_000});
      await page.waitForFunction(() => !document.getElementById('laolao-splash') && document.querySelectorAll('.chat-thread .chat-group').length >= 2, null, {timeout: 60_000});
      await page.waitForTimeout(6000);
    });
    const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => ({name: e.name.split('?')[0].split('/').slice(3).join('/'), bytes: e.decodedBodySize || 0})));
    phases.open.files = loaded.length;
    phases.open.bytes = loaded.reduce((sum, e) => sum + e.bytes, 0);
    phases.open.biggest = loaded.sort((a, b) => b.bytes - a.bytes).slice(0, 12);
    phases.open.calls = await page.evaluate(() => {
      const out = {};
      for (const entry of window.__fake.log) if (entry.method) out[entry.method] = (out[entry.method] || 0) + 1;
      return out;
    });

    phases.idle = await measure(page, cdp, () => page.waitForTimeout(IDLE_SECONDS * 1000));

    const box = page.locator('.agent-chat__composer-combobox textarea').first();
    await box.click();
    phases.type = await measure(page, cdp, async () => { for (const char of TYPED) { await page.keyboard.insertText(char); await page.waitForTimeout(60); } });
    await page.evaluate(() => window.__fake.setTransport({autoCompleteNormal: false}));
    await box.press('Enter');
    await page.waitForFunction(() => window.__fake.state.deliveries.length > 0, null, {timeout: 30_000});
    await page.evaluate(() => { window.__lagRun = window.__fake.state.deliveries.at(-1).runId; });
    await page.mouse.move(2, 2);
    const reply = longReply(), play = (args) => page.evaluate(playChat, {reply, pieces: PIECES, minGap: 50, ...args});
    await play({part: 'start'});
    await play({part: 'steps', from: 1, steps: WARM_STEPS, brief: true});   // 先垫到 50 步：有些毛病过了 50 步才冒出来
    const plan = {keys: TYPED.length};
    phases.steps = await measure(page, cdp, async () => { plan.steps = await play({part: 'steps', from: WARM_STEPS + 1, steps: STEPS, minGap: 130}); });
    phases.reply = await measure(page, cdp, async () => { plan.pieces = await play({part: 'reply', minGap: 130}); });
    await play({part: 'end'});
    await page.waitForTimeout(5000);
    phases.after = await measure(page, cdp, () => page.waitForTimeout(IDLE_SECONDS * 1000));
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
      Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(1500);
    phases.hidden = await measure(page, cdp, () => page.waitForTimeout(IDLE_SECONDS * 1000));
    return {phases, plan, errors, seconds: Math.round((Date.now() - began) / 1000), browser: browser.version()};
  } finally {
    await browser?.close();
  }
}

// 超了就再量一遍，两遍都超的才算：偶尔撞上一次后台刷新，不冤枉人。
async function check() {
  const installed = option('core') ? installLocalCore(option('core')) : installRealControlUi({repoRoot: REPO_ROOT});
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, ports: [0], ...(installed.runDir ? {runDir: installed.runDir} : {})});
  try {
    const first = await run(server.origin), verdict = judge(first);
    if (!verdict.over.length) return {result: first, verdict};
    console.log(`${verdict.over.length} 项超了，再量一遍确认。`);
    const again = await run(server.origin), second = judge(again), both = new Set(verdict.over.map((row) => row.id));
    for (const row of second.rows) row.over &&= both.has(row.id);
    return {result: again, verdict: {rows: second.rows, over: second.rows.filter((row) => row.over)}};
  } finally {
    await server.close();
    installed.cleanup();
  }
}

try {
  const {result, verdict} = await check();
  if (option('json')) fs.writeFileSync(option('json'), JSON.stringify(result, null, 1));
  const text = report(result, verdict);
  if (option('report')) fs.writeFileSync(option('report'), text);
  console.log(`${text}\n用时 ${result.seconds} 秒，浏览器 ${result.browser}`);
  process.exitCode = verdict.over.length ? 1 : 0;
} catch (error) {
  console.error(`没量成，不算变卡：${error?.message || error}`);
  process.exitCode = 2;
}
