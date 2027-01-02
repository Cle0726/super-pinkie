import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {WhiteboardStore, registerWhiteboard, boardAllowed, cleanItem, LIMITS} from '../services/mode-architecture/whiteboard-store.mjs';

const KEY = 'agent:thinking:main';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'whiteboard-'));
const note = (id, extra = {}) => ({id, kind: 'note', x: 10, y: 20, w: 160, h: 120, text: '想法', ...extra});
const put = (item, baseRev = 0) => ({op: 'put', baseRev, item});

test('前提：想法 / 学习 / 项目 / Metre 模式的会话都能开白板', () => {
  for (const key of [KEY, 'agent:learning:main', 'agent:project:main', 'agent:metre:main']) {
    assert.equal(boardAllowed(key), true, key);
  }
  for (const key of ['agent:main:main', 'agent:unrestricted:main', '', 'thinking']) {
    assert.equal(boardAllowed(key), false, key);
  }
  const store = new WhiteboardStore(tmp());
  assert.throws(() => store.get('agent:main:main'), /不能开白板/);
  assert.throws(() => store.apply('agent:main:main', [put(note('n00001'))], 'user'), /不能开白板/);
});

test('便签、方框、笔迹、连线：写进去、重开还在', () => {
  const root = tmp(), store = new WhiteboardStore(root);
  const r = store.apply(KEY, [
    put(note('n00001')),
    put({id: 'b00001', kind: 'box', x: 0, y: 0, w: 400, h: 300, label: '分组一'}),
    put({id: 'i00001', kind: 'ink', points: [[1, 2], [3.04, 4.06], [5, 6]], width: 2, color: 'sky'}),
    put({id: 'l00001', kind: 'link', from: 'n00001', to: 'b00001', label: ''}),
  ], 'user');
  assert.equal(r.applied.length, 4);
  assert.deepEqual(r.conflicts, []);
  const again = new WhiteboardStore(root).get(KEY);
  assert.equal(again.rev, 4);
  assert.deepEqual(again.items.map(it => it.id).sort(), ['b00001', 'i00001', 'l00001', 'n00001']);
  assert.deepEqual(again.items.find(it => it.id === 'i00001').points[1], [3, 4.1]);
  assert.equal(again.items.find(it => it.id === 'i00001').color, 'sky');
  assert.ok(again.items.every(it => it.by === 'user' && Number.isInteger(it.rev)));
});

test('同时改：不同元素都生效；同一元素后到的不覆盖先到的（反例：去掉版本检查这条会红）', () => {
  const store = new WhiteboardStore(tmp());
  store.apply(KEY, [put(note('n00001')), put(note('n00002'))], 'user');
  const seen = Object.fromEntries(store.get(KEY).items.map(it => [it.id, it.rev]));
  // 用户和碧琪都拿着同一份快照
  const a = store.apply(KEY, [put(note('n00001', {text: '用户改的'}), seen.n00001)], 'user');
  const b = store.apply(KEY, [put(note('n00002', {text: '碧琪改的'}), seen.n00002)], 'pinkie');
  assert.equal(a.applied.length, 1);
  assert.equal(b.applied.length, 1);
  const late = store.apply(KEY, [put(note('n00001', {text: '碧琪也改这张'}), seen.n00001)], 'pinkie');
  assert.equal(late.applied.length, 0);
  assert.equal(late.conflicts.length, 1);
  assert.equal(late.conflicts[0].text, '用户改的');
  const now = Object.fromEntries(store.get(KEY).items.map(it => [it.id, it]));
  assert.equal(now.n00001.text, '用户改的');
  assert.equal(now.n00001.by, 'user');
  assert.equal(now.n00002.text, '碧琪改的');
  assert.equal(now.n00002.by, 'pinkie');
  // 新建撞了已有编号也算冲突，不覆盖
  const clash = store.apply(KEY, [put(note('n00002', {text: '重名'}), 0)], 'user');
  assert.equal(clash.applied.length, 0);
  assert.equal(store.get(KEY).items.find(it => it.id === 'n00002').text, '碧琪改的');
});

