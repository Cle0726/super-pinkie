#!/usr/bin/env node
// 读图小框（PLAN 2.9）在一轮「运行中」的真页面截图，给 PR 截图工作流（.github/workflows/pr-shots.yml）用。
// 约定照 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl，另写 report.json。
// 一轮里两步：read 一张工作区图片、image 工具看一张聊天附件（media://inbound/…），看完停在运行中拍，
// 点开那一组再拍，收尾后再拍。页面是真的（real-harness + 假网关），记录和取图走真的 ToolTraceStore；
// before 一格换成目标分支（main）的 tool-trace.mjs，并配套加载当时的命令行样式。
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2);
const duet = args.includes('--duet');
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const cacheDir = process.env.PINKIE_CORE_CACHE_DIR || path.join(os.tmpdir(), 'pinkie-core-cache');
if (!process.env.PINKIE_CLE_CORE_TARBALL) execFileSync(process.execPath, [path.join(repoRoot, 'tools/core/manifest.mjs'), 'fetch-cle', '--cache-dir', cacheDir], {stdio: 'inherit'});

const installed = H.installRealControlUi({repoRoot});
const stateDir = path.join(installed.runDir, 'home', '.openclaw');
process.env.OPENCLAW_STATE_DIR = stateDir;
const workspace = path.join(stateDir, 'workspace');
fs.mkdirSync(path.join(workspace, 'shots'), {recursive: true});
fs.mkdirSync(path.join(stateDir, 'media', 'inbound'), {recursive: true});
const readImage = path.join(workspace, 'shots', '首页截图.png');
fs.copyFileSync(path.join(repoRoot, 'ui/assets/laolao-mode-thinking-hd.png'), readImage);
fs.copyFileSync(path.join(repoRoot, 'ui/assets/laolao-party-princess.png'), path.join(stateDir, 'media', 'inbound', '聊天附件.png'));

/** main 分支上的旧服务端记录模块（拿不到就只拍现在这一版）。 */
function beforeModule() {
  try {
    const source = execFileSync('git', ['show', 'origin/main:services/mode-architecture/tool-trace.mjs'], {cwd: repoRoot});
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-before-'));
    fs.cpSync(path.join(repoRoot, 'services/mode-architecture'), dir, {recursive: true});
    fs.writeFileSync(path.join(dir, 'tool-trace.mjs'), source);
    return path.join(dir, 'tool-trace.mjs');
  } catch (error) {
    console.log('[read-image-thumbs] 拿不到 main 的旧版本：' + String(error.message || error).split('\n')[0]);
    return '';
  }
}

const meta = H.sceneMeta('long-conversation');
const sessionKey = meta.sessionKey;
const steps = [
  ['我先看一下首页截图。', 'read', {path: readImage}, 'call_read_img'],
  ['再看看你发的那张图。', 'image', {image: 'media://inbound/聊天附件.png', prompt: '这张图里有什么'}, 'call_see_attachment'],
];
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser();
const engine = H.resolveRealEngine();
const lines = [];
const report = [];
const WIDTH = 1280, HEIGHT = 860;

const look = (page) => page.evaluate(() => {
  const shown = (node) => Boolean(node) && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
  return {
    live: document.querySelector('details.pinkie-process')?.dataset.live ?? null,
    thumbs: [...document.querySelectorAll('.pinkie-tool-thumb img')].filter(shown).map((img) => ({alt: img.alt, width: img.naturalWidth, box: Math.round(img.getBoundingClientRect().width)})),
    runLines: [...document.querySelectorAll('.pinkie-process .cle-run')].filter(shown).map((n) => n.textContent.replace(/\s+/g, ' ').trim()),
    rows: [...document.querySelectorAll('.pinkie-process .chat-tool-msg-summary')].filter(shown).map((n) => n.textContent.replace(/\s+/g, ' ').trim()),
    traced: Object.keys(window.__pinkieToolImages?.traces || {}),
  };
});

