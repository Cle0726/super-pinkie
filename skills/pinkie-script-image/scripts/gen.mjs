// 碧琪生图 / 生视频统一入口：网页版（ChatGPT / Gemini）+ 桌面豆包
// 默认开启后台无感托管：Windows 上如果引擎未启动，会自动在隐藏虚拟桌面拉起并在完成后彻底清理进程树，不弹窗口、不留托盘残留。
// 用法:
//   node gen.mjs --via chatgpt --prompt "提示词" --out 出图.png [--ref 参考图 ...] [--n 2] [--aspect 竖|横|方]
//   node gen.mjs --via gemini  --prompt "提示词" --out 出图.png [--ref 首帧.png] [--kind image|video|music]
//   node gen.mjs --via doubao  --prompt "动作描述" --out 出片.mp4 --first 首帧.jpg [--model 2.0] [--ratio 9:16] [--dur 5]
//   可选控制参数: [--visible] [--keep-session] [--no-auto-bg]
//   node gen.mjs --doctor                     体检：每个引擎在不在、登录没登录
//   node gen.mjs --list                       列出可用引擎
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const WIN = process.platform === 'win32';
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const flag = (k) => argv.includes(k);
const all = (k) => argv.flatMap((a, i) => (a === k ? [argv[i + 1]] : [])).filter(Boolean);

const VIA = opt('--via', '');
const PROMPT = opt('--prompt', '');
const OUT = opt('--out', '');
const REFS = all('--ref');
const FIRST = opt('--first', '');
const N = Number(opt('--n', '1'));
const ASPECT = opt('--aspect', '');
const KIND = opt('--kind', 'image');
const MODEL = opt('--model', '2.0');
const RATIO = opt('--ratio', '9:16');
const DUR = opt('--dur', '5');
const VISIBLE = flag('--visible');
const KEEP_SESSION = flag('--keep-session');
const NO_AUTO_BG = flag('--no-auto-bg');
const CHROME_PORT = Number(process.env.CDP_PORT || 9333);
const DOUBAO_PORT = Number(process.env.DOUBAO_CDP_PORT || 9225);

const RATIO_HINT = {竖: '9:16 portrait', 横: '16:9 landscape', 方: '1:1 square'};
const SKILL_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// ───────────────────────── 后台托管辅助 ─────────────────────────
function findBgRunner() {
  const candidates = [
    process.env.PINKIE_BG_RUNNER,
    path.resolve(SKILL_DIR, '../../tools/pinkie-toolbox/bg-runner.mjs'),
    path.resolve(SKILL_DIR, '../../personas/chat/playbooks/bg-runner.mjs'),
    path.resolve(SKILL_DIR, '../personas/chat/playbooks/bg-runner.mjs'),
    process.env.PINKIE_MANAGED_SKILLS_DIR
      ? path.resolve(process.env.PINKIE_MANAGED_SKILLS_DIR, '../personas/chat/playbooks/bg-runner.mjs')
      : '',
    path.join(process.cwd(), 'playbooks', 'bg-runner.mjs'),
    path.join(process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), '.openclaw'), 'workspace', 'playbooks', 'bg-runner.mjs'),
  ].filter(Boolean);
  return candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } }) || '';
}

function callBgRunner(args) {
  const runner = findBgRunner();
  if (!runner) return null;
  const r = spawnSync(process.execPath, [runner, ...args], {
    encoding: 'utf8', windowsHide: true, env: process.env, timeout: 60_000,
  });
  const out = String(r.stdout || '').trim();
  let json = null;
  if (out) {
    try { json = JSON.parse(out.split(/\r?\n/).pop()); } catch {}
  }
  return {status: r.status ?? 1, stdout: out, stderr: String(r.stderr || '').trim(), json};
}

function managedSessionName(via) {
  return via === 'doubao' ? 'doubao' : 'gen-chrome';
}

function managedSessionHidden(via) {
  const st = callBgRunner(['session', 'status', '--name', managedSessionName(via)]);
  return Boolean(st?.json?.running && st?.json?.hidden);
}

function stopManagedSession(via) {
  callBgRunner(['session', 'stop', '--name', managedSessionName(via)]);
}