test('删除留墓碑给轮询；一头被删的连线跟着删', () => {
  const store = new WhiteboardStore(tmp());
  store.apply(KEY, [put(note('n00001')), put(note('n00002')), put({id: 'l00001', kind: 'link', from: 'n00001', to: 'n00002'})], 'user');
  const before = store.get(KEY).rev;
  const n1 = store.get(KEY).items.find(it => it.id === 'n00001');
  const r = store.apply(KEY, [{op: 'del', id: 'n00001', baseRev: n1.rev}], 'pinkie');
  assert.deepEqual(r.applied.map(it => [it.id, it.deleted]).sort(), [['l00001', true], ['n00001', true]]);
  assert.deepEqual(store.get(KEY).items.map(it => it.id), ['n00002']);
  const delta = store.get(KEY, before);
  assert.deepEqual(delta.items.map(it => it.id).sort(), ['l00001', 'n00001']);
  assert.ok(delta.items.every(it => it.deleted && it.by === 'pinkie'));
  // 连线连到不存在的元素：放进去立刻被删
  const dangling = store.apply(KEY, [put({id: 'l00002', kind: 'link', from: 'n00002', to: 'nope0001'})], 'user');
  assert.equal(store.get(KEY).items.some(it => it.id === 'l00002'), false);
  assert.ok(dangling.applied.some(it => it.id === 'l00002' && it.deleted));
});

test('反例：格式不对整批不写', () => {
  const store = new WhiteboardStore(tmp());
  for (const bad of [
    {id: 'x', kind: 'note', x: 0, y: 0, w: 100, h: 100},
    {id: 'n00001', kind: 'image', x: 0, y: 0, w: 100, h: 100},
    {id: 'n00001', kind: 'note', x: Infinity, y: 0, w: 100, h: 100},
    {id: 'n00001', kind: 'note', x: 0, y: 0, w: 2, h: 100},
    {id: 'n00001', kind: 'note', x: 0, y: 0, w: 100, h: 100, text: 'x'.repeat(LIMITS.text + 1)},
    {id: 'i00001', kind: 'ink', points: [[1, 2]]},
    {id: 'l00001', kind: 'link', from: 'n00001', to: 'n00001'},
  ]) assert.throws(() => cleanItem(bad), Error, JSON.stringify(bad).slice(0, 60));
  assert.throws(() => store.apply(KEY, [put(note('n00001')), put({id: 'bad', kind: 'note'})], 'user'));
  assert.deepEqual(store.get(KEY).items, []);
  assert.throws(() => store.apply(KEY, [{op: 'put', item: note('n00001')}], 'user'), /版本号/);
  assert.throws(() => store.apply(KEY, [put(note('n00001'))], 'someone'), /是谁/);
  assert.throws(() => store.apply(KEY, [], 'user'), /条数/);
  assert.equal(fs.existsSync(store.dir), false);
});

test('网关方法：界面改动一律记成 user，客户端送 by / actor 不认', async () => {
  const methods = {};
  const api = {registerGatewayMethod: (name, fn) => { methods[name] = fn; }};
  registerWhiteboard(api, {root: tmp()});
  assert.deepEqual(Object.keys(methods).sort(), [
    'pinkie.whiteboard.apply',
    'pinkie.whiteboard.archive.delete',
    'pinkie.whiteboard.archive.get',
    'pinkie.whiteboard.archive.list',
    'pinkie.whiteboard.archive.load',
    'pinkie.whiteboard.archive.rename',
    'pinkie.whiteboard.archive.save',
    'pinkie.whiteboard.get',
    'pinkie.whiteboard.pages.create',
    'pinkie.whiteboard.pages.delete',
    'pinkie.whiteboard.pages.list',
    'pinkie.whiteboard.pages.rename',
  ]);
  const call = (name, params) => new Promise(resolve => methods[name]({params, respond: (ok, value, error) => resolve({ok, value, error})}));
  const r = await call('pinkie.whiteboard.apply', {key: KEY, actor: 'pinkie', ops: [put(note('n00001', {by: 'pinkie', rev: 99}))]});
  assert.equal(r.ok, true);
  assert.equal(r.value.applied[0].by, 'user');
  assert.equal(r.value.applied[0].rev, 1);
  const g = await call('pinkie.whiteboard.get', {key: KEY});
  assert.equal(g.value.items[0].by, 'user');
  const no = await call('pinkie.whiteboard.get', {key: 'agent:main:main'});
  assert.equal(no.ok, false);
  assert.match(no.error.message, /不能开白板/);
});

