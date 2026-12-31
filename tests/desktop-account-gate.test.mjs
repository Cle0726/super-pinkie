// 桌面账号门户（登录 / 邀请信注册 / 找回密码）与 Free 升档封蜡动效回归测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GATE_JS = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-account-gate.js'), 'utf8');
const GATE_CSS = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-account-gate.css'), 'utf8');
const OFFICIAL_JS = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-official-service.js'), 'utf8');
const HEAD_HTML = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-head.fragment.html'), 'utf8');
const REGIONS = JSON.parse(fs.readFileSync(path.join(ROOT, 'ui/injections/regions.json'), 'utf8'));
const SMOKE_PY = fs.readFileSync(path.join(ROOT, 'tools/windows-smoke/smoke.py'), 'utf8');

function makeNode(tag = 'div', ns = '') {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const slots = new Map();
  const node = {
    tagName: String(tag).toUpperCase(),
    namespaceURI: ns,
    id: '',
    className: '',
    textContent: '',
    dataset: {},
    style: {},
    children,
    parentNode: null,
    get isConnected() {
      let cur = node;
      while (cur) {
        if (cur._isRootBody) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    toggleAttribute(k, force) {
      const next = force === undefined ? !attrs.has(k) : Boolean(force);
      if (next) attrs.set(k, ''); else attrs.delete(k);
      return next;
    },
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) || []) fn(event);
    },
    append(...items) {
      for (const item of items) {
        if (item && typeof item === 'object') { item.parentNode = node; children.push(item); }
      }
    },
    appendChild(item) { node.append(item); return item; },
    replaceChildren(...items) {
      for (const c of children) c.parentNode = null;
      children.length = 0;
      node.append(...items);
    },
    insertBefore(item) { node.append(item); return item; },
    remove() {
      if (!node.parentNode) return;
      const idx = node.parentNode.children.indexOf(node);
      if (idx >= 0) node.parentNode.children.splice(idx, 1);
      node.parentNode = null;
    },
    focus() {},
    get firstElementChild() { return children[0] || slots.get('__form__') || null; },
    set innerHTML(html) {
      node._innerHTML = String(html);
      if (node._innerHTML.includes('<form')) {
        const form = makeNode('form');
        form.elements = [];
        slots.set('__form__', form);
        children.length = 0;
        children.push(form);
        form.parentNode = node;
      }
    },
    get innerHTML() { return node._innerHTML || ''; },
    querySelector(sel) {
      if (sel === '.pinkie-gate__join') return children.find(c => c.className === 'pinkie-gate__join') || null;
      if (!slots.has(sel)) slots.set(sel, makeNode(sel.includes('button') ? 'button' : 'div'));
      return slots.get(sel);
    },
    querySelectorAll() { return []; },
  };
  return node;
}

function loadGate({search = '', pathname = '/chat', rpc, splash = false, feedback = false} = {}) {
  const storage = new Map();
  const body = makeNode('body');
  body._isRootBody = true;
  const docEl = makeNode('html');
  const winListeners = new Map();
  const timers = [];
  const gwCalls = [];

  const document = {
    readyState: 'complete',
    documentElement: docEl,
    body,
    activeElement: null,
    createElement: (tag) => makeNode(tag),
    createElementNS: (ns, tag) => makeNode(tag, ns),
    getElementById(id) {
      if (id === 'laolao-splash' && splash) return makeNode('div');
      if (id === 'pinkie-feedback-onboarding' && feedback) return makeNode('div');
      return body.children.find((c) => c.id === id) || null;
    },
    querySelector(sel) {
      if (sel === '#pinkie-account-gate') return body.children.find((c) => c.id === 'pinkie-account-gate') || null;
      return null;
    },
    addEventListener() {},
  };

  const win = {
    Pinkie: {official: {loadSerif() {}, syncAfterAuth() {}}},
    location: {search, pathname, hash: '', assign() {}},
    __pinkieAsset: (p) => `${p}?v=deadbeef01`,
    __laolaoSidebar: {
      gwRequest: async (method, params = {}) => {
        gwCalls.push({method, params});
        return rpc ? rpc(method, params) : {};
      },
    },
    addEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      list.push(fn);
      winListeners.set(type, list);
    },
    dispatchEvent(event) {
      for (const fn of winListeners.get(event.type) || []) fn(event);
    },
    matchMedia: () => ({matches: false}),
  };

  const sandbox = {
    window: win,
    document,
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
    },
    AbortController,
    setTimeout: (fn, ms) => {
      const handle = {fn, ms, cleared: false};
      timers.push(handle);
      return handle;
    },
    clearTimeout: (handle) => { if (handle) handle.cleared = true; },
    requestAnimationFrame: (fn) => fn(),
    matchMedia: win.matchMedia,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Promise,
    Error,
  };
  win.window = win;
  vm.runInNewContext(GATE_JS, sandbox, {filename: 'laolao-account-gate.js'});
  return {
    gate: win.Pinkie.accountGate,
    win,
    document,
    body,
    storage,
    gwCalls,
    timers,
    setSplash: (v) => { splash = v; },
    setFeedback: (v) => { feedback = v; },
    flushTimers() {
      const pending = timers.splice(0, timers.length);
      for (const t of pending) if (!t.cleared) t.fn();
    },
  };
}

