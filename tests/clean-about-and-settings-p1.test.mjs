// Lane C regression tests:
//   1. Remove 09-about 「第三方许可」 UI & enforce pure C.le. branding
//   2. QA-3 P1-1: buildModelChoices idempotency on 高级 → 常用
//   3. QA-3 P1-2: [hidden] CSS rule hides .pinkie-user-settings__row without !important
//   4. QA-2 P1-1 / QA-4 P2-2: laolao:modechange immediately paints Metre ▾ chip & refreshes
//   5. QA-3 P1-3 & C.le.. double-period fix in laolao-phrases.js
import test, {before, after} from 'node:test';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openNativePhrases} from './helpers/native-phrases.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const require = createRequire(import.meta.url);
const {createDocument} = require('./fixtures/mini-dom.cjs');

// ---------------------------------------------------------------- 1. 09-about & pure C.le.
test('Lane C-1：移除 09-about「第三方许可」UI 行与弹窗，设置关于页与引擎台纯 C.le. 品牌', () => {
  const settingsJs = read('ui/injections/laolao-settings-user.js');
  const engineJs = read('ui/injections/laolao-metre-engine.js');
  const engineCss = read('ui/injections/laolao-metre-engine.css');

  assert.doesNotMatch(settingsJs, /pinkie-user-settings__notices|pinkie:settings-notices|第三方许可/);
  assert.doesNotMatch(engineJs, /NOTICES-BEGIN|NOTICES-END|mountNotices|pinkie:settings-notices|第三方许可|pk-notices|T3 Tools|OpenClaw Foundation/);
  assert.doesNotMatch(engineCss, /\.pk-notices|第三方许可/);

  const visibleEngine = engineJs.split('\n').filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line)).join('\n');
  assert.doesNotMatch(visibleEngine, /T3|t3\.codes|OpenMaus|Maus|OpenClaw|第三方许可/i);

  // Repo LICENSE on disk must remain untouched.
  assert.ok(fs.existsSync(path.join(ROOT, 'LICENSE')), 'repo LICENSE file must stay intact on disk');

  // kernelCredit returns pure C.le. version string.
  const win = {};
  vm.runInNewContext(settingsJs, {
    window: win, document: {readyState: 'loading', addEventListener() {}},
    URL, URLSearchParams, JSON, Object, Array, String, Boolean, Date, Number,
  });
  assert.equal(win.__laolaoUserSettings.kernelCredit('2026.12.1'), 'C.le. 内核 2026.12.1');
});

