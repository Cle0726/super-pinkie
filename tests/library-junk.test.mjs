// 2026-12-28 作品库混进脚本顺手写的 txt、代码、读过改过的文件，聊天里跟着冒文件卡。
// 规则：只有碧琪明确交付的才是作品，不看文件类型，也不看谁碰过它。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ArtifactStore, registerArtifacts} from '../services/mode-architecture/artifacts.mjs';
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
function delivery(root, sessionKey = key) {
  const store = new ArtifactStore(path.join(root, 'works'));
  const ctx = {sessionKey, runId: 'turn1'};
  const supervisor = {boundContext: () => ({sessionKey, ctx}), turns: new Map([[sessionKey, {startedAt: Date.now() - 2000}]])};
  const tracker = new FileDeliveryTracker({homeDirectory: root, supervisor, onDelivery: r => store.recordDelivery(r)});
  const say = text => tracker.writeResult(undefined, {message: {role: 'assistant', stopReason: 'stop', content: text}}, ctx);
  return {store, ctx, tracker, say};
}

test('只提到路径不交付；MEDIA 行和成品链接才进作品库，回复原样不改', t => {
  const {root, put} = fixture(t);
  const {store, ctx, tracker, say} = delivery(root);
  tracker.noteTurn({prompt: '整理一下'}, ctx);
  const shot = put('中间截图.png'), log = put('过程.txt'), code = put('脚本.py'), report = put('报告.md');
  const page = put('网页/index.html'), made = put('脚本生成的.pdf');
  for (const file of [shot, log, code, report, page]) tracker.afterTool({toolName: 'write', params: {path: file}}, ctx);
  assert.equal(say(`看过 \`${shot}\`，脚本是 [它](${code})，记录在 [这](${log})\n${report}`), undefined);
  assert.deepEqual(titles(store), []);
  // 脚本生成、命令里没出现过的文件，MEDIA 行照样算交付。
  assert.equal(say(`给你：[页面](${page})、[报告](${report})\nMEDIA:${made}\n\`\`\`\nMEDIA:${shot}\n\`\`\``), undefined);
  assert.deepEqual(titles(store), ['index.html', '报告.md', '脚本生成的.pdf']);
  say(`MEDIA:${log}`);
  assert.deepEqual(titles(store), ['index.html', '报告.md', '脚本生成的.pdf', '过程.txt'], '明确交付时不看类型');
});

test('定时任务的回复里 MEDIA 交付也算，子代理的回复不算', t => {
  const {root, put} = fixture(t);
  const report = put('周报.pdf');
  for (const [sessionKey, expected] of [['agent:main:subagent:x', []], ['agent:main:cron:daily', ['周报.pdf']]]) {
    const {store, say} = delivery(root, sessionKey);
    say(`好了\nMEDIA:${report}`);
    assert.deepEqual(titles(store), expected, sessionKey);
  }
});

test('写工具和脚本不新建作品，只给交付过的作品补版本；生成的图片算交付', t => {
  const {root, put} = fixture(t);
  const workspaceDir = path.join(root, '.openclaw', 'workspace');
  fs.mkdirSync(workspaceDir, {recursive: true});
  const hooks = {};
  const store = registerArtifacts({on(name, fn) { hooks[name] = fn; }, registerGatewayMethod() {}},
    {root: path.join(root, 'works'), stateDir: path.join(root, '.openclaw'), home: root});
  let n = 0;
  const call = (toolName, rel, data, result) => {
    const event = {toolName, params: result ? {} : {path: path.join(workspaceDir, rel)}, result};
    const ctx = {sessionKey: key, workspaceDir, runId: 'r', toolCallId: 'c' + n++};
    hooks.before_tool_call(event, ctx);
    put(path.join('.openclaw', 'workspace', rel), data);
    hooks.after_tool_call(event, ctx);
  };
  call('write', 'memory/2026-12-28.md');
  call('write', '草稿.md', '一');
  assert.deepEqual(titles(store), []);
  const draft = path.join(workspaceDir, '草稿.md');
  store.recordDelivery({files: [draft], sessionKey: key});
  call('write', '草稿.md', '二');
  call('image_generate', '猫.png', 'png', {content: [{type: 'text', text: `MEDIA:${path.join(workspaceDir, '猫.png')}`}]});
  assert.deepEqual(titles(store), ['猫.png', '草稿.md']);
  assert.equal(store.list({mode: 'all'}).items.find(item => item.title === '草稿.md').total, 2);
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

test('读起来是乱码的文件，明确交付了也不进作品库；以前收进来的不再列出，文件不删', t => {
  const {root, put} = fixture(t);
  const works = path.join(root, 'works');
  const store = new ArtifactStore(works);
  const text = '今天的天气很好，这是一份关于产品设计的周报，包括本周完成的工作和下周计划。请查看附件中的数据表格，如果有问题可以随时联系我。';
  const garbled = {
    '二进制.txt': Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 8, 0, 0x9c, 0xed, 0, 1]),
    '读错编码.md': new TextDecoder('gb18030').decode(Buffer.from(text)),
    '拉丁错码.csv': new TextDecoder('windows-1252').decode(Buffer.from(text)),
    '问号.txt': '结果：' + '\ufffd'.repeat(20),
    '解不开.json': Buffer.from([0x81, 0xff, 0xfe, 0x80, 0x81, 0xff, 0x80]),
  };
  const fine = {
    '周报.md': text, 'gbk.csv': Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), 'utf16.txt': Buffer.from('\uFEFF中文', 'utf16le'),
    'cafe.txt': 'Le café est très bon à côté de l’église, déjà fermée.',
    // 长文件只看开头，切在半个汉字上不算乱码。
    '长文.txt': Buffer.from('长'.repeat(90_000)),
  };
  const files = Object.entries({...garbled, ...fine}).map(([name, data]) => put(name, data));
  for (const file of files) store.recordDelivery({files: [file], sessionKey: key});
  assert.deepEqual(titles(store), Object.keys(fine).sort());
  // 旧记录：当时没有这条判断就收进来了。
  const old = put('旧乱码.md', 'ok');
  store.recordDelivery({files: [old], sessionKey: key});
  const item = Object.values(store.load().items).find(entry => entry.title === '旧乱码.md');
  fs.writeFileSync(item.versions[0].snapshot, garbled['读错编码.md']);
  store.save();
  assert.ok(!titles(new ArtifactStore(works)).includes('旧乱码.md'));
  assert.ok(files.concat(old).every(file => fs.existsSync(file)));
});

test('后台生成的图片，回复里用 MEDIA 发给用户才进作品库', t => {
  const {root, put} = fixture(t);
  const {store, ctx, tracker, say} = delivery(root);
  const made = put('.openclaw/media/tool-image-generation/猫.png', 'png');
  const other = put('.openclaw/media/inbound/用户发来的.png', 'png');
  // 生成在交付它的这一轮之前就结束了。
  const earlier = new Date(Date.now() - 60_000);
  fs.utimesSync(made, earlier, earlier);
  tracker.noteTurn({prompt: '画只猫'}, ctx);
  say(`图在这：[猫](${made})`);
  assert.deepEqual(titles(store), [], '只给链接不算');
  say(`画好了\nMEDIA:${made}\nMEDIA:${other}`);
  assert.deepEqual(titles(store), ['猫.png']);
});
