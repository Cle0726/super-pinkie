// 逐页截图（日 / 夜 × 宽 / 窄）。先启动 mock.mjs，再：
//   node tools/control-center/shots.mjs <输出目录> [名字过滤...]
// 用无头 Edge / Chrome（CHROME 环境变量可指定），不装任何依赖。
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

const [out = 'shots', ...only] = process.argv.slice(2);
const base = process.env.CONSOLE_URL || 'http://127.0.0.1:4178/console/';
const browser = process.env.CHROME || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find(existsSync);
const profile = await mkdtemp(join(process.env.SHOTS_TMP || tmpdir(), 'console-shots-'));
const proc = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--disable-extensions', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  proc.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\S+)/); if (m) resolve(m[1]); });
  setTimeout(() => reject(new Error('浏览器没起来')), 30000);
});

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pending = new Map();
const problems = [];
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
  else if (msg.method === 'Runtime.exceptionThrown') problems.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/api\//.test(msg.params.entry.url || '')) problems.push(`${msg.params.entry.text} ${msg.params.entry.url || ''}`);
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const cdp = (m, p) => send(m, p, sessionId);
for (const m of ['Page.enable', 'Runtime.enable', 'Network.enable', 'Log.enable']) await cdp(m);
const evaluate = async (expression) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const goto = async (url) => { await cdp('Page.navigate', { url: 'about:blank' }); await cdp('Page.navigate', { url }); await sleep(900); };

const click = (sel) => `document.querySelector(${JSON.stringify(sel)}).click()`;
// [名字, 路由, 打开后要做的动作, 数据模式, 是否已登录, WorkBuddy 是否锁着]
const key = (sel, k) => `document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true}))`;
const SCENES = [
  ['login', '', null, 'ok', false],
  ['overview', '#/overview'],
  ['members', '#/members'],
  ['member', '#/members/103'],
  ['member-new', '#/members', click('.page-head .btn.solid')],
  ['codes', '#/codes'],
  ['channels', '#/channels'],
  ['channels-new', '#/channels', click('.page-head .btn.solid')],
  ['platforms', '#/pools'],
  ['platforms-locked', '#/pools', null, 'ok', true, true],
  ['platforms-empty', '#/pools', null, 'empty'],
  ['platforms-error', '#/pools', null, 'error'],
  ['platforms-loading', '#/pools', null, 'slow'],
  ['platforms-custom', '#/pools', click('.page-head .btn:not(.solid)')],
  ['accounts', '#/pools/codex'],
  ['accounts-many', '#/pools/workbuddy'],
  ['accounts-selected', '#/pools/codex', `[1,2,4].forEach(i=>document.querySelectorAll('.accounts li input')[i].click())`],
  ['accounts-detail', '#/pools/codex', click('.accounts li .arow')],
  ['accounts-old', '#/pools/aws'],
  ['accounts-none', '#/pools/kuku'],
  ['accounts-locked', '#/pools/workbuddy', null, 'ok', true, true],
  ['add-web', '#/pools/codex', click('[data-key=add]')],
  ['add-device', '#/pools/codex', `${click('[data-key=add]')}; setTimeout(()=>${click('dialog [data-id=device]')},100)`],
  ['add-import', '#/pools/codex', `${click('[data-key=add]')}; setTimeout(()=>${click('dialog [data-id=import]')},100)`],
  ['add-channel', '#/pools/codex', click('[data-key=channel]')],
  ['settings', '#/pools/codex?tab=settings'],
  ['logs', '#/logs'],
  ['services', '#/services'],
];
const SIZES = { wide: [1440, 900, 1], mid: [1024, 768, 1], narrow: [390, 844, 2] };

await mkdir(out, { recursive: true });
for (const [name, route, action, mode = 'ok', signedIn = true, locked = false] of SCENES) {
  if (only.length && !only.includes(name)) continue;
  await fetch(new URL(`/__mock?mode=${mode}&locked=${locked ? 1 : 0}`, base));
  for (const [size, [width, height, scale]] of Object.entries(SIZES)) {
    for (const theme of ['day', 'night']) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: size === 'narrow' });
      await cdp('Network.clearBrowserCookies');
      if (signedIn) await cdp('Network.setCookie', { name: 'mock', value: '1', url: base });
      await goto(base);
      await evaluate(`localStorage.setItem('theme', ${JSON.stringify(theme)})`);
      await goto(base + route);
      if (action) { await evaluate(action); await sleep(900); }
      const overflow = await evaluate('document.documentElement.scrollWidth - innerWidth');
      const clipped = await evaluate(`[...document.querySelectorAll('.btn,.chip,.nav,.badge,.state-dot,.segmented button')].filter(e=>e.offsetParent&&e.scrollWidth>e.clientWidth+1).map(e=>e.textContent).slice(0,3).join('|')`);
      if (clipped) problems.push(`${name} ${size} ${theme}: 挤字 ${clipped}`);
      if (overflow > 0) problems.push(`${name} ${size} ${theme}: 横向溢出 ${overflow}px`);
      // 有弹窗就按屏幕截，否则整页
      const full = await evaluate(`document.querySelector('dialog[open]') ? 0 : Math.min(document.documentElement.scrollHeight, 1600)`);
      if (full > height) await cdp('Emulation.setDeviceMetricsOverride', { width, height: full, deviceScaleFactor: scale, mobile: size === 'narrow' });
      await sleep(250);
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(out, `${name}-${size}-${theme}.png`), Buffer.from(data, 'base64'));
    }
  }
  console.log(name);
}
await fetch(new URL('/__mock?mode=ok', base));
console.log(problems.length ? '问题：\n' + [...new Set(problems)].join('\n') : '没有脚本错误和横向溢出');
await send('Browser.close').catch(() => {});
ws.close();
proc.kill();
await sleep(500);
await rm(profile, { recursive: true, force: true }).catch(() => {});
