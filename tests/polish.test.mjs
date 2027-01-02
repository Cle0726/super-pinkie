// 挑成品的样子（polish.mjs）：走完整条路，文件、留底、换回都是真的，只有模型是假的。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {LIMITS, Polish, TOOL, createCritiqueTool, registerPolish} from '../services/mode-architecture/polish.mjs';

const KEY = 'agent:project:main';
const ASK = '帮我做一个奶茶店的网页，要好看一点';
const spot = (where = '首屏标题', why = '和正文一样大，第一眼不知道看哪', fix = '放到 72px，压在大图左下') => ({where, why, fix});
const three = [spot(), spot('三张卡片', '等宽等高，像随便哪个模板', '换成一张大图加两条窄文字'), spot('主图', '灰色占位块，看着没做完', '换成一张真的奶茶图')];
const words = result => result.content[0].text;

function scene(t, {mode = 'project', key = KEY, prompt = ASK, sample = ''} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const work = path.join(dir, '奶茶店'), page = path.join(work, 'index.html'), css = path.join(work, 'style.css'), shot = path.join(work, 'index.preview.png');
  fs.mkdirSync(work);
  let clock = Date.now();
  const records = [], polish = new Polish({root: path.join(dir, 'state'), now: () => clock, artifacts: () => ({record: entry => records.push(entry)})}), ctx = {sessionKey: key, workspaceDir: work};
  // 文件时间和钟一起往前走，不靠真的等。
  const put = (file, text) => { clock += 1000; fs.writeFileSync(file, text); fs.utimesSync(file, clock / 1000, clock / 1000); };
  const tool = (toolName, params, run = () => {}, result = 'ok') => {
    const event = {toolName, toolCallId: `${toolName}-${clock}`, params}, blocked = polish.beforeTool(event, ctx);
    if (blocked) return blocked;
    run(); clock += 1000;
    polish.afterTool({...event, result: {content: [{type: 'text', text: result}]}}, ctx);
  };
  const write = (file, text) => tool('write', {path: file, content: text}, () => put(file, text), `Successfully wrote ${text.length} bytes to ${file}`);
  const look = (file = shot) => { tool('exec', {command: `look-page ${page}`}, () => put(file, `shot-${clock}`), `截图：${file}`); return tool('read', {path: file}, () => {}, 'Read image file [image/png]'); };
  const pick = params => polish.critique(key, params, work);
  return {dir, work, page, css, shot, polish, records, key, tool, write, look, pick, put, read: file => fs.readFileSync(file, 'utf8'), say: (text, extra = {}) => polish.begin({mode, sessionKey: key, prompt: text, ...extra}), begun: polish.begin({mode, sessionKey: key, prompt, sample}), tick: ms => { clock += ms; }};
}
const firstRound = (s, extra = {}) => { s.write(s.css, 'h1{font-size:20px}'); s.write(s.page, '<link href="style.css" rel="stylesheet"><h1>v1</h1>'); s.look(); return s.pick({files: [s.page], worst: three, ...extra}); };

test('三轮：先挑三处，改完截图和上一版比，差了换回，手里留的是最好的一版', t => {
  const s = scene(t);
  assert.match(words(firstRound(s)), /第 1 轮（最多 3 轮）/);
  assert.deepEqual(s.polish.status(KEY), {phase: 'polishing', round: 1, max: 3});
  s.write(s.css, 'h1{font-size:72px}'); s.look();
  assert.match(words(s.pick({better: 'now', worst: [spot('留白')]})), /第 2 轮/);
  // 第三版改糟了：只动了样式表，也要跟着换回来。
  s.write(s.css, 'h1{font-size:300px}'); s.look();
  const third = words(s.pick({better: 'last', worst: [spot('配色')]}));
  assert.match(third, /第 3 轮/);
  assert.match(third, /已经换回第 2 版/);
  assert.equal(s.read(s.css), 'h1{font-size:72px}');
  s.write(s.page, '<link href="style.css" rel="stylesheet"><h1>v4</h1>'); s.look();
  const done = s.pick({better: 'now', worst: [spot()]});
  assert.match(words(done), /挑完了，留的是第 4 版/);
  assert.equal(s.polish.status(KEY), null);
  assert.equal(s.read(s.page).includes('v4'), true);
  // 换回旧版不能被当成「用户退回了旧版」学进喜好里。
  assert.ok(s.records.length && s.records.every(entry => entry.source === 'tool'));
});

