// 无头 Edge / Chrome 的一小层壳（CHROME 环境变量可指定），不装任何依赖。截图和点验共用。
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const base = process.env.CONSOLE_URL || 'http://127.0.0.1:4178/console/';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function open() {
  const exe = process.env.CHROME || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find(existsSync);
  const profile = await mkdtemp(join(process.env.SHOTS_TMP || tmpdir(), 'console-shots-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--disable-extensions', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    proc.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\S+)/); if (m) resolve(m[1]); });
    setTimeout(() => reject(new Error('浏览器没起来')), 30000);
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map(), listeners = [];
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
    else listeners.forEach((fn) => fn(msg));
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const cdp = (m, p) => send(m, p, sessionId);
  for (const m of ['Page.enable', 'Runtime.enable', 'Network.enable', 'Log.enable']) await cdp(m);
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const goto = async (url) => { await cdp('Page.navigate', { url: 'about:blank' }); await cdp('Page.navigate', { url }); await sleep(900); };
  const signIn = async () => {
    await goto(base);
    await evaluate(`fetch('api/session',{method:'POST',headers:{'content-type':'application/json','X-Pinkie-Console':'1'},body:JSON.stringify({username:'admin',password:'pinkie'})}).then(r=>r.status)`);
  };
  const close = async () => {
    await send('Browser.close').catch(() => {});
    ws.close();
    proc.kill();
    await sleep(500);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  };
  return { cdp, evaluate, goto, signIn, close, on: (fn) => listeners.push(fn) };
}

export const mock = (query) => fetch(new URL(`/__mock?${query}`, base));
