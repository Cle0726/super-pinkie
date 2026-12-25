// 一个成品只画一次：下面有预览卡时，气泡里同一个文件的附件藏起来。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createDocument} = require('./fixtures/mini-dom.cjs');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-artifacts.js'), 'utf8');

test('同一轮同一个文件藏起附件，上一轮的和别的文件照旧', async () => {
  const document = createDocument();
  document.createElementNS = (_namespace, tag) => document.createElement(tag); // 卡片上的图标
  const node = (tag, className, parent) => {
    const element = document.createElement(tag);
    element.className = className;
    parent.append(element);
    return element;
  };
  const pane = node('openclaw-chat-pane', '', document.body);
  pane.setAttribute('active', '');
  const thread = node('div', 'chat-thread-inner', pane);
  const attach = (group, file) => {
    const element = node('a', '', group);
    element.setAttribute('data-pk-attachment-path', file);
    element.dataset.pkAttachmentPath = file; // 这套简易 DOM 按 dataset 匹配属性选择器
    return element;
  };
  const earlier = attach(node('div', 'chat-group assistant', thread), 'D:\\work\\report.pdf');
  node('div', 'chat-group user', thread);
  const reply = node('div', 'chat-group assistant', thread);
  const same = attach(reply, 'file:///D:/Work/report.pdf');
  const other = attach(reply, 'D:\\work\\other.png');

  const key = 'agent:main:fixture';
  const items = [{id: 'a', title: 'report.pdf', path: 'D:\\work\\report.pdf', kind: 'doc', sessionKey: key, version: 1,
    versions: [{v: 1, ts: 100, sessionKey: key, size: 10}]}];
  const window = {
    addEventListener() {}, removeEventListener() {},
    __laolaoSidebar: {mode: 'chat', gwRequest: async method => method === 'pinkie.artifacts.list' ? {ok: true, items} : {ok: true}},
    Pinkie: {outputPreview: {findTurn: () => ({reply}), mountExisting() {}, mountCard() {}, isDocument: () => true}},
  };
  const frames = [];
  vm.runInNewContext(source, {
    document, window, URL, location: {href: 'http://pinkie.test/?session=' + encodeURIComponent(key)},
    navigator: {platform: 'Win32', userAgent: 'Windows'}, requestAnimationFrame: fn => frames.push(fn),
    setInterval() {}, clearInterval() {}, setTimeout: fn => fn(), clearTimeout() {},
  });
  window.PinkieArtifacts.refreshCards();
  while (frames.length) await frames.shift()();

  assert.ok(thread.querySelector('.pinkie-file-card'), '预览卡画出来了');
  assert.deepEqual([earlier, same, other].map(element => element.getAttribute('data-pk-carded') !== null), [false, true, false]);

  items.length = 0;
  window.PinkieArtifacts.refreshCards();
  while (frames.length) await frames.shift()();
  assert.equal(same.getAttribute('data-pk-carded'), null, '卡没了就放回来');
});