test('「没问题」、没改、改完没看、没说哪版好，都不收', t => {
  const s = scene(t);
  s.write(s.page, '<h1>v1</h1>');
  assert.match(words(s.pick({files: [s.page], worst: three})), /还没看过/);
  s.look();
  for (const worst of [[], [spot()], [spot(), spot(), {where: '整体', why: '没问题', fix: '不用改'}]]) {
    const result = s.pick({files: [s.page], worst});
    assert.equal(result.isError, true);
    assert.match(words(result), /至少指出 3 处/);
  }
  assert.equal(s.polish.status(KEY), null, '没收下的不算一轮');
  s.pick({files: [s.page], worst: three});
  assert.match(words(s.pick({better: 'now', worst: three})), /还没改/);
  s.write(s.page, '<h1>v2</h1>');
  // 改之前的旧截图、只看了素材，都不算看过。
  s.tool('read', {path: s.shot}, () => {}, 'Read image file [image/png]');
  assert.match(words(s.pick({better: 'now', worst: three})), /还没看过/);
  s.look();
  const ask = words(s.pick({worst: three}));
  assert.match(ask, /better 没填/);
  const old = /截图在 (\S+?\.png)/.exec(ask)[1];
  assert.ok(fs.existsSync(old) && old !== s.shot, '上一版的截图另存着，不会被同名的新截图盖掉');
  assert.match(words(s.pick({better: 'now', worst: [spot()]})), /第 2 轮/);
});

test('改过两轮，说得出还剩什么、为什么不改，才能提前收', t => {
  const s = scene(t);
  firstRound(s);
  const next = (text, params) => { s.write(s.page, text); s.look(); return words(s.pick(params)); };
  assert.match(next('<h1>v2</h1>', {better: 'now', left: '页脚字有点小，但那是法定说明，不抢主角'}), /没问题」不收/);
  assert.match(words(s.pick({better: 'now', worst: [spot()]})), /第 2 轮/);
  assert.match(next('<h1>v3</h1>', {better: 'now', left: '没问题'}), /不收/);
  assert.match(words(s.pick({better: 'now', left: '页脚字有点小，但那是法定说明，不抢主角'})), /挑完了/);
});

test('就用这版：改到一半的换回留底的那版，之后谁再动都换回来，只许打开确认', t => {
  const s = scene(t);
  firstRound(s);
  s.write(s.page, '<h1>改到一半');
  assert.deepEqual(s.polish.finish(KEY), {ok: true, phase: 'closing', round: 1, max: 3});
  assert.match(s.read(s.page), /v1/);
  const told = s.tool('exec', {command: 'ls'});
  assert.equal(told.block, true);
  assert.match(told.blockReason, /就用这版.*第 1 版.*改到一半的没要/s);
  assert.equal(s.write(s.page, '<h1>还想改</h1>').block, true);
  // 用命令绕过去改的，一结束就换回来。
  s.tool('exec', {command: 'python build.py'}, () => s.put(s.page, '<h1>脚本又写了一遍</h1>'));
  assert.match(s.read(s.page), /v1/);
  assert.match(words(s.pick({better: 'now', worst: three})), /就用这版/);
  assert.match(s.polish.missing(KEY, '网页做好了'), /打开 index\.html 看一眼/);
  s.look();
  assert.equal(s.polish.missing(KEY, '网页做好了'), '');
  s.polish.ended(KEY, {success: true});
  assert.equal(s.polish.status(KEY), null);
  assert.deepEqual(s.polish.finish(KEY), {ok: false});
});

