// 服务端内置交互登录浏览器（零 npm 依赖，使用 Node 24 原生 WebSocket + Chrome DevTools Protocol）：
// - 平时零内存占用；仅管理员点「内置浏览器登录」时起一个独立临时 Chromium（--headless=new + 独立 user-data-dir）
// - 通过 CDP Page.startScreencast 把实时画面经 SSE 推给前端 <canvas>，转发鼠标/滚轮/键盘/中文输入法与粘贴
// - 自动接管登录弹窗（Google OAuth popup 等 Target.attachedToTarget）
// - OAuth 类平台自动拦截 http://localhost:* / cuedev:// / cue.im/login-success 回调并提交 loginBack
// - Cookie 类平台自动通过 Storage.getCookies 抓取全量 HttpOnly Cookie 并提交 loginBack
// - 登录成功、关闭弹窗或超过 5 分钟自动清理 Chromium 进程与临时目录，不在磁盘残留任何登录态。
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {HttpError, bad} from './relay.mjs';

const VIEW_W = 1024;
const VIEW_H = 720;
const SESSION_TTL = 5 * 60_000;
const MAX_SESSIONS = 2;

export const BROWSER_COOKIE_SPECS = {
  flow: {
    name: 'Google Flow',
    entryUrl: 'https://accounts.google.com/AccountChooser?continue=https%3A%2F%2Fflow.google.com%2F',
    readyUrl: /^https:\/\/(?:flow\.google\.com|labs\.google\/fx\/tools\/flow)/i,
    domains: ['flow.google.com', 'labs.google', 'google.com'],
    authNames: ['SID', '__Secure-1PSID', '__Secure-3PSID', 'SAPISID', '__Secure-1PAPISID', '__Secure-3PAPISID', '__Secure-next-auth.session-token'],
    keepGoogle: new Set(['SID', 'HSID', 'SSID', 'APISID', 'SAPISID', 'NID', 'OSID', '__Secure-OSID', '__Secure-1PSID', '__Secure-3PSID', '__Secure-1PAPISID', '__Secure-3PAPISID', '__Secure-1PSIDTS', '__Secure-3PSIDTS', '__Secure-1PSIDCC', '__Secure-3PSIDCC', 'SIDCC', '1P_JAR']),
  },
  doubao: {
    name: '豆包（小豆）',
    entryUrl: 'https://www.doubao.com/chat/',
    readyUrl: /^https:\/\/www\.doubao\.com\//i,
    domains: ['doubao.com'],
    authNames: ['sessionid', 'sid_tt', 'sessionid_ss'],
  },
  muse: {
    name: 'Muse · Meta',
    entryUrl: 'https://muse.ai/',
    readyUrl: /^https:\/\/muse\.ai\/(?!login|signin|auth)/i,
    domains: ['muse.ai', 'metaaivm.com', 'meta.ai', 'meta.com', 'facebook.com'],
    authNames: ['__Secure-authjs.session-token', 'authjs.session-token', '__Secure-next-auth.session-token', 'session', 'connect.sid', 'muse_session', 'c_user'],
    anyNonEmptyMin: 2,
  },
  hark: {
    name: 'Hark',
    entryUrl: 'https://app.hark.com/login',
    readyUrl: /^https:\/\/app\.hark\.com\/(?!login|signin|auth)/i,
    domains: ['app.hark.com', 'hark.com'],
    authNames: ['__Secure-better-auth.session_token', 'better-auth.session_token', 'hark_session', 'session_token'],
  },
  cue: {
    name: 'Cue · Manus',
    entryUrl: 'https://cue.im/login',
    readyUrl: /^https:\/\/(?:www\.)?cue\.im\/(?!login(?:\?|$))/i,
    domains: ['cue.im', 'manus.im'],
    authNames: ['cue_session_id', 'session_id'],
  },
  dot: {
    name: 'ChatGPT · Dot',
    entryUrl: 'https://chatgpt.com/',
    readyUrl: /^https:\/\/chatgpt\.com\//i,
    domains: ['chatgpt.com', 'chat.openai.com', 'openai.com'],
    authNames: ['__Secure-next-auth.session-token', 'next-auth.session-token', '__Secure-next-auth.session-token.0'],
  },
};