for (const fallback of [false, true]) {
  test('support is optional, collapsed and renders only the original QR and name; fallback=' + fallback, async () => {
    const membership = {plan: 'free', name: '免费', usedPercent: 12, plans: []};
    const {win, document} = loadGate({rpc: async () => ({loggedIn: true, membership})});
    delete win.Pinkie.official;
    if (fallback) delete win.Pinkie.accountGate;
    win.Pinkie.resetCard = () => ({isBusy: () => false, offer() {}, renderGifts() {}});
    const support = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-plans-support.js'), 'utf8');
    assert.ok(HEAD_HTML.includes('/laolao-plans-support.js?v=@hash'));
    vm.runInNewContext(support, {window: win});
    vm.runInNewContext(OFFICIAL_JS, {window: win, document, CustomEvent, setTimeout() {}});
    const nodes = n => [n, ...n.children.flatMap(nodes)];
    const open = async payment => {
      membership.payment = payment;
      await win.Pinkie.official.refresh();
      win.Pinkie.membership.openPlans();
      const sheet = document.getElementById('pinkie-plans').firstElementChild;
      return sheet.children.find(n => n.className === 'pinkie-plans__support');
    };
    assert.equal(await open(undefined), undefined);
    assert.equal(await open([]), undefined);
    assert.equal(await open([{name: '微信', qr: 'https://example.org/qr'}]), undefined);
    const qr = 'data:image/png;base64,QUJDRA==';
    const section = await open([{name: '微信', qr, account: 'private-account', note: 'private-note'}]);
    const [toggle, detail] = section.children;
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(detail.hidden, true);
    assert.match(toggle.innerHTML, /<svg/);
    toggle.dispatchEvent({type: 'click'});
    assert.equal(detail.hidden, false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    const all = nodes(section);
    const text = all.map(n => n.textContent + n.innerHTML).join('');
    assert.match(text, /支持碧琪 · 请吃块小蛋糕/);
    assert.match(text, /收起收款码/);
    assert.doesNotMatch(text, /private-|复制/);
    assert.deepEqual(all.filter(n => n.tagName === 'IMG').map(n => n.src), [qr]);
    assert.deepEqual(all.filter(n => n.tagName === 'FIGCAPTION').map(n => n.textContent), ['微信']);
    assert.equal(nodes(detail).some(n => ['BUTTON', 'TABLE'].includes(n.tagName)), false);
    toggle.dispatchEvent({type: 'click'});
    assert.equal(detail.hidden, true);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    all.find(n => n.tagName === 'IMG').dispatchEvent({type: 'error'});
    assert.equal(section.parentNode, null, 'never leave an empty support section after a decode failure');
  });
}

test('head fragment, regions.json, webp art, official service and smoke wiring are intact', () => {
  const cssIdx = HEAD_HTML.indexOf('/laolao-account-gate.css?v=@hash');
  const offIdx = HEAD_HTML.indexOf('/laolao-official-service.js?v=@hash');
  const jsIdx = HEAD_HTML.indexOf('/laolao-account-gate.js?v=@hash');
  assert.ok(cssIdx > 0 && offIdx > 0 && jsIdx > offIdx, 'account gate CSS/JS must load via ?v=@hash after official service');

  const settings = REGIONS.regions.find((r) => r.id === 'settings');
  assert.ok(settings?.files.includes('laolao-account-gate.css'));
  assert.ok(settings?.files.includes('laolao-account-gate.js'));

  for (const scene of ['desk', 'desk-night', 'letter', 'letter-night']) {
    const name = 'pinkie-account-' + scene + '.webp';
    const buf = fs.readFileSync(path.join(ROOT, 'ui/assets', name));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', `${name} must be RIFF WebP`);
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', `${name} must be WEBP`);
    assert.equal(buf.toString('ascii', 12, 16), 'VP8X');
    assert.ok(buf[20] & 0x10, name + ' must have alpha');
    assert.equal(buf.readUIntLE(24, 3), buf.readUIntLE(27, 3), name + ' must be square');
  }

  assert.match(OFFICIAL_JS, /Pinkie\.accountGate\?\.openLogin/);
  assert.match(OFFICIAL_JS, /Pinkie\.accountGate\?\.renderPlansSheet/);
  assert.match(OFFICIAL_JS, /syncAfterAuth/);
  assert.match(GATE_CSS, /#pinkie-account-gate\s*\{[\s\S]*isolation:\s*isolate/);
  assert.doesNotMatch(GATE_CSS, /\.pinkie-gate__frame\s*\{[^}]*z-index:/);
  assert.match(GATE_CSS, /#pinkie-plans/);
  assert.match(SMOKE_PY, /#pinkie-account-gate/);
  assert.match(SMOKE_PY, /\[data-action="skip"\]/);
  assert.ok(HEAD_HTML.includes('<!-- Study desk:'), 'head fragment must preserve <!-- Study desk: marker for harness');
});

test('each account view selects one scene even before styles load or while paused', async () => {
  const {gate, document, win} = loadGate({rpc: async () => ({open: true, loggedIn: true, ok: true})});
  const root = gate.openLogin();
  const art = root.querySelector('.pinkie-gate__art');
  const content = root.querySelector('[data-slot="content"]');
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const check = (view, scene) => {
    assert.equal(root.dataset.view, view);
    assert.equal(art.dataset.scene, scene);
    assert.equal(root.innerHTML.match(/class="pinkie-gate__art"/g)?.length, 1);
    assert.doesNotMatch(root.innerHTML, /<img\b|<picture\b|style="[^"]*background/i);
  };
  const click = node => node.dispatchEvent({type: 'click'});
  const submit = async () => {
    content.firstElementChild.dispatchEvent({type: 'submit', preventDefault() {}});
    await settle();
  };
  await settle();
  check('login', 'desk');
  document.hidden = true;
  win.dispatchEvent({type: 'blur'});
  click(content.children.at(-1).children[0]);
  check('signup', 'letter');
  root.querySelector('[data-field="email"]').value = 'test@example.org';
  root.querySelector('[data-field="invite"]').value = 'invite';
  await submit();
  check('code', 'letter');
  click(root.querySelector('[data-slot="switch"]').children[0]);
  click(content.firstElementChild.children[0].children[0]);
  check('forgot', 'letter');
  root.querySelector('[data-field="email"]').value = 'test@example.org';
  await submit();
  check('reset-sent', 'letter');
  click(content.children[0]);
  check('login', 'desk');
  root.querySelector('[data-field="username"]').value = 'tester';
  root.querySelector('[data-field="password"]').value = 'fixture-only';
  await submit();
  check('done', 'desk');
});

test('night uses separately lit, versioned artwork without inversion or blending modes', () => {
  const root = loadGate().gate.openLogin();
  assert.match(root.innerHTML, /Super Pinkie/);
  assert.doesNotMatch(root.innerHTML, /超級碧琪/);
  for (const scene of ['desk', 'letter']) {
    for (const time of ['day', 'night']) {
      const file = 'pinkie-account-' + scene + (time === 'night' ? '-night' : '') + '.webp';
      assert.ok(root.innerHTML.includes('--' + scene + '-' + time + ": url('/" + file + "?v=deadbeef01')"));
      assert.ok(GATE_CSS.includes('--' + time + '-art: var(--' + scene + '-' + time + ')'));
    }
  }
  assert.match(GATE_CSS, /--still-art:\s*var\(--night-art\)/);
  assert.doesNotMatch(GATE_CSS + GATE_JS, /\b(?:invert|hue-rotate)\s*\(|(?:mix|background)-blend-mode/i);
});

test('thinking animation deduplication keeps Three.js C.le. stage and suppresses legacy pinkie-status and reading dots', () => {
  const procCss = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-process-card.css'), 'utf8');
  const procJs = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-process-card.js'), 'utf8');
  assert.match(procCss, /\.pinkie-status\s*\{\s*display:\s*none;/, 'legacy .pinkie-status pill must stay hidden so it never duplicates C.le.');
  assert.match(procCss, /\.pinkie-process:is\(\[data-live="1"\],\s*\[data-cle-run\]\)[\s\S]*\.chat-reading-indicator\)\s*\{\s*display:\s*none !important;/);
  assert.match(procJs, /if \(!rect\.width && !rect\.height\) return;/, 'confetti burst must skip hidden status pills');
});

test('upgradeTarget only celebrates confirmed Free -> paid upgrades for the same active user', () => {
  const {gate} = loadGate();
  const plans = [
    {id: 'free', name: 'Free', times: 1},
    {id: 'plus', name: 'Plus', times: 5},
    {id: 'pro', name: 'Pro', times: 20},
    {id: 'max', name: 'Max', times: 100},
  ];
  const freeBefore = {loggedIn: true, expired: false, username: 'alice', membership: {plan: 'free'}};
  const plusAfter = {loggedIn: true, expired: false, username: 'alice', membership: {plan: 'plus', plans}};

  assert.deepEqual(gate.upgradeTarget(freeBefore, plusAfter), {id: 'plus', name: 'Plus', times: 5});
  assert.equal(gate.upgradeTarget(freeBefore, {...plusAfter, error: {code: 'FAIL'}}), null);
  assert.equal(gate.upgradeTarget(freeBefore, {...plusAfter, expired: true}), null);
  assert.equal(gate.upgradeTarget({...freeBefore, expired: true}, plusAfter), null);
  assert.equal(gate.upgradeTarget(freeBefore, {...plusAfter, username: 'bob'}), null);
  assert.equal(gate.upgradeTarget({...freeBefore, membership: {plan: 'plus'}}, {...plusAfter, membership: {plan: 'pro', plans}}), null);
  assert.equal(gate.upgradeTarget(freeBefore, {...plusAfter, membership: {plan: 'plus', plans: [{id: 'plus', name: 'Plus', times: 1}]}}), null);

  assert.match(gate.engravingHtml(20, 100), /pinkie-plans__tower/);
  assert.equal(gate.sealElement().className, 'pinkie-plans__wax');
});

test('checkAutoOpen only opens when loggedIn is false AND needsSetup is true, never on empty fixture replies', async () => {
  // Fixture gateway returning {} must never auto-open (protects visual baselines).
  const fixture = loadGate({rpc: async () => ({})});
  assert.equal(await fixture.gate.checkAutoOpen(), false);
  assert.equal(fixture.gate.isOpen(), false);

  // Logged-in user or user with own model configured must never auto-open.
  const loggedIn = loadGate({
    rpc: async (m) => m === 'pinkie.official.status' ? {loggedIn: true} : {needsSetup: true},
  });
  assert.equal(await loggedIn.gate.checkAutoOpen(), false);
  assert.equal(loggedIn.gate.isOpen(), false);

  const hasOwnModel = loadGate({
    rpc: async (m) => m === 'pinkie.official.status' ? {loggedIn: false} : {needsSetup: false},
  });
  assert.equal(await hasOwnModel.gate.checkAutoOpen(), false);
  assert.equal(hasOwnModel.gate.isOpen(), false);

  // Dock / settings routes must never auto-open.
  const dock = loadGate({
    search: '?laolao-dock=1',
    rpc: async (m) => m === 'pinkie.official.status' ? {loggedIn: false} : {needsSetup: true},
  });
  assert.equal(await dock.gate.checkAutoOpen(), false);

  const settings = loadGate({
    pathname: '/settings/general',
    rpc: async (m) => m === 'pinkie.official.status' ? {loggedIn: false} : {needsSetup: true},
  });
  assert.equal(await settings.gate.checkAutoOpen(), false);

  // Fresh install (loggedIn: false + needsSetup: true) opens the full-screen gate with versioned WebP assets.
  const fresh = loadGate({
    rpc: async (m) => {
      if (m === 'pinkie.official.status') return {loggedIn: false};
      if (m === 'pinkie.modelSetup.list') return {needsSetup: true};
      if (m === 'pinkie.official.signupStatus') return {open: true};
      return {ok: true, isRelease: false, asked: true};
    },
  });
  assert.equal(await fresh.gate.checkAutoOpen(), true);
  assert.equal(fresh.gate.isOpen(), true);
  const root = fresh.document.getElementById('pinkie-account-gate');
  assert.ok(root, '#pinkie-account-gate should mount into document.body');
  assert.match(root.innerHTML, /pinkie-account-desk\.webp\?v=deadbeef01/);
  assert.match(root.innerHTML, /pinkie-account-letter\.webp\?v=deadbeef01/);

  // Dismissing persists to sessionStorage so subsequent auto checks do not re-open in the same session.
  fresh.gate.close({dismiss: true});
  assert.equal(fresh.gate.isOpen(), false);
  assert.equal(fresh.storage.get('pinkie:account-gate-dismissed'), '1');
  assert.equal(await fresh.gate.checkAutoOpen(), false);
});

test('checkAutoOpen waits for feedback onboarding modal before displaying the account gate', async () => {
  const env = loadGate({
    feedback: true,
    rpc: async (m) => {
      if (m === 'pinkie.official.status') return {loggedIn: false};
      if (m === 'pinkie.modelSetup.list') return {needsSetup: true};
      if (m === 'pinkie.feedback.status') return {ok: true, isRelease: true, asked: false};
      return {open: false};
    },
  });
  assert.equal(await env.gate.checkAutoOpen(), true);
  assert.equal(env.gate.isOpen(), false, 'must wait while #pinkie-feedback-onboarding is visible');

  env.setFeedback(false);
  env.flushTimers();
  assert.equal(env.gate.isOpen(), true, 'should open once feedback modal is dismissed');
});

test('account gate does not sneak open before a slow release feedback prompt and pauses animations when unfocused', async () => {
  let asked = false;
  const env = loadGate({
    feedback: false,
    rpc: async (m) => {
      if (m === 'pinkie.official.status') return {loggedIn: false};
      if (m === 'pinkie.modelSetup.list') return {needsSetup: true};
      if (m === 'pinkie.feedback.status') return {ok: true, isRelease: true, asked};
      return {open: false};
    },
  });
  assert.equal(await env.gate.checkAutoOpen(), true);
  for (let i = 0; i < 6; i += 1) {
    env.flushTimers();
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(env.gate.isOpen(), false, 'must stay closed while release feedback has not been asked yet');

  asked = true;
  for (let i = 0; i < 6; i += 1) {
    env.flushTimers();
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(env.gate.isOpen(), true, 'opens once feedback status transitions to asked=true');

  const root = env.document.getElementById('pinkie-account-gate');
  assert.equal(root.hasAttribute('data-paused'), false);
  env.document.hidden = true;
  env.win.dispatchEvent({type: 'blur'});
  assert.equal(root.hasAttribute('data-paused'), true, 'background window pauses ambient gate animations');
  env.document.hidden = false;
  env.win.dispatchEvent({type: 'focus'});
  assert.equal(root.hasAttribute('data-paused'), false, 'focused visible window resumes animations');
  assert.match(GATE_CSS, /\[data-paused\]/);
});

test('slow first start: unanswered checks are asked again, and sign-up still shows up', async () => {
  let slow = true;
  const env = loadGate({rpc: async (m) => {
    if (slow) throw new Error('gateway timeout');
    if (m === 'pinkie.official.status') return {loggedIn: false};
    if (m === 'pinkie.modelSetup.list') return {needsSetup: true};
    if (m === 'pinkie.official.signupStatus') return {open: true};
    return {ok: true, isRelease: false, asked: true};
  }});
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
  assert.equal(await env.gate.checkAutoOpen(), false);
  env.flushTimers(); await settle();   // the check made at page load also goes unanswered
  assert.equal(env.gate.isOpen(), false);
  slow = false;
  env.flushTimers(); await settle(); env.flushTimers(); await settle();
  assert.equal(env.gate.isOpen(), true, 'the gate must open once the gateway answers');
  assert.equal(env.document.getElementById('pinkie-account-gate').dataset.view, 'signup');
});

test('an unanswered sign-up check is never shown as closed registration', async () => {
  let reply = null;
  const env = loadGate({rpc: async (m) => {
    if (m !== 'pinkie.official.signupStatus') return {};
    if (!reply) throw new Error('gateway timeout');
    return reply;
  }});
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
  const root = env.gate.openLogin(); await settle();
  const note = () => root.querySelector('[data-slot="subtitle"]').textContent;
  const join = () => root.querySelector('[data-slot="content"]').querySelector('.pinkie-gate__join');
  assert.doesNotMatch(note(), /暂未开放/);
  reply = {open: true};
  env.flushTimers(); await settle();
  assert.ok(join(), 'the sign-up entry appears after the retry');
  const closed = loadGate({rpc: async () => ({open: false})});
  const shut = closed.gate.openLogin(); await settle();
  assert.match(shut.querySelector('[data-slot="subtitle"]').textContent, /暂未开放/);
});

test('reset card flow: cancel and full do not spend; confirm refreshes without an upgrade; legacy skips the dialog', async () => {
  const file = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-reset-card.js'), 'utf8');
  const body = makeNode('body'), buttons = new Map(), calls = [];
  const window = {__pinkieAsset: name => name};
  vm.runInNewContext(file, {window, document: {body}});
  const state = {plans: {isConnected: true}, data: {username: 'alice'}};
  const el = (tag, cls, parent, text) => {
    const node = makeNode(tag);
    node.textContent = text;
    node.classList = {add() {}};
    node.showModal = () => {};
    node.close = value => { node.returnValue = value; node.dispatchEvent({type: 'close'}); };
    parent.append(node);
    return node;
  };
  const flow = window.Pinkie.resetCard({
    el, btn: (text, cls, parent, fn) => buttons.set(text, fn), state,
    call: async (method, {code}) => {
      calls.push([method, code]);
      if (method === 'redeem') return {resetApplied: true, username: 'alice', membership: {usedPercent: 0}};
      return {kind: code === 'old' ? 'legacy' : 'weekly_reset', alreadyFull: code === 'full', planName: '免费', usedPercent: 77};
    },
    render: () => {}, renderPlans: () => {}, modelsChanged: () => assert.fail('reset is not an upgrade'),
  });
  await assert.rejects(flow.redeemCode('full'), /无需重置/);
  const cancel = flow.redeemCode('card');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(body.children[0].children[0].src, '/laolao-reset-card-ticket.webp');
  buttons.get('取消')();
  assert.equal(await cancel, null);
  assert.equal(calls.filter(([name]) => name === 'redeem').length, 0);
  const confirm = flow.redeemCode('card');
  await new Promise(resolve => setImmediate(resolve));
  buttons.get('确认重置')();
  flow.afterRedeem(await confirm, null, true);
  assert.equal(state.data.membership.usedPercent, 0);
  assert.equal(body.children[0].children[0].src, '/laolao-reset-card-vignette.webp');
  buttons.get('知道了')();
  await flow.redeemCode('old');
  assert.deepEqual(calls.filter(([name]) => name === 'redeem'), [['redeem', 'card'], ['redeem', 'old']]);
});

test('unread gifts wait for login/feedback, dismiss once and stay usable in the pack', async () => {
  const body = makeNode('body'), buttons = new Map(), calls = [];
  let blocked = true, asked = false;
  const window = {__pinkieAsset: name => name, Pinkie: {accountGate: {isOpen: () => blocked}}};
  const document = {body, documentElement: makeNode('html'), querySelector: () => null};
  const js = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-reset-card.js'), 'utf8');
  vm.runInNewContext(js, {window, document});
  const gift = {id: 'card', sender: '碧琪', title: '<img onerror="bad">', message: '第一行\n第二行', seen_at: null, dismissed_at: null};
  const state = {data: {loggedIn: true, username: 'alice', membership: {usedPercent: 0, gifts: [gift]}}};
  const el = (tag, cls, parent, text) => {
    const node = makeNode(tag);
    node.className = cls; node.textContent = text; node.classList = {add() {}};
    node.showModal = () => {};
    node.close = () => node.dispatchEvent({type: 'close'});
    parent.append(node);
    return node;
  };
  const flow = window.Pinkie.resetCard({
    el, state, feedback: async () => ({ok: true, isRelease: true, asked}),
    btn: (label, cls, parent, click) => { buttons.set(label, click); return el('button', cls, parent, label); },
    call: async (name, params) => {
      calls.push([name, params.action]);
      if (name === 'ackGift') return {first: true, seen_at: 1};
      if (name === 'useGift') return {loggedIn: true, username: 'alice', resetApplied: true, membership: {usedPercent: 0, gifts: []}};
      assert.fail(name);
    },
    render: () => {}, modelsChanged: () => assert.fail('a gift must never upgrade'),
  });
  await flow.offer();
  blocked = false;
  await flow.offer();
  assert.equal(calls.length, 0);
  asked = true;
  const open = flow.offer();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(body.children.length, 1);
  assert.equal(body.children[0].children[1].children[0].children[1].textContent, gift.title);
  assert.equal(buttons.has('立即使用 · 恢复本周额度'), false);
  buttons.get('开心收下')();
  await open;
  assert.deepEqual(calls, [['ackGift', 'seen'], ['ackGift', 'dismiss']]);
  state.data.membership = {usedPercent: 85, gifts: [{...gift, seen_at: null, dismissed_at: null}]};
  await flow.offer();
  assert.equal(body.children.length, 0, 'even a stale poll cannot re-open the same gift');
  state.data.membership.gifts = [gift];
  flow.renderGifts(makeNode('section'));
  buttons.get(gift.title)();
  await new Promise(resolve => setImmediate(resolve));
  const use = buttons.get('立即使用 · 恢复本周额度');
  await Promise.all([use(), use()]);
  assert.equal(calls.filter(([name]) => name === 'useGift').length, 1);
  assert.equal(state.data.membership.gifts.length, 0);
  assert.equal(body.children[0].getAttribute('aria-label'), '本周额度已满血回满');
  buttons.get('知道了')();
});

test('summary mode defers QR loading until expanded and reuses the current sheet', async () => {
  const {win, document} = loadGate({});
  let calls = 0;
  win.Pinkie.official = {support: async () => { calls++; return [{name:'sample', qr:'data:image/png;base64,QUJDRA=='}]; }};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT,'ui/injections/laolao-plans-support.js'),'utf8'),{window:win});
  const sheet = document.createElement('div');
  const el = (tag,cls,parent) => { const node = document.createElement(tag);node.className=cls;parent.appendChild(node);return node; };
  win.Pinkie.plansSupport(sheet, [], el, true);
  const [button,detail]=sheet.firstElementChild.children;
  assert.equal(calls,0);
  button.dispatchEvent({type:'click'});
  await new Promise(r=>setImmediate(r));
  assert.equal(detail.firstElementChild.firstElementChild.firstElementChild.tagName,'IMG');
  button.dispatchEvent({type:'click'});
  button.dispatchEvent({type:'click'});
  assert.equal(calls,1);
});