test('就用这版：改完也看过的就是这版；点的时候正在写文件，等它写完再定', t => {
  const s = scene(t);
  firstRound(s);
  s.write(s.page, '<h1>v2 看过了</h1>'); s.look();
  s.polish.finish(KEY);
  assert.match(s.read(s.page), /v2 看过了/);

  const b = scene(t, {key: 'agent:thinking:main', mode: 'ideas'});
  firstRound(b);
  b.tool('write', {path: b.page}, () => {
    b.put(b.page, '<h1>写了一半');
    b.polish.finish(b.key);
    assert.match(b.read(b.page), /写了一半/, '不在写的中途动文件');
    b.put(b.page, '<h1>写完了，可没看过</h1>');
  });
  assert.match(b.read(b.page), /v1/);
});

test('用户中途说的话排最前：说了以后的版本才算数，再差也不换回去', t => {
  const s = scene(t);
  firstRound(s);
  s.polish.ended(KEY, {success: false}); // 「立即追加」会先打断这一轮
  s.write(s.css, 'h1{');
  const carry = s.say('标题再大一点，别用棕色');
  assert.match(carry, /上一件还在改样子.*第 1 轮.*改到一半.*排最前/s);
  s.write(s.css, 'h1{font-size:96px;color:#111}'); s.look();
  assert.match(words(s.pick({better: 'last', worst: [spot()]})), /第 2 轮/);
  assert.equal(s.read(s.css), 'h1{font-size:96px;color:#111}');
  // 没另开一轮、直接插进来的话也一样；同一句从两个口子进来只记一次。
  s.polish.heard(KEY, '按钮换成描边'); s.polish.heard(KEY, '按钮换成描边');
  assert.equal(s.polish.jobs.get(KEY).notes.length, 1);
});

test('打字说「就用这版」「别改了」和点按钮一样；要做另一件就放下这件', t => {
  for (const said of ['就用这版', '可以了', '别改了', '停']) {
    const s = scene(t);
    firstRound(s);
    s.polish.ended(KEY, {success: false});
    s.write(s.page, '<h1>半截');
    assert.match(s.say(said), /就用这版/, said);
    assert.match(s.read(s.page), /v1/, said);
    assert.notEqual(s.look()?.block, true, '已经跟她说过了，直接去打开看');
  }
  const s = scene(t);
  firstRound(s);
  s.polish.ended(KEY, {success: false});
  assert.equal(s.say('再帮我做一份新品发布的 PPT'), '');
  assert.equal(s.polish.jobs.get(KEY).round, 0);
});

test('没挑过就想交、挑了没比就想交，各有一句提醒；没做完、在等用户回答时不提', t => {
  const s = scene(t);
  assert.equal(s.polish.missing(KEY, '好的，我来做'), '');
  s.write(s.page, '<h1>v1</h1>'); s.look();
  assert.match(s.polish.missing(KEY, '网页做好了，双击就能打开'), /样子还没挑过/);
  assert.equal(s.polish.missing(KEY, '还没做完，图片还在生成'), '');
  s.tool('ask_user', {question: '要哪张图？'});
  assert.equal(s.polish.missing(KEY, '网页做好了'), '');
  s.look(); s.pick({files: [s.page], worst: three});
  assert.match(s.polish.missing(KEY, '网页做好了'), /第 1 轮挑出来的还没比过/);
});

