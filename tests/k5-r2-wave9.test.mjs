// R2 Wave 9 (real-browser QA round 3) regression tests.
// The advanced-settings tab bar still showed five English labels after Wave 7
// (Communications / Appearance / Automation / Infrastructure / AI & Agents),
// which made "Logs" wrap onto a second row at 1440×900.  These tests pin the
// five new exact-phrase entries plus all eleven tab labels, and keep the
// phrase table inside its line / !important budget.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lineCount = (text) => (text.match(/\n/g) || []).length;

// Load the phrase table through the same sandbox as k5-r2-wave7.test.mjs so
// the test exercises the real translate()/localizeText() path, not a copy.
function loadPhrases() {
  const source = read('ui/injections/laolao-phrases.js')
    .replace(/\}\)\(\);\s*$/, 'window.__phrasesTest = {localizeText};})();');
  const window = {addEventListener() {}, dispatchEvent() {}};
  const document = {readyState: 'loading', addEventListener() {}};
  class MutationObserver { observe() {} disconnect() {} }
  vm.runInNewContext(source, {
    window, document, MutationObserver, Node: {TEXT_NODE: 3, ELEMENT_NODE: 1}, NodeFilter: {SHOW_TEXT: 4},
    CustomEvent: class {}, console,
  });
  return window.__phrasesTest.localizeText;
}

function element(classes, parent = null, tag = 'span') {
  const node = {
    tagName: tag.toUpperCase(), classes: new Set(classes.split(/\s+/).filter(Boolean)), parentElement: parent,
    dataset: {}, setAttribute() {}, getAttribute() { return null; },
    matches(selector) { return selector.split(',').some((alt) => chain(node, alt.trim().split(/\s+/))); },
    closest(selector) {
      for (let current = node; current; current = current.parentElement) if (current.matches(selector)) return current;
      return null;
    },
  };
  return node;
}
function compound(node, part) {
  const match = /^([a-z-]*)((?:\.[\w-]+)*)$/i.exec(part);
  if (!match) return false;
  if (match[1] && node.tagName !== match[1].toUpperCase()) return false;
  return match[2].split('.').filter(Boolean).every((name) => node.classes.has(name));
}
function chain(node, parts) {
  if (!compound(node, parts.at(-1))) return false;
  let rest = parts.slice(0, -1);
  for (let ancestor = node.parentElement; rest.length && ancestor; ancestor = ancestor.parentElement) {
    if (compound(ancestor, rest.at(-1))) rest = rest.slice(0, -1);
  }
  return rest.length === 0;
}

const run = (localize, text) => {
  const node = {nodeType: 3, nodeValue: text, parentElement: element('', null, 'button')};
  localize(node);
  localize(node);
  return node.nodeValue;
};

test('R2-W9：五个漏网的二级 Tab 译成简短中文', () => {
  const localize = loadPhrases();
  assert.equal(run(localize, 'Communications'), '通信');
  assert.equal(run(localize, 'Appearance'), '外观');
  assert.equal(run(localize, 'Automation'), '自动化');
  assert.equal(run(localize, 'Infrastructure'), '基础');
  assert.equal(run(localize, 'AI & Agents'), 'AI 代理');
});

test('R2-W9：全部 11 个高级设置 Tab 都是简短中文（Logs 不再落单折行）', () => {
  const localize = loadPhrases();
  const tabs = {
    Settings: '设置',
    General: '常规',
    Channels: '频道',
    Communications: '通信',
    Appearance: '外观',
    Automation: '自动化',
    Infrastructure: '基础',
    Worktrees: '工作树',
    'AI & Agents': 'AI 代理',
    Debug: '调试',
    Logs: '日志',
  };
  assert.equal(Object.keys(tabs).length, 11);
  for (const [english, chinese] of Object.entries(tabs)) {
    assert.equal(run(localize, english), chinese, `${english} 应译成 ${chinese}`);
    // A tab label must stay short enough to share one row at 1440×900.
    assert.ok(chinese.length <= 5, `${chinese} 太长，会把 Tab 栏挤到第二行`);
  }
});

test('R2-W9：词条表守住 747 行与 0 个 !important', () => {
  const text = read('ui/injections/laolao-phrases.js');
  assert.ok(lineCount(text) <= 747, `laolao-phrases.js 超过 747 行（${lineCount(text)}）`);
  const important = (text.match(/!\s*important/gi) || []).length;
  assert.equal(important, 0, `laolao-phrases.js 出现了 !important（${important}）`);
});