const SPECIAL_KEYS = {
  Enter: {key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r'},
  Backspace: {key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8},
  Tab: {key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9},
  Escape: {key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27},
  Delete: {key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46},
  ArrowLeft: {key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37},
  ArrowUp: {key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38},
  ArrowRight: {key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39},
  ArrowDown: {key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40},
  Home: {key: 'Home', code: 'Home', windowsVirtualKeyCode: 36},
  End: {key: 'End', code: 'End', windowsVirtualKeyCode: 35},
  PageUp: {key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33},
  PageDown: {key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34},
  ' ': {key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' '},
};

export function detectChromiumPath(override = '') {
  const candidates = [
    override,
    process.env.CHROME_PATH,
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    try { if (fsSync.existsSync(p)) return p; } catch {}
  }
  return null;
}

export function isOAuthCallbackUrl(url, platform) {
  if (!url || typeof url !== 'string') return false;
  if (/^(?:cuedev|cue):\/\//i.test(url)) return true;
  if (/^https?:\/\/(?:www\.)?cue\.im\/login-success\b/i.test(url) && /[?&](?:token|login_code)=/i.test(url)) return true;
  if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(url)) {
    if (/\/console\//i.test(url)) return false;
    return /[?&](?:code|token|access_token|error)=/i.test(url) || /callback|oauth/i.test(url);
  }
  if (platform === 'claude' && /code=.*#/.test(url)) return true;
  return false;
}

export function filterPlatformCookies(allCookies, platform) {
  const spec = BROWSER_COOKIE_SPECS[platform];
  if (!spec) return {list: [], hasAuth: false, sig: ''};
  const byKey = new Map();
  for (const c of Array.isArray(allCookies) ? allCookies : []) {
    if (!c?.name || !c?.value) continue;
    const dom = String(c.domain || '').toLowerCase().replace(/^\.+/, '');
    const domainOk = spec.domains.some(d => dom === d || dom.endsWith(`.${d}`));
    if (!domainOk) continue;
    if (platform === 'flow' && (dom === 'google.com' || dom.endsWith('.google.com')) && !dom.includes('flow.google')) {
      if (!spec.keepGoogle.has(c.name)) continue;
    }
    byKey.set(`${c.domain}|${c.name}`, {name: c.name, value: c.value, domain: c.domain, path: c.path || '/'});
  }
  const list = [...byKey.values()];
  const lower = new Set(list.map(c => c.name.toLowerCase()));
  const hasNamed = spec.authNames.some(n => lower.has(n.toLowerCase()));
  const hasAuth = hasNamed || Boolean(spec.anyNonEmptyMin && list.length >= spec.anyNonEmptyMin && list.some(c => /sess|auth|token|sid|user/i.test(c.name)));
  const sig = list
    .filter(c => spec.authNames.some(n => n.toLowerCase() === c.name.toLowerCase()) || /sess|auth|token|sid/i.test(c.name))
    .map(c => `${c.name}=${c.value.slice(0, 12)}:${c.value.length}`)
    .sort()
    .join('|');
  return {list, hasAuth, sig};
}

function createCdpClient(ws) {
  let seq = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', ev => {
    let msg; try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(p.t);
      if (msg.error) p.rej(new Error(msg.error.message || 'CDP error'));
      else p.res(msg.result ?? {});
    } else if (msg.method) {
      for (const fn of listeners) try { fn(msg); } catch {}
    }
  });
  const failAll = err => {
    for (const [, p] of pending) { clearTimeout(p.t); p.rej(err); }
    pending.clear();
  };
  ws.addEventListener('close', () => failAll(new Error('CDP closed')));
  ws.addEventListener('error', () => failAll(new Error('CDP error')));
  return {
    send(method, params = {}, sessionId = undefined, timeoutMs = 12_000) {
      return new Promise((res, rej) => {
        if (ws.readyState !== 1) { rej(new Error('CDP not open')); return; }
        const id = ++seq;
        const t = setTimeout(() => { pending.delete(id); rej(new Error(`CDP timeout: ${method}`)); }, timeoutMs);
        pending.set(id, {res, rej, t});
        const frame = {id, method, params};
        if (sessionId) frame.sessionId = sessionId;
        ws.send(JSON.stringify(frame));
      });
    },
    onEvent(fn) { listeners.push(fn); },
    close() { try { ws.close(); } catch {} },
  };
}

