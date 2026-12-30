// 设置里的“默认模式”要管用：打开软件时进选的模式，切模式不能把这个选择改掉。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const store = (data) => ({
  getItem: (key) => (key in data ? data[key] : null),
  setItem: (key, value) => { data[key] = String(value); },
  removeItem: (key) => { delete data[key]; },
});

function open(href, local = {}, session = {}) {
  let current = href;
  const window = {
    location: {get href() { return current; }},
    history: {state: null, replaceState: (_state, _title, next) => { current = next; }},
    localStorage: store(local),
    sessionStorage: store(session),
  };
  vm.runInNewContext(read('ui/injections/laolao-default-mode.js'), {window, URL});
  return new URL(current);
}

const chosen = (extra = {}) => ({'laolao:default-mode': 'learning', ...extra});

test('打开软件时进默认模式，有上次会话就回那一条', () => {
  const local = chosen({'laolao:active-mode': 'project'});
  const url = open('http://127.0.0.1:18789/chat#token=abc', local);
  assert.equal(url.searchParams.get('session'), 'agent:learning:main');
  assert.equal(url.hash, '#token=abc');
  assert.equal(local['laolao:active-mode'], 'learning');
  const last = open('http://127.0.0.1:18789/chat', chosen({'laolao:last-session:learning': 'agent:learning:dashboard:1'}));
  assert.equal(last.searchParams.get('session'), 'agent:learning:dashboard:1');
  const chat = open('http://127.0.0.1:18789/chat', {'laolao:default-mode': 'chat'});
  assert.equal(chat.searchParams.get('session'), 'agent:main:main');
});

test('没选默认模式、指定了会话、停靠窗、别的页面：地址不动', () => {
  assert.equal(open('http://h/chat', {}).search, '');
  assert.equal(open('http://h/chat', {'laolao:default-mode': 'nope'}).search, '');
  assert.equal(open('http://h/chat?session=agent:project:x', chosen()).searchParams.get('session'), 'agent:project:x');
  assert.equal(open('http://h/chat?laolao-dock=1', chosen()).searchParams.has('session'), false);
  assert.equal(open('http://h/settings', chosen()).search, '');
});

test('同一个窗口只在第一次打开时生效', () => {
  const session = {};
  assert.equal(open('http://h/chat', {}, session).search, '');
  assert.equal(open('http://h/chat', chosen(), session).search, '');
});

test('设置页写单独的键；切模式和开屏都不改它；脚本同步加载', () => {
  const settings = read('ui/injections/laolao-settings-user.js');
  assert.match(settings, /"laolao:default-mode"/);
  assert.doesNotMatch(settings, /"laolao:active-mode"/);
  for (const file of ['laolao-mode-switcher.js', 'laolao-splash.js', 'laolao-sidebar.js']) {
    assert.doesNotMatch(read(`ui/injections/${file}`), /laolao:default-mode/);
  }
  assert.match(read('ui/injections/laolao-head.fragment.html'), /<script src="\/laolao-default-mode\.js\?v=@hash"><\/script>/);
});