function autoStartEngine(via) {
  if (via === 'doubao') {
    if (!WIN) throw new Error('豆包自动后台托管目前仅支持 Windows 桌面版');
    const script = path.join(SKILL_DIR, 'scripts', 'ensure-doubao.ps1');
    const psArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Port', String(DOUBAO_PORT)];
    if (VISIBLE) psArgs.push('-Visible');
    const r = spawnSync('powershell.exe', psArgs, {
      encoding: 'utf8', windowsHide: true, env: process.env, timeout: 65_000,
    });
    const text = String(r.stdout || '').trim();
    let parsed = null;
    if (text) {
      try { parsed = JSON.parse(text.split(/\r?\n/).pop()); } catch {}
    }
    if (r.status !== 0 || !parsed?.ok) {
      throw new Error(parsed?.error || r.stderr || text || '自动拉起豆包失败');
    }
    return {reused: Boolean(parsed.reused), hidden: Boolean(parsed.hidden ?? !VISIBLE), sessionName: 'doubao'};
  }

  const url = via === 'gemini' ? 'https://gemini.google.com/app' : 'https://chatgpt.com/';
  const script = path.join(SKILL_DIR, 'scripts', 'ensure-chrome.mjs');
  const args = [script, '--url', url, '--port', String(CHROME_PORT)];
  if (VISIBLE) args.push('--visible');
  const r = spawnSync(process.execPath, args, {
    encoding: 'utf8', windowsHide: true, env: process.env, timeout: 65_000,
  });
  const text = String(r.stdout || '').trim();
  let parsed = null;
  if (text) {
    try { parsed = JSON.parse(text.split(/\r?\n/).pop()); } catch {}
  }
  if (r.status !== 0 || !parsed?.ok) {
    throw new Error(parsed?.error || r.stderr || text || '自动拉起专用 Chrome 失败');
  }
  return {reused: Boolean(parsed.reused), hidden: Boolean(parsed.hidden ?? (WIN && !VISIBLE)), sessionName: 'gen-chrome'};
}

// ───────────────────────── 引擎探测 ─────────────────────────
const alive = async (port) => {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, {signal: AbortSignal.timeout(1200)}); return r.ok; }
  catch { return false; }
};

// 在页面里求值（短连接，用完即关）。页面不在或求值失败就返回 undefined。
const evalInPage = async (port, match, expr, timeoutMs = 4000) => {
  let ws;
  try {
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const page = tabs.find((t) => t.type === 'page' && new RegExp(match).test(t.url));
    if (!page) return {found: false};
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('CDP 连接超时')), timeoutMs);
      ws.addEventListener('open', () => { clearTimeout(t); res(); }, {once: true});
      ws.addEventListener('error', (e) => { clearTimeout(t); rej(e); }, {once: true});
    });
    const value = await new Promise((res) => {
      const timer = setTimeout(() => res(undefined), timeoutMs);
      ws.addEventListener('message', (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id === 1) { clearTimeout(timer); res(m.result && m.result.result ? m.result.result.value : undefined); }
      });
      ws.send(JSON.stringify({id: 1, method: 'Runtime.evaluate', params: {expression: expr, returnByValue: true}}));
    });
    return {found: true, value};
  } catch {
    return {found: true, value: undefined};
  } finally {
    try { ws && ws.close(); } catch {}
  }
};

