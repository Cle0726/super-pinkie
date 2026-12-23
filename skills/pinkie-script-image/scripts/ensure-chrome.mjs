// 确保专用 Chrome 在跑（CDP 9333）。碧琪生图技能用这个浏览器开网页版出图。
// 关键：必须带 --disable-http2。这台机器走 Clash 代理时 HTTP/2 长连接会被掐断
// （ERR_HTTP2_PING_FAILED），页面永远卡在 loading，输入框的发送按钮一辈子不亮。
// Windows 默认走隐藏虚拟桌面（bg-runner.mjs --desktop）：保留完整浏览器登录态与渲染能力，但不在用户桌面弹窗口。
// 首次登录或人工处理验证时传 --visible（或 --headful）；用完可用 --stop 彻底关闭后台会话。
// 用法: node ensure-chrome.mjs [--url https://chatgpt.com/] [--visible|--headful|--headless] [--stop] [--idle-timeout 900]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const WIN = process.platform === 'win32';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const PORT = Number(opt('--port', process.env.CDP_PORT || '9333'));
const url = opt('--url', 'https://chatgpt.com/');
const visible = argv.includes('--visible') || argv.includes('--headful');
const headless = argv.includes('--headless');
const stopMode = argv.includes('--stop');
const idleTimeout = Number(opt('--idle-timeout', '900'));
const SESSION_NAME = opt('--session-name', 'gen-chrome');
const profile = process.env.PK_CHROME_PROFILE || path.join(os.homedir(), '.pinkie', 'gen-chrome');

function findBgRunner() {
  const candidates = [
    process.env.PINKIE_BG_RUNNER,
    path.resolve(HERE, '../../../tools/pinkie-toolbox/bg-runner.mjs'),
    path.resolve(HERE, '../../../personas/chat/playbooks/bg-runner.mjs'),
    path.resolve(HERE, '../../personas/chat/playbooks/bg-runner.mjs'),
    process.env.PINKIE_MANAGED_SKILLS_DIR
      ? path.resolve(process.env.PINKIE_MANAGED_SKILLS_DIR, '../personas/chat/playbooks/bg-runner.mjs')
      : '',
    path.join(process.cwd(), 'playbooks', 'bg-runner.mjs'),
    path.join(process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), '.openclaw'), 'workspace', 'playbooks', 'bg-runner.mjs'),
  ].filter(Boolean);
  return candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } }) || '';
}

function runBgRunner(args) {
  const runner = findBgRunner();
  if (!runner) return null;
  const r = spawnSync(process.execPath, [runner, ...args], {
    encoding: 'utf8', windowsHide: true, env: process.env, timeout: 60_000,
  });
  let parsed = null;
  const out = String(r.stdout || '').trim();
  if (out) {
    try { parsed = JSON.parse(out.split(/\r?\n/).pop()); } catch {}
  }
  return {status: r.status ?? 1, stdout: out, stderr: String(r.stderr || '').trim(), json: parsed};
}

if (stopMode) {
  const stopped = runBgRunner(['session', 'stop', '--name', SESSION_NAME]);
  if (stopped && stopped.json) {
    console.log(JSON.stringify(stopped.json));
    process.exit(stopped.status);
  }
  console.log(JSON.stringify({ok: true, name: SESSION_NAME, stopped: false, note: 'bg-runner not available'}));
  process.exit(0);
}

const alive = async () => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, {signal: AbortSignal.timeout(1500)});
    return r.ok;
  } catch { return false; }
};

if (await alive()) {
  const st = runBgRunner(['session', 'status', '--name', SESSION_NAME]);
  const hidden = Boolean(st?.json?.running && st?.json?.hidden);
  console.log(JSON.stringify({ok: true, reused: true, hidden, port: PORT, profile}));
  process.exit(0);
}

const candidates = [
  process.env.PK_CHROME_BIN,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  path.join(os.homedir(), 'AppData/Local/Google/Chrome/Application/chrome.exe'),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean);
const exe = candidates.find(p => fs.existsSync(p));
if (!exe) {
  console.error('找不到 Chrome 或 Edge。装一个（winget install Google.Chrome）再试。');
  process.exit(2);
}

fs.mkdirSync(profile, {recursive: true});
const args = [
  `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-http2',      // ← 必须，否则页面卡在 loading
  '--disable-features=HttpsUpgrades',
  '--lang=zh-CN',
];
if (headless) args.push('--headless=new');
args.push(url);

// Windows 默认跑在隐藏虚拟桌面里：既不弹窗口也不丢真实登录态；需要人工登录时用 --visible。
if (WIN && !visible && !headless && findBgRunner()) {
  const runnerArgs = [
    'session', 'start',
    '--name', SESSION_NAME,
    '--app', exe,
    '--port', String(PORT),
    '--desktop',
    '--idle-timeout', String(idleTimeout),
    ...args.flatMap(a => ['--app-arg', a]),
  ];
  const res = runBgRunner(runnerArgs);
  if (res && res.status === 0 && res.json && res.json.ok) {
    console.log(JSON.stringify({
      ...res.json,
      port: PORT,
      profile,
      exe,
      url,
      hidden: true,
    }));
    process.exit(0);
  }
  if (res && res.json && res.json.error) {
    console.error(res.json.error);
  } else if (res && res.stderr) {
    console.error(res.stderr);
  }
  process.exit(res ? (res.status || 3) : 3);
}

const child = spawn(exe, args, {detached: true, stdio: 'ignore', windowsHide: headless});
child.unref();

for (let i = 0; i < 40; i++) {
  await new Promise(r => setTimeout(r, 500));
  if (await alive()) {
    console.log(JSON.stringify({ok: true, reused: false, hidden: headless, port: PORT, profile, exe, url}));
    process.exit(0);
  }
}
console.error('Chrome 起了但调试端口没通（' + PORT + '）');
process.exit(3);
