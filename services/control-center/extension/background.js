// 碧琪登录助手 background service worker：
// 1. 仅响应来自 Super Pinkie 中控台（api.cle0726.cv/console/ 或本机 localhost/127.0.0.1）的显式请求
// 2. Cookie 类平台（Google Flow / 豆包 / Muse / Hark / Cue / Dot）：一键抓取 HttpOnly 登录态，或打开登录页后监听登录完成自动回传
// 3. OAuth 类平台（Codex / Claude / Gemini / Antigravity / Dot / Cue / xAI / Kimi / Kiro / CodeBuddy / Cursor）：自动拦截 localhost / cuedev:// 回调并自动提交，免手动复制地址
// 全程不落盘、不外传第三方，只回传给发起登录的那个中控台标签页。

const CONSOLE_RE = /^(https:\/\/api\.cle0726\.cv\/console\/|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/console\/)/i;

const COOKIE_PLATFORMS = {
  flow: {
    name: 'Google Flow',
    urls: ['https://flow.google.com/projects', 'https://labs.google/fx/tools/flow'],
    domains: ['flow.google.com', 'labs.google', 'google.com'],
    authNames: ['SID', '__Secure-1PSID', '__Secure-3PSID', 'SAPISID', '__Secure-1PAPISID', '__Secure-3PAPISID', '__Secure-next-auth.session-token'],
    keepGoogle: new Set(['SID', 'HSID', 'SSID', 'APISID', 'SAPISID', 'NID', 'OSID', '__Secure-OSID', '__Secure-1PSID', '__Secure-3PSID', '__Secure-1PAPISID', '__Secure-3PAPISID', '__Secure-1PSIDTS', '__Secure-3PSIDTS', '__Secure-1PSIDCC', '__Secure-3PSIDCC', 'SIDCC', '1P_JAR']),
    readyUrl: /^https:\/\/(?:flow\.google\.com|labs\.google\/fx\/tools\/flow)/i,
    loginUrl: 'https://accounts.google.com/AccountChooser?continue=https%3A%2F%2Fflow.google.com%2F',
    entryUrl: 'https://flow.google.com/',
  },
  doubao: {
    name: '豆包（小豆）',
    urls: ['https://www.doubao.com/chat/', 'https://api-normal.doubao.com/'],
    domains: ['doubao.com'],
    authNames: ['sessionid', 'sid_tt', 'sessionid_ss'],
    readyUrl: /^https:\/\/www\.doubao\.com\//i,
    loginUrl: 'https://www.doubao.com/chat/',
    entryUrl: 'https://www.doubao.com/chat/',
  },
  muse: {
    name: 'Muse · Meta',
    urls: ['https://muse.ai/'],
    domains: ['muse.ai', 'metaaivm.com'],
    authNames: ['__Secure-authjs.session-token', 'authjs.session-token', '__Secure-next-auth.session-token', 'session', 'connect.sid', 'muse_session', 'c_user'],
    anyNonEmptyMin: 2,
    readyUrl: /^https:\/\/muse\.ai\/(?!login|signin|auth)/i,
    loginUrl: 'https://muse.ai/',
    entryUrl: 'https://muse.ai/',
  },
  hark: {
    name: 'Hark',
    urls: ['https://app.hark.com/'],
    domains: ['app.hark.com', 'hark.com'],
    authNames: ['__Secure-better-auth.session_token', 'better-auth.session_token', 'hark_session', 'session_token'],
    readyUrl: /^https:\/\/app\.hark\.com\/(?!login|signin|auth)/i,
    loginUrl: 'https://app.hark.com/login',
    entryUrl: 'https://app.hark.com/login',
  },
  cue: {
    name: 'Cue · Manus',
    urls: ['https://cue.im/', 'https://api.manus.im/'],
    domains: ['cue.im', 'manus.im'],
    authNames: ['cue_session_id', 'session_id'],
    readyUrl: /^https:\/\/(?:www\.)?cue\.im\/(?!login(?:\?|$))/i,
    loginUrl: 'https://cue.im/login',
    entryUrl: 'https://cue.im/',
  },
  dot: {
    name: 'ChatGPT · Dot',
    urls: ['https://chatgpt.com/'],
    domains: ['chatgpt.com', 'chat.openai.com'],
    authNames: ['__Secure-next-auth.session-token', 'next-auth.session-token', '__Secure-next-auth.session-token.0'],
    readyUrl: /^https:\/\/chatgpt\.com\//i,
    loginUrl: 'https://chatgpt.com/',
    entryUrl: 'https://chatgpt.com/',
  },
};