test('小改、公文、视频、手机来的、无限制和子代理不走这里；先问了风格再做的还是这件', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const polish = new Polish({root: dir}), asked = (prompt, {key = KEY, mode = 'project', ...extra} = {}) => { polish.begin({mode, sessionKey: key, prompt, ...extra}); return Boolean(polish.jobs.get(key)?.asked); };
  for (const [key, mode] of [['agent:main:main', 'chat'], ['agent:project:main', 'project'], ['agent:thinking:main', 'ideas'], ['agent:learning:main', 'learning']]) assert.equal(asked(ASK, {key, mode}), true, mode);
  assert.equal(asked('好的，蓝色', {}), true);
  polish.jobs.clear();
  for (const prompt of ['把首页按钮改成绿色', '写一份放假通知，按公文格式', '帮我做一个 30 秒的产品宣传视频', '今天好累']) assert.equal(asked(prompt), false, prompt);
  assert.equal(asked(ASK, {phone: true}), false);
  for (const key of ['agent:unrestricted:main', 'agent:project:main:subagent:1']) assert.equal(asked(ASK, {key}), false, key);
});

test('有用户满意过的成品就拿它对着比，没有也照样挑', t => {
  const sample = '/tmp/samples/old.html';
  assert.ok(words(firstRound(scene(t, {sample}))).includes(sample));
  assert.match(words(firstRound(scene(t))), /做得最好的那家/);
  assert.doesNotMatch(words(firstRound(scene(t, {sample}))), /只比做工/);
  // 想法模式挑定了方向：只比做工，样子不往旧的那件靠。
  const s = scene(t); s.say('再做一个书店的网页，要好看一点', {sample, loose: true});
  assert.match(words(firstRound(s)), /old\.html[\s\S]*只比做工[\s\S]*别往它那边靠/);
});

test('几天前的留底会清掉', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  for (const [name, age] of [['old', LIMITS.keepMs + 1000], ['new', 1000]]) { fs.mkdirSync(path.join(dir, name)); const at = (Date.now() - age) / 1000; fs.utimesSync(path.join(dir, name), at, at); }
  new Polish({root: dir});
  assert.deepEqual(fs.readdirSync(dir), ['new']);
});

test('接到 App 上：四个模式和 Metre 有工具，按钮的接口能停', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'polish-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const hooks = {}, methods = {}, tools = [];
  const polish = registerPolish({registerTool: (factory, options) => tools.push({factory, options}), on: (name, run) => { hooks[name] = run; }, registerGatewayMethod: (name, run) => { methods[name] = run; }}, {root: dir, artifacts: () => null});
  assert.equal(tools[0].options.name, TOOL);
  for (const agent of ['main', 'project', 'thinking', 'learning', 'metre']) assert.ok(tools[0].factory({sessionKey: `agent:${agent}:main`}), agent);
  for (const sessionKey of ['agent:unrestricted:main', 'agent:roles:x', 'agent:main:main:subagent:1']) assert.equal(tools[0].factory({sessionKey}), null, sessionKey);
  const page = path.join(dir, 'a.html'), png = path.join(dir, 'a.preview.png'), ctx = {sessionKey: KEY, workspaceDir: dir};
  fs.writeFileSync(page, '<h1>1</h1>'); hooks.after_tool_call({toolName: 'write', params: {path: page}, result: `Successfully wrote 9 bytes to ${page}`}, ctx);
  await new Promise(done => setTimeout(done, 20));
  fs.writeFileSync(png, 'x'); hooks.after_tool_call({toolName: 'read', params: {path: png}, result: 'Read image file [image/png]'}, ctx);
  const result = await createCritiqueTool(polish, ctx).execute('1', {files: [page], worst: three});
  assert.match(words(result), /第 1 轮/);
  let answer;
  const respond = (...value) => { answer = value; };
  methods['pinkie.polish.finish']({params: {sessionKey: KEY}, respond});
  assert.deepEqual(answer, [true, {ok: true, phase: 'closing', round: 1, max: 3}]);
  assert.equal(hooks.before_tool_call({toolName: 'edit', params: {path: page}}, ctx).block, true);
  methods['pinkie.polish.finish']({params: {sessionKey: 'nope'}, respond});
  assert.equal(answer[0], false);
});