const ENGINES = {
  chatgpt: {
    name: 'ChatGPT 网页版（Plus）',
    port: CHROME_PORT,
    needs: '专用 Chrome 9333 + chatgpt.com 登录',
    async ready() {
      if (!(await alive(CHROME_PORT))) return {ok: false, why: '专用 Chrome 没开（跑 scripts/ensure-chrome.mjs）'};
      const r = await evalInPage(CHROME_PORT, 'chatgpt\\.com', `(() => {
        const t = document.body ? document.body.innerText : '';
        const hasBox = !!document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
        const signedOut = /登录|Log in|Sign up/.test(t) && !/新聊天|New chat/.test(t);
        return JSON.stringify({hasBox, signedOut});
      })()`);
      if (!r.found) return {ok: false, why: '没有 chatgpt.com 标签页（跑 scripts/ensure-chrome.mjs --url https://chatgpt.com/）'};
      if (r.value === undefined) return {ok: false, why: '页面连上了但读不到内容（可能还在加载或卡住）'};
      const st = JSON.parse(r.value);
      if (st.signedOut) return {ok: false, signedOut: true, why: 'ChatGPT 没登录，需要用户本人在可见窗口登录一次（node scripts/ensure-chrome.mjs --visible --url https://chatgpt.com/）'};
      return {ok: true};
    },
  },
  gemini: {
    name: 'Gemini 网页版（Pro）',
    port: CHROME_PORT,
    needs: '专用 Chrome 9333 + gemini.google.com 登录',
    async ready() {
      if (!(await alive(CHROME_PORT))) return {ok: false, why: '专用 Chrome 没开（跑 scripts/ensure-chrome.mjs）'};
      // 光看标签页在不在会误报：未登录时页面也开在 /app，只是正文几乎空、带 viewer-signed-out 标记
      const r = await evalInPage(CHROME_PORT, 'gemini\\.google\\.com', `(() => {
        const html = document.documentElement ? document.documentElement.outerHTML : '';
        const len = document.body ? (document.body.innerText || '').length : 0;
        const hasBox = !!document.querySelector('rich-textarea, [contenteditable="true"]');
        return JSON.stringify({len, hasBox, signedOut: html.includes('viewer-signed-out')});
      })()`);
      if (!r.found) return {ok: false, why: '没有 gemini.google.com 标签页（跑 scripts/ensure-chrome.mjs --url https://gemini.google.com/app）'};
      if (r.value === undefined) return {ok: false, why: '页面连上了但读不到内容（可能还在加载）'};
      const st = JSON.parse(r.value);
      if (st.signedOut) return {ok: false, signedOut: true, why: 'Gemini 没登录（页面是 viewer-signed-out），需要用户本人在可见窗口登录一次（node scripts/ensure-chrome.mjs --visible --url https://gemini.google.com/app）'};
      if (!st.hasBox && st.len < 50) return {ok: false, why: `Gemini 页面几乎空白（${st.len} 字符），可能没登录或没加载完`};
      return {ok: true};
    },
  },
  doubao: {
    name: '豆包桌面版',
    port: DOUBAO_PORT,
    needs: 'F:\\Doubao\\app\\Doubao.exe 带 --remote-debugging-port=9225 运行，且已登录（未启动时自动在隐藏虚拟桌面托管）',
    async ready() {
      if (!(await alive(DOUBAO_PORT))) return {ok: false, why: '豆包没开或没带调试端口（跑 scripts/ensure-doubao.ps1）'};
      const r = await evalInPage(DOUBAO_PORT, 'doubao', `(() => {
        const hasBox = !!document.querySelector('[data-testid=chat_input]');
        const who = (document.querySelector('[data-testid=sidebar_bottom]') || {}).innerText || '';
        return JSON.stringify({hasBox, who: who.split('\\n')[0]});
      })()`);
      if (r.value === undefined) return {ok: true};  // 读不到就不拦着，交给真正提交时校验
      const st = JSON.parse(r.value);
      if (!st.hasBox) return {ok: false, why: '豆包聊天页没找到输入框（可能没登录，或页面没加载完）'};
      return {ok: true, account: st.who};
    },
  },
};

if (flag('--list') || flag('--doctor')) {
  const rows = [];
  for (const [k, e] of Object.entries(ENGINES)) {
    const r = await e.ready();
    rows.push({engine: k, name: e.name, ok: r.ok, detail: r.ok ? '可用' : r.why, needs: e.needs});
  }
  console.log(JSON.stringify(rows, null, 2));
  process.exit(flag('--doctor') && rows.some((r) => !r.ok) ? 1 : 0);
}

if (!VIA || !PROMPT || !OUT) {
  console.error('用法: node gen.mjs --via chatgpt|gemini|doubao --prompt "..." --out 文件 [--ref 图] [--first 首帧] [--visible] [--keep-session]');
  console.error('      node gen.mjs --doctor   体检所有引擎');
  process.exit(1);
}

// ───────────────────────── ChatGPT 出图 ─────────────────────────
async function viaChatGPT(extraEnv) {
  const better = ASPECT && RATIO_HINT[ASPECT] ? `${RATIO_HINT[ASPECT]}，` : '';
  const full = `生成图片：${better}${PROMPT}\n\n画面里不要出现任何文字、水印或标志。`;
  const args = [full, '--out', OUT, '--n', String(N)];
  for (const r of REFS) args.push('--ref', r);
  return runScript('chatgpt_image.mjs', args, extraEnv);
}

// ───────────────────────── Gemini 出图/出视频 ─────────────────────────
async function viaGemini(extraEnv) {
  if (!(await alive(CHROME_PORT))) throw new Error('专用 Chrome 没开，先跑 scripts/ensure-chrome.mjs');
  const tabs = await (await fetch(`http://127.0.0.1:${CHROME_PORT}/json`)).json();
  if (!tabs.find((t) => t.type === 'page' && /gemini\.google\.com/.test(t.url))) {
    await fetch(`http://127.0.0.1:${CHROME_PORT}/json/new?https://gemini.google.com/app`, {method: 'PUT'});
    await new Promise((r) => setTimeout(r, 8000));
  }
  const args = [KIND, PROMPT, '--out', OUT];
  if (REFS[0] || FIRST) args.push('--image', REFS[0] || FIRST);
  if (ASPECT) args.push('--aspect', ASPECT);
  return runNode('gemini_gen.mjs', args, false, false, extraEnv);
}