const active = new Map(); // tabId -> { consoleTabId, platform, mode, loginId, initialSig, timer, settled }

async function collectCookies(platform) {
  const spec = COOKIE_PLATFORMS[platform];
  if (!spec) return { list: [], hasAuth: false, sig: '' };
  const byKey = new Map();
  const add = (c) => {
    if (!c?.name || !c?.value) return;
    const dom = String(c.domain || '').toLowerCase().replace(/^\.+/, '');
    if (platform === 'flow' && (dom === 'google.com' || dom.endsWith('.google.com')) && !dom.includes('flow.google')) {
      if (!spec.keepGoogle.has(c.name)) return;
    }
    byKey.set(`${c.domain}|${c.name}`, { name: c.name, value: c.value, domain: c.domain, path: c.path || '/' });
  };
  for (const url of spec.urls) {
    const items = await chrome.cookies.getAll({ url }).catch(() => []);
    for (const c of items) add(c);
  }
  for (const domain of spec.domains) {
    const items = await chrome.cookies.getAll({ domain }).catch(() => []);
    for (const c of items) add(c);
  }
  const list = [...byKey.values()];
  const lowerNames = new Set(list.map((c) => c.name.toLowerCase()));
  const hasNamedAuth = spec.authNames.some((n) => lowerNames.has(n.toLowerCase()));
  const hasAuth = hasNamedAuth || (spec.anyNonEmptyMin && list.length >= spec.anyNonEmptyMin && list.some((c) => /sess|auth|token|sid|user/i.test(c.name)));
  const sig = list
    .filter((c) => spec.authNames.some((n) => n.toLowerCase() === c.name.toLowerCase()) || /sess|auth|token|sid/i.test(c.name))
    .map((c) => `${c.name}=${c.value.slice(0, 12)}:${c.value.length}`)
    .sort()
    .join('|');
  return { list, hasAuth, sig };
}

function finishSession(tabId, payload, { closeTab = true } = {}) {
  const sess = active.get(tabId);
  if (!sess || sess.settled) return;
  sess.settled = true;
  clearInterval(sess.timer);
  active.delete(tabId);
  chrome.tabs.sendMessage(sess.consoleTabId, {
    type: 'PINKIE_EXT_EVENT',
    event: 'captured',
    loginId: sess.loginId,
    platform: sess.platform,
    payload,
  }).catch(() => {});
  chrome.tabs.update(sess.consoleTabId, { active: true }).catch(() => {});
  if (closeTab) {
    setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 350);
  }
}