// ---------------------------------------------------------------- 2. QA-3 P1-1: buildModelChoices idempotency
test('Lane C-2 (QA-3 P1-1)：反复调用 buildModelChoices 不翻倍品牌按钮或模型选项', () => {
  const source = read('ui/injections/laolao-settings-user.js')
    .replace(/\}\)\(\);\s*$/, 'window.__laneCTest = {state, buildModelChoices};})();');
  const document = createDocument();
  document.createTextNode = (value) => ({
    nodeType: 3, nodeValue: String(value), parentElement: null, children: [], dataset: {}, attributes: new Map(),
    classList: {contains: () => false},
  });
  const proto = Object.getPrototypeOf(document.createElement('div'));
  if (!('firstElementChild' in proto)) Object.defineProperty(proto, 'firstElementChild', {get() { return this.children[0] || null; }});
  if (!('firstChild' in proto)) Object.defineProperty(proto, 'firstChild', {get() { return this.children[0] || null; }});
  if (!('lastChild' in proto)) Object.defineProperty(proto, 'lastChild', {get() { return this.children.at(-1) || null; }});
  const win = {
    addEventListener() {}, dispatchEvent() {},
    location: {pathname: '/settings', search: '', href: 'http://127.0.0.1/settings'},
  };
  vm.runInNewContext(source, {
    window: win, document, URL, URLSearchParams, JSON, Object, Array, String, Boolean, Date, Number,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
  });

  const {state, buildModelChoices} = win.__laneCTest;
  state.modelMenu = document.createElement('div');
  const brandRow = document.createElement('div');
  brandRow.className = 'pinkie-user-settings__brand-row';
  state.modelList = document.createElement('div');
  state.modelList.className = 'pinkie-user-settings__model-list';
  state.modelMenu.append(brandRow, state.modelList);
  state.config = {agents: {defaults: {model: 'anthropic/claude-opus-4-6'}}};
  state.models = [
    {provider: 'anthropic', id: 'claude-opus-4-6', name: 'Claude Opus 4.6', sources: ['anthropic/claude-opus-4-6']},
    {provider: 'anthropic', id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', sources: ['anthropic/claude-sonnet-4-6']},
    {provider: 'openai', id: 'gpt-5-4', name: 'GPT-5.4', sources: ['openai/gpt-5-4']},
    {provider: 'google', id: 'gemini-3-pro', name: 'Gemini 3 Pro', sources: ['google/gemini-3-pro']},
  ];
  const catalogApi = {
    group: (m) => ({anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google'}[m.provider] || m.provider),
    brand: (provider) => provider || 'crossmodel',
  };

  // Toggle 高级 → 常用 3 times in a row.
  for (let round = 1; round <= 3; round++) {
    buildModelChoices(catalogApi);
    assert.equal(brandRow.children.length, 3, `round ${round}: brand buttons must not duplicate`);
    assert.equal(state.brandButtons.length, 3, `round ${round}: state.brandButtons must not duplicate`);
    assert.equal(state.modelList.children.length, 4, `round ${round}: model choices must not duplicate`);
    assert.equal(state.modelChoices.length, 4, `round ${round}: state.modelChoices must not duplicate`);
  }

  const selected = state.modelChoices.filter(([, , node]) => node.classList.contains('is-selected'));
  assert.equal(selected.length, 1);
  assert.equal(selected[0][0].id, 'claude-opus-4-6');
});

// ---------------------------------------------------------------- 3. QA-3 P1-2: [hidden] on settings rows
test('Lane C-3 (QA-3 P1-2)：.pinkie-user-settings__row[hidden] 以更高优先级隐藏，零新增 !important', async () => {
  const {nativeSettingsCss, settingsRule, settingsRoot} = await import('./helpers/settings-native-css.mjs');
  const rule = await settingsRule(`${settingsRoot} .pinkie-user-settings__custom-style[hidden], ${settingsRoot} .pinkie-user-settings__row[hidden]`, 'display');
  assert.equal(rule.decl.display, 'none', 'native row hidden');
  assert.deepEqual(rule.important, [], 'must not use !important for [hidden]');
  const {rules} = await nativeSettingsCss();
  const totalImportant = rules.reduce((sum, entry) => sum + entry.important.length, 0);
  assert.ok(totalImportant <= 11, `native settings CSS !important grew: ${totalImportant}`);
});

// ---------------------------------------------------------------- 4. QA-2 P1-1: laolao:modechange restores Metre chip
test('Lane C-4 (QA-2 P1-1)：切回 Metre 时 laolao:modechange 立即重绘 Metre ▾ chip 并 20ms 调度刷新', () => {
  const source = read('ui/injections/laolao-metre-engine.js');
  const document = createDocument();
  document.hidden = false;
  const chatMain = document.createElement('div');
  chatMain.className = 'chat-main';
  const controls = document.createElement('div');
  controls.className = 'agent-chat__composer-controls';
  const baton = document.createElement('div');
  baton.className = 'pinkie-chip pinkie-baton';
  controls.append(baton);
  chatMain.append(controls);
  document.body.append(chatMain);

  // mini-dom needs :scope > child support for paintComposerChip() and Element.after().
  const proto = Object.getPrototypeOf(controls);
  const origQuery = proto.querySelector;
  proto.querySelector = function querySelector(sel) {
    if (sel.startsWith(':scope > ')) {
      const target = sel.slice(':scope > '.length).trim();
      return this.children.find((child) => child.matches(target)) || null;
    }
    return origQuery.call(this, sel);
  };
  if (!proto.after) {
    proto.after = function after(node) {
      const parent = this.parentElement;
      if (!parent) return;
      const idx = parent.children.indexOf(this);
      node.parentElement = parent;
      parent.children.splice(idx + 1, 0, node);
    };
  }
  if (!proto.remove) {
    proto.remove = function remove() {
      const parent = this.parentElement;
      if (!parent) return;
      const idx = parent.children.indexOf(this);
      if (idx >= 0) parent.children.splice(idx, 1);
      this.parentElement = null;
    };
  }

  const listeners = new Map();
  const scheduled = [];
  let nextTimerId = 1;
  const location = {href: 'http://127.0.0.1/chat?session=agent%3Amain%3Amain'};
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) || []) fn(event);
    },
    __laolaoSidebar: {gwRequest: async () => ({pref: {engine: 'metre'}, summary: null})},
  };
  document.documentElement.setAttribute('data-laolao-mode', 'chat');

  vm.runInNewContext(source, {
    window: win, document, location, URL,
    setTimeout: (fn, ms) => { const id = nextTimerId++; scheduled.push({id, fn, ms}); return id; },
    clearTimeout: () => {},
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    console,
  });

  // Initially in chat mode: no Metre chip.
  assert.equal(controls.querySelector(':scope > .pk-eng-chip'), null);

  // Switch back to Metre mode and fire laolao:modechange.
  scheduled.length = 0;
  document.documentElement.setAttribute('data-laolao-mode', 'metre');
  location.href = 'http://127.0.0.1/chat?session=agent%3Ametre%3Amain';
  win.dispatchEvent({type: 'laolao:modechange', detail: {mode: 'metre'}});

  const chip = controls.querySelector(':scope > .pk-eng-chip');
  assert.ok(chip, 'Metre ▾ chip must paint synchronously on laolao:modechange');
  assert.ok(scheduled.some((t) => t.ms === 20), 'refresh must be scheduled within 20ms, not 3000ms');
  assert.ok(scheduled.some((t) => t.ms === 150), 'sidebar refresh must be scheduled within 150ms');

  // Switch back out of Metre mode: chip is removed immediately.
  document.documentElement.setAttribute('data-laolao-mode', 'chat');
  location.href = 'http://127.0.0.1/chat?session=agent%3Amain%3Amain';
  win.dispatchEvent({type: 'laolao:modechange', detail: {mode: 'chat'}});
  assert.equal(controls.querySelector(':scope > .pk-eng-chip'), null, 'chip must clear immediately when leaving Metre');
});