function openWs(url, wsFactory) {
  if (wsFactory) return wsFactory(url);
  return new Promise((res, rej) => {
    const ws = new WebSocket(url);
    const t = setTimeout(() => { try { ws.close(); } catch {} rej(new Error('连接内置浏览器超时')); }, 12_000);
    ws.addEventListener('open', () => { clearTimeout(t); res(ws); }, {once: true});
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('无法连接内置浏览器调试端口')); }, {once: true});
  });
}

function validateProxy(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/[\r\n\0\s]/.test(s)) throw bad('代理地址格式不对。');
  let u; try { u = new URL(s); } catch { throw bad('代理地址格式不对。'); }
  if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(u.protocol)) throw bad('代理协议仅支持 http / https / socks5。');
  return u.href;
}

export function createLoginBrowser({platforms, chromePath = '', spawnImpl = spawn, wsFactory = null, now = Date.now} = {}) {
  const sessions = new Map();

  const resolveChrome = () => detectChromiumPath(chromePath);
  const available = () => ({available: Boolean(resolveChrome())});

  function broadcast(sess, event, data) {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sess.streams) {
      try { res.write(line); } catch { sess.streams.delete(res); }
    }
  }

  async function destroySession(id, reason = '') {
    const sess = sessions.get(id);
    if (!sess) return;
    sessions.delete(id);
    sess.closed = true;
    clearInterval(sess.cookieTimer);
    clearInterval(sess.pingTimer);
    clearTimeout(sess.ttlTimer);
    if (reason && !sess.done) broadcast(sess, 'closed', {reason});
    for (const res of sess.streams) { try { res.end(); } catch {} }
    sess.streams.clear();
    try { await sess.cdp?.send('Browser.close', {}, undefined, 1500); } catch {}
    try { sess.cdp?.close(); } catch {}
    if (sess.proc?.pid && process.platform !== 'win32') {
      try { process.kill(-sess.proc.pid, 'SIGKILL'); } catch {}
    }
    try { sess.proc?.kill('SIGKILL'); } catch {}
    if (sess.tmpDir) fs.rm(sess.tmpDir, {recursive: true, force: true}).catch(() => {});
  }

  async function reapExpired() {
    const t = now();
    for (const [id, s] of sessions) {
      if (s.until <= t) await destroySession(id, '登录窗口已超时关闭');
    }
  }

  async function start({platform, loginId, url, mode = 'oauth', proxyUrl = ''}) {
    await reapExpired();
    const bin = resolveChrome();
    if (!bin) throw new HttpError(503, 'NO_BROWSER', '服务器未安装内置 Chromium 浏览器。');
    if (!platform || !loginId) throw bad('缺少平台或登录会话编号。');
    const spec = BROWSER_COOKIE_SPECS[platform];
    const targetUrl = String(url || spec?.entryUrl || '').trim();
    if (!/^https?:\/\//i.test(targetUrl)) throw bad('登录地址无效。');
    const safeProxy = validateProxy(proxyUrl);

    if (sessions.size >= MAX_SESSIONS) {
      const oldest = [...sessions.values()].sort((a, b) => a.startedAt - b.startedAt)[0];
      if (oldest) await destroySession(oldest.id, '已开启新的登录窗口');
    }

    const id = crypto.randomBytes(12).toString('hex');
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `pk-browser-${id.slice(0, 8)}-`));
    const args = [
      '--headless=new',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--password-store=basic',
      `--window-size=${VIEW_W},${VIEW_H}`,
      '--lang=zh-CN',
      '--accept-lang=zh-CN,zh,en-US,en',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${tmpDir}`,
      ...(safeProxy ? [`--proxy-server=${safeProxy}`] : []),
      'about:blank',
    ];

    const proc = spawnImpl(bin, args, {stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32'});
    const killTree = () => {
      if (proc?.pid && process.platform !== 'win32') { try { process.kill(-proc.pid, 'SIGKILL'); } catch {} }
      try { proc.kill('SIGKILL'); } catch {}
    };
    const wsUrl = await new Promise((res, rej) => {
      let stderrBuf = '';
      const t = setTimeout(() => rej(new Error('内置浏览器启动超时')), 15_000);
      proc.stderr?.on('data', chunk => {
        stderrBuf += chunk.toString('utf8');
        const m = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+)/i.exec(stderrBuf);
        if (m) { clearTimeout(t); res(m[1]); }
      });
      proc.once('error', err => { clearTimeout(t); rej(err); });
      proc.once('exit', code => { clearTimeout(t); rej(new Error(`内置浏览器提前退出 (code ${code})`)); });
    }).catch(async err => {
      killTree();
      await fs.rm(tmpDir, {recursive: true, force: true}).catch(() => {});
      throw new HttpError(502, 'BROWSER_LAUNCH', err.message || '内置浏览器启动失败');
    });

    const ws = await openWs(wsUrl, wsFactory).catch(async err => {
      killTree();
      await fs.rm(tmpDir, {recursive: true, force: true}).catch(() => {});
      throw new HttpError(502, 'BROWSER_WS', err.message || '内置浏览器连接失败');
    });
    const cdp = createCdpClient(ws);

    const sess = {
      id, platform, loginId, mode: mode === 'cookie' ? 'cookie' : 'oauth',
      proc, tmpDir, cdp, startedAt: now(), until: now() + SESSION_TTL,
      streams: new Set(), pages: new Map(), activeSessionId: null,
      lastFrame: null, currentUrl: targetUrl, currentTitle: '',
      capturing: false, done: false, closed: false, lastTriedSig: '',
      cookieTimer: null, pingTimer: null, ttlTimer: null,
    };
    sessions.set(id, sess);
    proc.once('exit', () => { if (!sess.closed) void destroySession(id, '内置浏览器已退出'); });
    sess.ttlTimer = setTimeout(() => { void destroySession(id, '登录超时，已自动关闭内置浏览器'); }, SESSION_TTL);
    sess.pingTimer = setInterval(() => {
      for (const res of sess.streams) { try { res.write(': ping\n\n'); } catch { sess.streams.delete(res); } }
    }, 15_000);

    const completeCapture = async (payload, isManual = false) => {
      if (sess.done || sess.closed) return {ok: true, message: '已导入'};
      if (sess.capturing) return {ok: false, pending: true};
      sess.capturing = true;
      try {
        broadcast(sess, 'status', {text: '已检测到登录完成，正在验证并自动导入账号…'});
        await platforms.loginBack(sess.platform, sess.loginId, payload);
        let message = '已自动导入账号。';
        try {
          const st = await platforms.loginState(sess.platform, sess.loginId);
          if (st?.message) message = st.message;
        } catch {}
        sess.done = true;
        broadcast(sess, 'done', {message});
        setTimeout(() => { void destroySession(id); }, 400);
        return {ok: true, message};
      } catch (err) {
        if (isManual) throw err;
        broadcast(sess, 'status', {text: '等待你完成登录…'});
        return {ok: false, error: err?.message || String(err)};
      } finally {
        sess.capturing = false;
      }
    };
    sess.completeCapture = completeCapture;

    const switchActivePage = async (sessionId) => {
      if (!sessionId || !sess.pages.has(sessionId) || sess.activeSessionId === sessionId) return;
      const prev = sess.activeSessionId;
      sess.activeSessionId = sessionId;
      if (prev && sess.pages.has(prev)) {
        await cdp.send('Page.stopScreencast', {}, prev).catch(() => {});
      }
      await cdp.send('Page.startScreencast', {format: 'jpeg', quality: 72, maxWidth: VIEW_W, maxHeight: VIEW_H, everyNthFrame: 1}, sessionId).catch(() => {});
      void cdp.send('Page.captureScreenshot', {format: 'jpeg', quality: 75}, sessionId).then(r => {
        if (r?.data && !sess.closed && sessionId === sess.activeSessionId) {
          sess.lastFrame = r.data;
          broadcast(sess, 'frame', {data: r.data});
        }
      }).catch(() => {});
      const info = sess.pages.get(sessionId);
      if (info?.url) {
        sess.currentUrl = info.url;
        sess.currentTitle = info.title || '';
        broadcast(sess, 'meta', {url: sess.currentUrl, title: sess.currentTitle});
      }
    };

    const initPageSession = async (sessionId, targetInfo) => {
      sess.pages.set(sessionId, {targetId: targetInfo.targetId, url: targetInfo.url || '', title: targetInfo.title || ''});
      await cdp.send('Emulation.setDeviceMetricsOverride', {width: VIEW_W, height: VIEW_H, screenWidth: VIEW_W, screenHeight: VIEW_H, deviceScaleFactor: 1, mobile: false}, sessionId).catch(() => {});
      const ver = await cdp.send('Browser.getVersion').catch(() => ({}));
      const cleanUa = String(ver.userAgent || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36').replace(/HeadlessChrome\//g, 'Chrome/');
      await cdp.send('Network.setUserAgentOverride', {userAgent: cleanUa, acceptLanguage: 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7', platform: 'Linux x86_64'}, sessionId).catch(() => {});
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: "Object.defineProperty(navigator,'webdriver',{get:()=>undefined});",
      }, sessionId).catch(() => {});
      await Promise.all([
        cdp.send('Page.enable', {}, sessionId).catch(() => {}),
        cdp.send('Network.enable', {}, sessionId).catch(() => {}),
        cdp.send('Runtime.enable', {}, sessionId).catch(() => {}),
        cdp.send('Fetch.enable', {
          patterns: [
            {urlPattern: 'http://localhost*'},
            {urlPattern: 'http://127.0.0.1*'},
            {urlPattern: 'cuedev://*'},
            {urlPattern: 'cue://*'},
            {urlPattern: 'https://cue.im/login-success*'},
            {urlPattern: 'https://www.cue.im/login-success*'},
          ],
        }, sessionId).catch(() => {}),
      ]);
      await switchActivePage(sessionId);
    };

    const checkCookies = async (isManual = false) => {
      if (sess.done || sess.closed) return {ok: true};
      const all = await cdp.send('Storage.getCookies').catch(() => ({cookies: []}));
      const {list, hasAuth, sig} = filterPlatformCookies(all.cookies, sess.platform);
      if (!isManual) {
        if (!spec || !hasAuth || !list.length) return {ok: false};
        const anyReady = [...sess.pages.values()].some(p => spec.readyUrl.test(p.url || ''));
        if (!anyReady) return {ok: false};
        if (sig && sig === sess.lastTriedSig) return {ok: false};
        sess.lastTriedSig = sig;
      } else if (!list.length) {
        throw bad('当前内置浏览器里还没有检测到该平台的登录 Cookie，请先完成登录。');
      }
      return completeCapture(JSON.stringify(list), isManual);
    };
    sess.checkCookies = checkCookies;

    cdp.onEvent(msg => {
      if (sess.closed) return;
      const {method, params, sessionId} = msg;
      if (method === 'Target.attachedToTarget' && params?.targetInfo?.type === 'page') {
        void initPageSession(params.sessionId, params.targetInfo);
        return;
      }
      if (method === 'Target.detachedFromTarget') {
        const gone = params?.sessionId;
        if (gone) sess.pages.delete(gone);
        if (sess.activeSessionId === gone) {
          sess.activeSessionId = null;
          const fallback = [...sess.pages.keys()].at(-1);
          if (fallback) void switchActivePage(fallback);
        }
        return;
      }
      if (method === 'Page.screencastFrame' && sessionId === sess.activeSessionId) {
        void cdp.send('Page.screencastFrameAck', {sessionId: params.sessionId}, sessionId).catch(() => {});
        sess.lastFrame = params.data;
        broadcast(sess, 'frame', {data: params.data});
        return;
      }
      if (method === 'Fetch.requestPaused') {
        const reqUrl = params?.request?.url || '';
        if (isOAuthCallbackUrl(reqUrl, sess.platform)) {
          void cdp.send('Fetch.failRequest', {requestId: params.requestId, errorReason: 'Aborted'}, sessionId).catch(() => {});
          void completeCapture(reqUrl, false);
        } else {
          void cdp.send('Fetch.continueRequest', {requestId: params.requestId}, sessionId).catch(() => {});
        }
        return;
      }
      if (method === 'Page.loadEventFired' && sessionId === sess.activeSessionId) {
        void cdp.send('Page.captureScreenshot', {format: 'jpeg', quality: 75}, sessionId).then(r => {
          if (r?.data && !sess.closed && sessionId === sess.activeSessionId) {
            sess.lastFrame = r.data;
            broadcast(sess, 'frame', {data: r.data});
          }
        }).catch(() => {});
        if (sess.mode === 'cookie') setTimeout(() => { void checkCookies(false); }, 500);
        return;
      }
      if ((method === 'Page.frameNavigated' && !params?.frame?.parentId) || method === 'Page.navigatedWithinDocument') {
        const navUrl = method === 'Page.navigatedWithinDocument' ? (params?.url || '') : (params?.frame?.url || '');
        const info = sess.pages.get(sessionId);
        if (info && navUrl) info.url = navUrl;
        if (sessionId === sess.activeSessionId && navUrl) {
          sess.currentUrl = navUrl;
          broadcast(sess, 'meta', {url: navUrl, title: sess.currentTitle});
          if (/doubao-region-ban/i.test(navUrl)) {
            broadcast(sess, 'status', {text: '豆包网页版拦截了海外服务器 IP：请点右上角退出并切回「扫码登录」，或填写国内代理后再用内置浏览器。'});
          } else if (/^chrome-error:\/\//i.test(navUrl)) {
            broadcast(sess, 'status', {text: '服务器内置浏览器未能连上该登录页，请点「退出内置浏览器」填写代理重试，或点「外部打开登录页」用本地浏览器登录。'});
          }
        }
        if (isOAuthCallbackUrl(navUrl, sess.platform)) {
          void completeCapture(navUrl, false);
        } else if (sess.mode === 'cookie') {
          setTimeout(() => { void checkCookies(false); }, 800);
        }
        return;
      }
      if (method === 'Target.targetInfoChanged' && params?.targetInfo?.type === 'page') {
        for (const [sid, info] of sess.pages) {
          if (info.targetId === params.targetInfo.targetId) {
            info.url = params.targetInfo.url || info.url;
            info.title = params.targetInfo.title || info.title;
            if (sid === sess.activeSessionId) {
              sess.currentUrl = info.url;
              sess.currentTitle = info.title;
              broadcast(sess, 'meta', {url: info.url, title: info.title});
            }
            if (isOAuthCallbackUrl(info.url, sess.platform)) void completeCapture(info.url, false);
          }
        }
      }
    });

    await cdp.send('Target.setDiscoverTargets', {discover: true});
    await cdp.send('Target.setAutoAttach', {autoAttach: true, waitForDebuggerOnStart: false, flatten: true});
    const {targetInfos} = await cdp.send('Target.getTargets');
    let mainTarget = (targetInfos || []).find(t => t.type === 'page');
    if (!mainTarget) {
      const created = await cdp.send('Target.createTarget', {url: 'about:blank'});
      mainTarget = {targetId: created.targetId, type: 'page', url: 'about:blank', title: ''};
    }
    const {sessionId: mainSid} = await cdp.send('Target.attachToTarget', {targetId: mainTarget.targetId, flatten: true});
    await initPageSession(mainSid, mainTarget);
    await cdp.send('Page.navigate', {url: targetUrl}, mainSid);

    if (sess.mode === 'cookie') {
      sess.cookieTimer = setInterval(() => { void checkCookies(false); }, 1800);
    }

    return {id, width: VIEW_W, height: VIEW_H, url: targetUrl};
  }

  function getSession(id) {
    const sess = sessions.get(id);
    if (!sess || sess.closed) throw new HttpError(404, 'BROWSER_GONE', '内置浏览器窗口已关闭，请重新打开。');
    sess.until = Math.max(sess.until, now() + 90_000);
    return sess;
  }

  function subscribe(id, res) {
    const sess = getSession(id);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    sess.streams.add(res);
    res.on('close', () => sess.streams.delete(res));
    res.write(`event: meta\ndata: ${JSON.stringify({url: sess.currentUrl, title: sess.currentTitle, width: VIEW_W, height: VIEW_H})}\n\n`);
    if (sess.lastFrame) res.write(`event: frame\ndata: ${JSON.stringify({data: sess.lastFrame})}\n\n`);
  }

  async function input(id, body) {
    const sess = getSession(id);
    const sid = sess.activeSessionId;
    if (!sid) throw new HttpError(409, 'NO_PAGE', '页面正在加载，请稍候。');
    const type = String(body?.type || '');
    const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    if (type === 'move' || type === 'down' || type === 'up') {
      const x = clamp(body.x, VIEW_W), y = clamp(body.y, VIEW_H);
      const button = body.button === 2 ? 'right' : body.button === 1 ? 'middle' : 'left';
      const evType = type === 'move' ? 'mouseMoved' : type === 'down' ? 'mousePressed' : 'mouseReleased';
      await sess.cdp.send('Input.dispatchMouseEvent', {
        type: evType, x, y,
        button: type === 'move' ? 'none' : button,
        clickCount: type === 'move' ? 0 : Math.max(1, Number(body.clickCount) || 1),
      }, sid);
      return {ok: true};
    }
    if (type === 'wheel') {
      const x = clamp(body.x, VIEW_W), y = clamp(body.y, VIEW_H);
      await sess.cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel', x, y,
        deltaX: Math.max(-600, Math.min(600, Number(body.deltaX) || 0)),
        deltaY: Math.max(-600, Math.min(600, Number(body.deltaY) || 0)),
      }, sid);
      return {ok: true};
    }
    if (type === 'text') {
      const text = String(body.text ?? '').slice(0, 4000);
      if (text) await sess.cdp.send('Input.insertText', {text}, sid);
      return {ok: true};
    }
    if (type === 'key') {
      const k = String(body.key || '');
      const spec = SPECIAL_KEYS[k];
      const modifiers = (body.alt ? 1 : 0) | (body.ctrl ? 2 : 0) | (body.meta ? 4 : 0) | (body.shift ? 8 : 0);
      if (spec) {
        await sess.cdp.send('Input.dispatchKeyEvent', {type: 'keyDown', modifiers, ...spec}, sid);
        await sess.cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', modifiers, ...spec}, sid);
      } else if (k.length === 1) {
        if (modifiers & (2 | 4)) {
          const code = k.toUpperCase().charCodeAt(0);
          await sess.cdp.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', modifiers, key: k, windowsVirtualKeyCode: code}, sid);
          await sess.cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', modifiers, key: k, windowsVirtualKeyCode: code}, sid);
        } else {
          await sess.cdp.send('Input.insertText', {text: k}, sid);
        }
      }
      return {ok: true};
    }
    if (type === 'nav') {
      const act = String(body.action || '');
      if (act === 'back') await sess.cdp.send('Runtime.evaluate', {expression: 'history.back()'}, sid).catch(() => {});
      else if (act === 'reload') await sess.cdp.send('Page.reload', {}, sid).catch(() => {});
      return {ok: true};
    }
    throw bad('不支持的操作类型。');
  }

  async function captureNow(id) {
    const sess = getSession(id);
    if (isOAuthCallbackUrl(sess.currentUrl, sess.platform)) {
      return sess.completeCapture(sess.currentUrl, true);
    }
    return sess.checkCookies(true);
  }

  return {
    available,
    start,
    subscribe,
    input,
    captureNow,
    close: id => destroySession(id),
    closeAll: () => Promise.all([...sessions.keys()].map(id => destroySession(id))),
  };
}