function isOAuthCallbackUrl(url, platform) {
  if (!url || typeof url !== 'string') return false;
  if (/^(?:cuedev|cue):\/\//i.test(url)) return true;
  if (/^https?:\/\/(?:www\.)?cue\.im\/login-success\b/i.test(url) && /[?&](?:token|login_code)=/i.test(url)) return true;
  if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(url)) {
    if (CONSOLE_RE.test(url)) return false;
    return /[?&](?:code|token|access_token|error)=/i.test(url) || /callback|oauth/i.test(url);
  }
  if (platform === 'claude' && /code=.*#/.test(url)) return true;
  return false;
}

async function checkCookieTab(tabId, currentUrl = '') {
  const sess = active.get(tabId);
  if (!sess || sess.settled || sess.mode !== 'cookie') return;
  const spec = COOKIE_PLATFORMS[sess.platform];
  if (!spec) return;
  if (Date.now() - sess.openedAt > 10 * 60_000) {
    clearInterval(sess.timer);
    active.delete(tabId);
    return;
  }
  const url = currentUrl || (await chrome.tabs.get(tabId).catch(() => null))?.url || '';
  if (!spec.readyUrl.test(url)) return;
  const { list, hasAuth, sig } = await collectCookies(sess.platform);
  if (!hasAuth) return;
  // 如果打开登录页前本来没登录，现在有了就立刻抓；如果本来就登录过，等账号/Cookie 发生变化或用户离开登录页超过 2 秒再抓
  const changed = !sess.initialSig || (sig && sig !== sess.initialSig);
  const returnedFromAuth = sess.sawAuthPage && Date.now() - sess.openedAt > 1500;
  if (changed || returnedFromAuth) {
    finishSession(tabId, JSON.stringify(list), { closeTab: true });
  }
}

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.frameId !== 0) return;
  const sess = active.get(details.tabId);
  if (!sess || sess.settled) return;
  if (isOAuthCallbackUrl(details.url, sess.platform)) {
    finishSession(details.tabId, details.url, { closeTab: true });
    return;
  }
  if (/accounts\.google\.com|passport\.|\/login\b|\/signin\b|auth\.openai\.com/i.test(details.url)) {
    sess.sawAuthPage = true;
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const sess = active.get(tabId);
  if (!sess || sess.settled) return;
  const url = changeInfo.url || tab?.url || '';
  if (isOAuthCallbackUrl(url, sess.platform)) {
    finishSession(tabId, url, { closeTab: true });
    return;
  }
  if (/accounts\.google\.com|passport\.|\/login\b|\/signin\b|auth\.openai\.com/i.test(url)) {
    sess.sawAuthPage = true;
  }
  if (sess.mode === 'cookie' && changeInfo.status === 'complete') {
    void checkCookieTab(tabId, url);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  const sess = active.get(tabId);
  if (!sess) return;
  clearInterval(sess.timer);
  active.delete(tabId);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // 1. 来自中控台页面的自动登录/抓 Cookie 请求
  if (msg?.type === 'PINKIE_EXT_REQ') {
    const fromUrl = sender.tab?.url || '';
    if (!CONSOLE_RE.test(fromUrl)) {
      sendResponse({ ok: false, error: '仅允许 Super Pinkie 中控台调用本插件。' });
      return false;
    }
    (async () => {
      if (msg.action === 'ping') {
        sendResponse({ ok: true, payload: { version: chrome.runtime.getManifest().version } });
        return;
      }
      if (msg.action === 'grab-cookies') {
        const { list, hasAuth } = await collectCookies(msg.platform);
        if (!hasAuth || !list.length) {
          sendResponse({ ok: false, error: '当前浏览器还没有该平台的登录态，请先点「打开网页登录」完成登录。' });
          return;
        }
        sendResponse({ ok: true, payload: JSON.stringify(list) });
        return;
      }
      if (msg.action === 'start-login') {
        const mode = msg.mode === 'cookie' ? 'cookie' : 'oauth';
        const spec = COOKIE_PLATFORMS[msg.platform];
        const targetUrl = msg.url || spec?.loginUrl || spec?.entryUrl;
        if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
          sendResponse({ ok: false, error: '无效的登录地址。' });
          return;
        }
        const before = mode === 'cookie' ? await collectCookies(msg.platform) : { sig: '' };
        const tab = await chrome.tabs.create({ url: targetUrl, active: true });
        const sess = {
          consoleTabId: sender.tab.id,
          platform: msg.platform,
          mode,
          loginId: msg.loginId,
          initialSig: before.sig,
          sawAuthPage: /accounts\.google\.com|\/login\b|\/signin\b|auth\./i.test(targetUrl),
          openedAt: Date.now(),
          settled: false,
          timer: null,
        };
        if (mode === 'cookie') {
          sess.timer = setInterval(() => { void checkCookieTab(tab.id); }, 2000);
        }
        active.set(tab.id, sess);
        sendResponse({ ok: true, payload: { tabId: tab.id } });
        return;
      }
      if (msg.action === 'cancel-login') {
        for (const [tid, s] of active) {
          if (s.loginId === msg.loginId) { clearInterval(s.timer); active.delete(tid); }
        }
        sendResponse({ ok: true });
        return;
      }
      sendResponse({ ok: false, error: '未知操作。' });
    })().catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  // 2. 来自扩展图标 Popup 的检测/一键导入
  if (msg?.type === 'PINKIE_POPUP_REQ') {
    (async () => {
      if (msg.action === 'detect') {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const url = tab?.url || '';
        const match = Object.entries(COOKIE_PLATFORMS).find(([, spec]) => spec.domains.some((d) => {
          try { const h = new URL(url).hostname.toLowerCase(); return h === d || h.endsWith(`.${d}`); } catch { return false; }
        }));
        const all = {};
        for (const [id, spec] of Object.entries(COOKIE_PLATFORMS)) {
          const { hasAuth } = await collectCookies(id);
          all[id] = { name: spec.name, hasAuth };
        }
        sendResponse({ ok: true, current: match ? match[0] : null, platforms: all });
        return;
      }
      if (msg.action === 'open-console') {
        const target = `https://api.cle0726.cv/console/#/pools${msg.platform ? `/${msg.platform}` : ''}`;
        const existing = await chrome.tabs.query({ url: 'https://api.cle0726.cv/console/*' });
        if (existing.length) {
          await chrome.tabs.update(existing[0].id, { active: true, url: target });
        } else {
          await chrome.tabs.create({ url: target, active: true });
        }
        sendResponse({ ok: true });
        return;
      }
    })().catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  return false;
});