// ---------------------------------------------------------------- 5. QA-3 P1-3 brand scrub & double-period fix
let phrasesBrowser, phrasesPage;
before(async () => {
  phrasesBrowser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  phrasesPage = await openNativePhrases(phrasesBrowser);
});
after(async () => { await phrasesPage?.close(); await phrasesBrowser?.close(); });

test('Lane C-5 (QA-3 P1-3)：清除 /settings/infrastructure 6 处泄漏、/nodes & /debug 显示泄漏及 C.le.. 双句点', async () => {
  const actual = await phrasesPage.evaluate(() => {
    const root = document.createElement('div');
    document.body.append(root);
    const el = (classes='', parent=root, tag='span', attrs={}) => {
      const node = document.createElement(tag);
      node.className=classes;
      for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
      parent.append(node);
      return node;
    };
    const runText = (text, parent = el('cfg-field__help', root, 'div')) => {
      const node = document.createTextNode(text);
      const start = document.createComment('lit-start'), end = document.createComment('lit-end');
      parent.append(start,node,end);
      for(let i=0;i<2;i++) window.Pinkie.phrases.localizeAddedSubtree(root);
      if (start.nextSibling!==node || node.nextSibling!==end) throw Error('Lit binding destroyed');
      return node.nodeValue;
    };
    try {
      const infrastructure = [
        runText('hosted /__openclaw__/canvas and /__openclaw__/a2ui documents do not need it.'),
        runText('Optional URL prefix where the Control UI is served (e.g. /openclaw).'),
        runText('OPENCLAW_HANDSHAKE_TIMEOUT_MS still takes precedence.'),
        runText('flagged by `openclaw security audit`.'),
        runText('openclaw security audit --deep', el('mono')),
        runText('Optional Tailscale Service name for Serve mode, such as "svc:openclaw". When set, OpenClaw passes it.'),
      ];
      const form = el('cfg-form', root, 'div');
      const inputs = ['/openclaw','svc:openclaw','Managed by OpenClaw.'].map(placeholder=>el('cfg-input',form,'input',{placeholder}));
      window.Pinkie.phrases.localizeAddedSubtree(form);
      const placeholders=inputs.map(input=>input.getAttribute('placeholder'));
      const option = el('',el('',root,'select'),'option',{value:'party-openclaw'});
      const nodes = [
        runText('party-openclaw', option), option.getAttribute('value'),
        runText('C.le. (party-openclaw)',el('list-title',root,'div')),runText('OpenClaw Default',el('')),
      ];
      const debugPage=el('',root,'openclaw-debug-page');
      const debug=[
        runText('{"runtime": "OpenClaw Default", "agentId": "party-openclaw"}',el('code-block',debugPage,'pre')),
        runText('{"agentId": "party-openclaw"}',el('',debugPage,'textarea'))
      ];
      const punctuation = [
        runText('Explicit overrides merged into runtime process environment for OpenClaw. Use this for deterministic config.'),
        runText('force-agent-consult routes through OpenClaw.'),
      ];
      const protectedText=[
        runText('/Users/Admin/.openclaw/openclaw.json'),runText('/opt/node_modules/openclaw/dist'),
        runText('/__openclaw__/canvas party-openclaw OpenClaw Default openclaw security audit',el('',el('chat-text',el('chat-bubble',root,'div'),'div'),'code'))
      ];
      return {infrastructure,placeholders,nodes,debug,punctuation,protectedText};
    } finally { root.remove(); }
  });
  assert.deepEqual(actual.infrastructure, [
    'hosted /__cle__/canvas and /__cle__/a2ui documents do not need it.',
    'Optional URL prefix where the Control UI is served (e.g. /cle).',
    'CLE_HANDSHAKE_TIMEOUT_MS still takes precedence.',
    'flagged by `cle security audit`.',
    'cle security audit --deep',
    'Optional Tailscale Service name for Serve mode, such as "svc:cle". When set, C.le. passes it.',
  ]);
  assert.deepEqual(actual.placeholders,['/cle','svc:cle','Managed by C.le.']);
  assert.deepEqual(actual.nodes,['party-cle','party-openclaw','C.le. (party-cle)','C.le. Default'], '<option value> must NOT be mutated');
  assert.deepEqual(actual.debug,['{"runtime": "C.le. Default", "agentId": "party-cle"}','{"agentId": "party-openclaw"}']);
  assert.deepEqual(actual.punctuation,[
    'Explicit overrides merged into runtime process environment for C.le. Use this for deterministic config.',
    'force-agent-consult routes through C.le.'
  ]);
  assert.ok(actual.punctuation.every(value=>!value.includes('C.le..')));
  assert.deepEqual(actual.protectedText,[
    '/Users/Admin/.openclaw/openclaw.json','/opt/node_modules/openclaw/dist',
    '/__openclaw__/canvas party-openclaw OpenClaw Default openclaw security audit',
  ]);
});