test('白板存档：保存、跨会话载入（自动备份覆盖前内容）、追加合并、改名与删除', () => {
  const root = tmp();
  const store = new WhiteboardStore(root);
  const OTHER = 'agent:learning:other';

  assert.throws(() => store.saveArchive(KEY, {}), /空的/);
  store.apply(KEY, [
    put(note('n00001', {text: 'T6 汇报结构\n第二行'})),
    put({id: 'b00001', kind: 'box', x: 0, y: 0, w: 300, h: 200, label: '核心'}),
    put({id: 'l00001', kind: 'link', from: 'n00001', to: 'b00001', label: '包含'}),
  ], 'user');

  // Auto-title uses first note line
  const saved = store.saveArchive(KEY, {});
  assert.equal(saved.ok, true);
  assert.equal(saved.archive.title, 'T6 汇报结构');
  assert.deepEqual(saved.archive.counts, {note: 1, box: 1, ink: 0, link: 1, total: 3});

  // Other session already has content; replace creates automatic backup
  store.apply(OTHER, [put(note('n99999', {text: '另一份草稿', x: 10, y: 10}))], 'user');
  const loaded = store.loadArchive(OTHER, {id: saved.archive.id, mode: 'replace'});
  assert.equal(loaded.ok, true);
  assert.equal(loaded.backupCreated, true);
  assert.deepEqual(loaded.items.map(it => it.id).sort(), ['b00001', 'l00001', 'n00001']);

  const listed = store.listArchives().archives;
  assert.equal(listed.length, 2);
  assert.equal(listed[0].autoBackup, true);
  assert.equal(listed[0].title, '覆盖前自动备份');

  // Append merges beside existing items and remaps link endpoints
  const appended = store.loadArchive(OTHER, {id: saved.archive.id, mode: 'append'});
  assert.equal(appended.ok, true);
  assert.equal(appended.added, 3);
  assert.equal(appended.items.length, 6);
  const links = appended.items.filter(it => it.kind === 'link');
  assert.equal(links.length, 2);
  const ids = new Set(appended.items.map(it => it.id));
  assert.ok(links.every(l => ids.has(l.from) && ids.has(l.to)));
  assert.notEqual(links[0].from, links[1].from);

  // Rename and delete
  const renamed = store.renameArchive(saved.archive.id, '终版汇报');
  assert.equal(renamed.archive.title, '终版汇报');
  assert.equal(store.getArchive(saved.archive.id).archive.items.length, 3);
  const removed = store.deleteArchive(saved.archive.id);
  assert.equal(removed.deleted, true);
  assert.equal(store.listArchives().archives.length, 1);
});

test('白板标签页：默认主白板 + 新建草稿页独立存储 + 改名 + 删除', () => {
  const store = new WhiteboardStore(tmp());
  const initial = store.listPages(KEY).pages;
  assert.equal(initial.length, 1);
  assert.equal(initial[0].id, 'main');
  assert.equal(initial[0].title, '主白板');

  const created = store.createPage(KEY, {});
  assert.equal(created.page.title, '草稿 1');
  assert.equal(created.pages.length, 2);

  // Draft page has its own isolated board items
  store.apply(KEY, [put(note('n_main01', {text: '主白板内容'}))], 'user');
  store.apply(created.page.key, [put(note('n_drft01', {text: '草稿页内容'}))], 'user');
  assert.deepEqual(store.get(KEY).items.map(it => it.id), ['n_main01']);
  assert.deepEqual(store.get(created.page.key).items.map(it => it.id), ['n_drft01']);

  // Rename and delete
  const renamed = store.renamePage(KEY, {id: created.page.id, title: 'T6 草稿'});
  assert.equal(renamed.page.title, 'T6 草稿');
  assert.throws(() => store.deletePage(KEY, {id: 'main'}), /不能删除/);
  const deleted = store.deletePage(KEY, {id: created.page.id});
  assert.equal(deleted.pages.length, 1);
  assert.deepEqual(store.get(created.page.key).items, []);
});
