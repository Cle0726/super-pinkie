import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('native WebCollabLogin supports all four providers, OAuth popups, auto-close and persistent session keep', () => {
  const loginSwift = read('desktop/macos/pinkie/Sources/WebCollabLogin.swift');
  const deskSwift = read('desktop/macos/pinkie/Sources/BrowserDesk.swift');
  const launcherSwift = read('desktop/macos/pinkie/Sources/Launcher.swift');
  const bridgeSwift = read('desktop/macos/pinkie/Sources/LauncherWebBridge.swift');
  const browserSwift = read('desktop/macos/pinkie/Sources/LauncherBrowser.swift');
  const buildSh = read('desktop/macos/build.sh');

  for (const provider of ['case chatgpt', 'case gemini', 'case doubao', 'case deepseek']) {
    assert.ok(loginSwift.includes(provider), `WebCollabLogin missing ${provider}`);
  }
  assert.match(loginSwift, /WKWebsiteDataStore\.default\(\)/);
  assert.match(loginSwift, /WKUIDelegate/);
  assert.match(loginSwift, /WKHTTPCookieStoreObserver/);
  assert.match(loginSwift, /cookiesDidChange/);
  assert.match(loginSwift, /mediaTypesRequiringUserActionForPlayback = \.all/);
  assert.match(loginSwift, /occlusionState\.contains\(\.visible\)/);
  assert.match(loginSwift, /loadHTMLString\("", baseURL: nil\)/);
  assert.doesNotMatch(loginSwift, /NSVisualEffectView/);
  assert.match(loginSwift, /createWebViewWith configuration:/);
  assert.match(loginSwift, /webViewDidClose/);
  assert.match(loginSwift, /hasSavedSession/);
  assert.match(loginSwift, /allSavedSessions/);
  assert.match(loginSwift, /hasAuthCookie/);
  assert.match(loginSwift, /已登录，关闭并保持/);
  assert.match(loginSwift, /登录成功！已保存会员会话，即将自动关闭/);
  assert.match(loginSwift, /applicationNameForUserAgent = "Version\/17\.6 Safari\/605\.1\.15"/);
  assert.match(deskSwift, /func ensureSignedIn\(/);
  assert.match(deskSwift, /else if op == "login"/);
  assert.match(deskSwift, /else if op == "ensure-login"/);
  assert.match(launcherSwift, /controller\.add\(self, name: "pinkieWebCollabLogin"\)/);
  assert.match(bridgeSwift, /if message\.name == "pinkieWebCollabLogin"/);
  assert.match(browserSwift, /func notifyWebCollabLogin\(/);
  assert.match(browserSwift, /pinkie:web-collab-login/);
  assert.match(buildSh, /WebCollabLogin\.swift/);
});

test('tray exposes direct login buttons and toggling providers triggers ensure-login without touching laolaoBrowserWorkspace', () => {
  const trayJs = read('ui/injections/laolao-composer-tray.js');
  const collabJs = read('ui/injections/laolao-web-collab.js');
  const gptJs = read('ui/injections/laolao-web-gpt-collab.js');

  assert.match(trayJs, /pk-web-auth-svg/);
  assert.match(trayJs, /已登录 ChatGPT 会员账号/);
  assert.match(trayJs, /pinkie:web-login/);
  assert.match(gptJs, /data-action="login-chatgpt"/);
  assert.match(gptJs, /@keyframes pk-web-gleam/);
  assert.doesNotMatch(gptJs, /pk-web-gleam[^;}]*infinite/);
  assert.match(gptJs, /pinkieWebCollabLogin\?\.postMessage\(\{action: "ensure-login", provider: "chatgpt"\}\)/);

  // Exercise laolao-web-collab.js in a minimal DOM sandbox to verify login calls & toast.
  const loginMessages = [];
  const workspaceMessages = [];
  const toasts = [];
  const winListeners = new Map();
  const makeNode = (tag) => {
    const listeners = new Map();
    const attrs = new Map();
    const classes = new Set();
    const children = [];
    return {
      tagName: tag.toUpperCase(),
      dataset: {},
      children,
      hidden: false,
      title: '',
      textContent: '',
      classList: {
        toggle(name, force) { force ? classes.add(name) : classes.delete(name); },
        contains(name) { return classes.has(name); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
      dispatch(type, detail) { for (const fn of listeners.get(type) || []) fn({detail}); },
      appendChild(child) { children.push(child); return child; },
      querySelector(sel) {
        const m = sel.match(/^\[data-web-provider="([^"]+)"\]$/);
        if (m) return children.find(c => c.dataset.webProvider === m[1]) || null;
        return null;
      },
      closest() { return null; },
    };
  };
  const storage = new Map();
  const sandbox = {
    URL,
    TextEncoder,
    setTimeout: () => 1,
    clearTimeout: () => {},
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    document: {
      documentElement: {dataset: {}},
      createElement: makeNode,
      querySelectorAll: () => [],
    },
    window: {
      webkit: {
        messageHandlers: {
          pinkieWebCollabLogin: {postMessage: m => loginMessages.push({...m})},
          laolaoBrowserWorkspace: {postMessage: m => workspaceMessages.push({...m})},
        },
      },
      addEventListener(type, fn) { (winListeners.get(type) || winListeners.set(type, []).get(type)).push(fn); },
    },
  };
  vm.runInNewContext(collabJs, sandbox);
  let syncCount = 0;
  const actions = makeNode('div');
  const collab = sandbox.window.Pinkie.webCollab.create({
    sessionKey: () => 'agent:main:test',
    storageKey: () => 'laolao:web-gpt-collab:agent:main:test',
    sync: () => { syncCount += 1; collab.render(actions, false); },
    canSwitch: () => true,
    control: async () => ({}),
    toast: msg => toasts.push(msg),
    wait: async () => {},
    rpc: () => async () => ({ok: true}),
    bridge: () => sandbox.window.webkit.messageHandlers.laolaoBrowserWorkspace,
  });
  collab.render(actions, false);

  // Boot queries status ONCE via pinkieWebCollabLogin (zero laolaoBrowserWorkspace calls).
  assert.deepEqual(loginMessages, [{action: 'status', provider: ''}]);
  assert.deepEqual(workspaceMessages, []);

  const geminiBtn = actions.querySelector('[data-web-provider="gemini"]');
  assert.ok(geminiBtn, 'Gemini provider button rendered');
  // Toggle ON -> triggers ensure-login via pinkieWebCollabLogin, NOT laolaoBrowserWorkspace.
  geminiBtn.dispatch('click');
  assert.deepEqual(loginMessages.at(-1), {action: 'ensure-login', provider: 'gemini'});
  assert.deepEqual(workspaceMessages, []);
  // Explicit login button -> triggers login via pinkieWebCollabLogin.
  geminiBtn.dispatch('pinkie:web-login');
  assert.deepEqual(loginMessages.at(-1), {action: 'login', provider: 'gemini'});
  // Native login-completed event -> marks signed-in SVG badge, one-shot gleam flag, and toast.
  for (const fn of winListeners.get('pinkie:web-collab-login') || []) {
    fn({detail: {provider: 'gemini', label: 'Gemini', loggedIn: true, closed: true, sessions: {gemini: true}}});
  }
  assert.equal(geminiBtn.dataset.webSignedIn, '1');
  assert.equal(geminiBtn.dataset.webJustSigned, '1');
  assert.match(geminiBtn.innerHTML || '', /pk-web-auth-svg/);
  assert.ok(syncCount >= 1);
  assert.ok(toasts.some(t => t.includes('Gemini') && t.includes('保持会员会话')), `unexpected toasts: ${toasts}`);
});