// ───────────────────────── 豆包出视频 ─────────────────────────
function viaDoubao(extraEnv) {
  const first = FIRST || REFS[0];
  if (!first) throw new Error('豆包要先有首帧图：--first 首帧.jpg（或 --ref）');
  if (!fs.existsSync(first)) throw new Error('首帧图不存在：' + first);
  // 豆包要 9:16 的首帧：不是就本地裁一张
  const args = ['doubao_gen.mjs', first, PROMPT, '--model', MODEL, '--ratio', RATIO, '--dur', DUR];
  const r = runNode(args[0], args.slice(1), true, false, extraEnv);
  const conv = (r.stdout.trim().split('\n').pop() || '').trim();
  if (!/^\d+$/.test(conv)) throw new Error('没拿到对话 id：' + r.stdout.slice(-300));
  console.error('已提交，对话 id = ' + conv + '，等渲染…');
  // 豆包 1–3 分钟出片；最多等 12 分钟
  for (let i = 0; i < 24; i++) {
    const g = runNode('doubao_get.mjs', [conv, OUT], true, true, extraEnv);
    if (g.ok) { console.log(OUT); return {stdout: OUT}; }
    if (!/还没生成好/.test(g.stdout + g.stderr)) throw new Error('下载失败：' + (g.stderr || g.stdout).slice(-300));
    console.error(`等 ${(i + 1) * 30}s…`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
  }
  throw new Error('豆包 12 分钟还没出片，对话 id ' + conv + '（可以稍后手动下载）');
}

// ───────────────────────── 工具 ─────────────────────────
function runNode(script, args, inheritErr = false, soft = false, extraEnv = {}) {
  const inScripts = path.join(SKILL_DIR, 'scripts', script);
  const inVendor = path.join(SKILL_DIR, 'vendor', script);
  const file = fs.existsSync(inScripts) ? inScripts : inVendor;
  if (!fs.existsSync(file)) throw new Error('找不到脚本 ' + script + '（先跑 scripts/install.mjs）');
  const r = spawnSync(process.execPath, [file, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: {...process.env, ...extraEnv},
    maxBuffer: 1 << 26,
  });
  if (inheritErr && r.stderr) process.stderr.write(r.stderr);
  if (soft) return {ok: r.status === 0, stdout: r.stdout || '', stderr: r.stderr || ''};
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || '脚本失败').slice(-1200));
  return r;
}
function runScript(script, args, extraEnv = {}) { return runNode(script, args, false, false, extraEnv); }

async function waitEngineReady(eng, maxWaitMs = 15_000) {
  const deadline = Date.now() + maxWaitMs;
  let last = await eng.ready();
  while (!last.ok && !last.signedOut && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1000));
    last = await eng.ready();
  }
  return last;
}

// ───────────────────────── 分发 ─────────────────────────
let autoStarted = null;
try {
  const eng = ENGINES[VIA];
  if (!eng) throw new Error('没有这个引擎：' + VIA + '（可选 chatgpt / gemini / doubao）');

  let hiddenMode = false;
  const alreadyUp = await alive(eng.port);
  if (alreadyUp) {
    hiddenMode = managedSessionHidden(VIA);
  } else if (!NO_AUTO_BG) {
    const started = autoStartEngine(VIA);
    hiddenMode = started.hidden;
    if (!started.reused) autoStarted = started;
  }

  const st = autoStarted ? await waitEngineReady(eng, 15_000) : await eng.ready();
  if (!st.ok) throw new Error(`${eng.name} 现在用不了：${st.why}`);

  const extraEnv = hiddenMode ? {PINKIE_BG_HIDDEN: '1'} : {};
  fs.mkdirSync(path.dirname(path.resolve(OUT)), {recursive: true});
  if (VIA === 'chatgpt') await viaChatGPT(extraEnv);
  else if (VIA === 'gemini') await viaGemini(extraEnv);
  else viaDoubao(extraEnv);

  const out = path.resolve(OUT);
  if (!fs.existsSync(out)) throw new Error('脚本跑完了但没有产出文件：' + out);
  const st2 = fs.statSync(out);
  if (st2.size < 2000) throw new Error('产出文件太小（' + st2.size + ' 字节），八成是失败图');
  console.log(JSON.stringify({ok: true, engine: VIA, file: out, bytes: st2.size, hidden: hiddenMode}));
} catch (e) {
  console.error('失败：' + (e && e.message ? e.message : e));
  process.exit(1);
} finally {
  if (autoStarted && !KEEP_SESSION) {
    stopManagedSession(VIA);
  }
}
