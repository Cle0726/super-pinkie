// 2026-12-28 作品库混进脚本顺手写的 txt/代码/记忆笔记，聊天里跟着冒文件卡。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ArtifactStore, isScriptWork, registerArtifacts} from '../services/mode-architecture/artifacts.mjs';
import {FileDeliveryTracker} from '../services/mode-architecture/file-delivery.mjs';

const key = 'agent:main:dashboard:example';
const fixture = t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'library-junk-')));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  const put = (rel, data = 'body') => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, data);
    return file;
  };
  return {root, put};
};
const titles = store => store.list({mode: 'all'}).items.map(item => item.title).sort();

test('脚本顺手改到的文件：只有成品算作品', () => {
  const at = rel => isScriptWork(path.join('/p', rel), rel);
  for (const rel of ['报告.docx', '图/封面.png', '总结.md', '表.csv']) assert.equal(at(rel), true, rel);
  for (const rel of ['输出.txt', 'data.json', 'run.py', 'tmp/截图.png', 'logs/页.html', '.scratch/草稿.md']) assert.equal(at(rel), false, rel);
  const note = path.join('/h', '.openclaw', 'workspace-project', 'memory', '2026-12-28.md');
  assert.equal(isScriptWork(note, path.join('memory', '2026-12-28.md')), false);
});

test('回复里只是提到的 txt 不交付，MEDIA 行明确交付的才进作品库', t => {
  const {root, put} = fixture(t);
  const store = new ArtifactStore(path.join(root, 'works'));
  const ctx = {sessionKey: key, runId: 'turn1'};
  const supervisor = {boundContext: () => ({sessionKey: key, ctx}), turns: new Map([[key, {startedAt: Date.now() - 2000}]])};
  const tracker = new FileDeliveryTracker({homeDirectory: root, supervisor, onDelivery: r => store.recordDelivery(r)});
  tracker.noteTurn({prompt: '整理一下'}, ctx);
  const log = put('过程.txt'), report = put('报告.md');
  for (const file of [log, report]) tracker.afterTool({toolName: 'write', params: {path: file}}, ctx);
  const auto = tracker.approve(`写好了 \`${report}\`，过程记在 \`${log}\``, tracker.record({}, ctx));
  assert.deepEqual(auto.files, [report]);
  assert.deepEqual(titles(store), ['报告.md']);
  tracker.approve(`给你\nMEDIA:${log}`, tracker.record({}, ctx));
  assert.deepEqual(titles(store), ['报告.md', '过程.txt']);
});

test('以前误收的 txt 和记忆笔记不再列出，文件和记录都还在', t => {
  const {root, put} = fixture(t);
  const works = path.join(root, 'works');
  const store = new ArtifactStore(works);
  const junk = put('乱码.txt'), note = put('.openclaw/workspace/MEMORY.md'), image = put('图.png');
  store.record({file: note, sessionKey: key});
  store.record({file: image, sessionKey: key});
  store.record({file: junk, sessionKey: key, source: 'delivery'});
  // Records written before this rule carry no `delivered` mark.
  for (const item of Object.values(store.load().items)) delete item.delivered;
  store.save();
  const reopened = new ArtifactStore(works);
  assert.deepEqual(titles(reopened), ['图.png']);
  assert.equal(Object.keys(reopened.load().items).length, 3);
  assert.ok([junk, note].every(file => fs.existsSync(file)));
  reopened.recordDelivery({files: [junk], sessionKey: key});
  assert.deepEqual(titles(new ArtifactStore(works)), ['乱码.txt', '图.png']);
});

test('写工具改碧琪自己的记忆不冒作品卡', t => {
  const {root, put} = fixture(t);
  const workspaceDir = path.join(root, '.openclaw', 'workspace');
  fs.mkdirSync(workspaceDir, {recursive: true});
  const hooks = {};
  const store = registerArtifacts({on(name, fn) { hooks[name] = fn; }, registerGatewayMethod() {}},
    {root: path.join(root, 'works'), stateDir: path.join(root, '.openclaw'), home: root});
  for (const [i, rel] of ['memory/2026-12-28.md', 'USER.md', '成品.md'].entries()) {
    const file = put(path.join('.openclaw', 'workspace', rel));
    const event = {toolName: 'write', params: {path: file}};
    const ctx = {sessionKey: key, workspaceDir, runId: 'r', toolCallId: 'c' + i};
    hooks.before_tool_call(event, ctx);
    hooks.after_tool_call(event, ctx);
  }
  assert.deepEqual(titles(store), ['成品.md']);
});

test('GBK 和 UTF-16 的文本预览不乱码', t => {
  const {root, put} = fixture(t);
  const store = new ArtifactStore(path.join(root, 'works'));
  const samples = {
    'gbk.txt': Buffer.from([0xd6, 0xd0, 0xce, 0xc4]),
    'utf16.txt': Buffer.from('\uFEFF中文', 'utf16le'),
    'utf8.txt': Buffer.from('中文'),
  };
  for (const [name, data] of Object.entries(samples)) {
    store.recordDelivery({files: [put(name, data)], sessionKey: key});
    const item = store.list({mode: 'all'}).items.find(entry => entry.title === name);
    assert.equal(store.read(item.id).data, '中文', name);
  }
});