async function cell(variant, modulePath, theme) {
  const {ToolTraceStore} = await import(pathToFileURL(modulePath).href);
  const store = new ToolTraceStore({root: path.join(installed.runDir, `trace-${variant}-${theme}`)});
  store.afterTool({toolName: 'read', toolCallId: 'call_read_img', params: {path: readImage}, result: {content: [{type: 'image'}]}}, {sessionKey}, [workspace]);
  store.afterTool({toolName: 'image', toolCallId: 'call_see_attachment', params: {...steps[1][2]},
    result: {content: [{type: 'text', text: '一张插画'}], details: {image: steps[1][2].image}}}, {sessionKey}, [workspace]);
  const context = await browser.newContext({viewport: {width: WIDTH, height: HEIGHT}, locale: 'zh-CN',
    colorScheme: theme === 'night' ? 'dark' : 'light', reducedMotion: 'reduce', serviceWorkers: 'block'});
  await context.addInitScript(({meta: m, traces, dark}) => {
    localStorage.clear(); sessionStorage.clear();
    const gatewayUrl = location.origin.replace(/^http/, 'ws');
    const settings = JSON.stringify({gatewayUrl, token: 'shots', sessionKey: m.sessionKey, lastActiveSessionKey: m.sessionKey,
      themeMode: dark ? 'dark' : 'light', chatShowThinking: true, navCollapsed: false, navWidth: 238});
    localStorage.setItem('openclaw.control.settings.v1', settings);
    localStorage.setItem('openclaw.control.settings.v1:' + gatewayUrl, settings);
    localStorage.setItem('openclaw.control.currentGateway.v1:' + gatewayUrl, gatewayUrl);
    localStorage.setItem('openclaw.i18n.locale', 'zh-CN');
    localStorage.setItem('laolao:active-mode', m.mode);
    localStorage.setItem('laolao.workspaceMode.v1', m.mode);
    localStorage.setItem('laolao:last-session:' + m.mode, m.sessionKey);
    localStorage.setItem('pinkie.motion.reduce.v1', '1');
    localStorage.setItem('laolao:motion-preference', 'reduce');
    localStorage.setItem('pinkie-buddy-prefs-v1', JSON.stringify({ambient: false, narrate: false, quotes: false}));
    sessionStorage.setItem('laolao:startup-home-seen', '1');
    window.__fakeSeedHistory = [];
    window.__fakeToolTrace = traces;
  }, {meta, traces: store.list(sessionKey), dark: theme === 'night'});
  const page = await context.newPage();
  if (variant === 'before') {
    const css = execFileSync('git', ['show', 'origin/main:ui/injections/laolao-tool-rows.css'], {cwd: repoRoot});
    await page.route('**/laolao-tool-rows.css*', route => route.fulfill({contentType: 'text/css', body: css}));
  }
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.route('**/pinkie-tool-image/**', (route) => {
    const url = new URL(route.request().url());
    const [sessionPart = '', imageId = ''] = url.pathname.slice('/pinkie-tool-image/'.length).split('/');
    const file = store.imageFile(sessionPart, imageId, url.searchParams.get('key'));
    return file ? route.fulfill({status: 200, contentType: 'image/png', body: fs.readFileSync(file)}) : route.fulfill({status: 404, body: ''});
  });
  const shot = async (stage) => {
    const name = `${variant}-${stage}-${theme}`;
    const buf = await page.screenshot({path: path.join(out, name + '.png')});
    lines.push({name, file: name + '.png', os: process.platform, browser: engine, width: WIDTH, height: HEIGHT,
      bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
    report.push({variant, theme, stage, ...(await look(page))});
  };
  try {
    await page.goto(`${server.origin}/chat?harnessSession=active&session=${encodeURIComponent(sessionKey)}`, {waitUntil: 'domcontentloaded', timeout: 60_000});
    await page.waitForFunction(() => Boolean(document.querySelector('openclaw-chat-pane')) && !document.querySelector('#laolao-splash')
      && Boolean(window.__pinkieToolImages)
      && [...window.__fake.state.sockets].some((socket) => socket.readyState === 1 && socket.subscribedSessions), null, {timeout: 60_000});
    await page.waitForTimeout(1500);
    await page.evaluate((list) => window.__fake.scenario('read-images', {steps: list, gap: 200, uiRunId: 'read-images-run'}), steps);
    await page.waitForTimeout(3500);
    await shot('running');
    const line = page.locator('.pinkie-process .cle-run').first();
    if (await line.count()) {
      const image = line.locator('.pinkie-tool-thumb img').first();
      if (await image.isVisible()) {
        await image.click();
        await page.locator('#laolao-image-viewer img').waitFor({state: 'visible'});
        await shot('viewer');
        await page.keyboard.press('Escape');
      }
      await line.locator('b').click();
      await page.waitForTimeout(2500);
      await shot('running-open');
    }
    if (duet) {
      await page.locator('.agent-chat__input .laolao-deep-think-btn:visible').first().click({timeout:5000});
      const footer = page.locator('.laolao-deep-think-menu__footer:visible').first();
      await footer.waitFor({timeout:4000});
      if (!(await footer.innerText()).includes('这一轮照旧')) throw new Error('运行中换档提示缺失');
      await shot('think');
      await page.locator('.laolao-deep-think-menu__item:visible').first().click();
      await page.getByText(/已固定.*这一轮照旧/).first().waitFor({timeout:4000});
      await shot('think-saved');
    }
    const reply = duet ? '对比结果已整理好。\n\n[月度报告](C:/work/项目/月度报告.pdf) · https://example.org/docs/reports/2026/12/monthly/overview/details' : undefined;
    await page.evaluate(reply => window.__fake.scenario('finish-read-images', {uiRunId: 'read-images-run', reply}), reply);
    await page.waitForTimeout(4000);
    await shot('done');
  } finally {
    report.push({variant, theme, pageErrors});
    await context.close();
  }
}

try {
  const before = duet ? '' : beforeModule();
  const current = path.join(repoRoot, 'services/mode-architecture/tool-trace.mjs');
  if (before) await cell('before', before, 'day');
  await cell('after', current, 'day');
  await cell('after', current, 'night');
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
  console.log(JSON.stringify(report));
}
console.log(`read-image-thumbs: ${lines.length} 张 → ${out}`);
