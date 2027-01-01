import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {CARD_IDS, codeSituation, forgetCards, pickCard, routingKinds, workCardBlock} from '../services/mode-architecture/work-cards.mjs';
import {WORK_KINDS, classifyWorkKind} from '../services/mode-architecture/work-kinds.mjs';
import {toolboxCaps} from '../services/mode-architecture/skill-routes.mjs';
import {boundProjectRoot, forgetBrief, projectBrief, projectBriefBlock} from '../services/mode-architecture/project-brief.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-brief-'));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); };

test('code requests are split by situation', () => {
  assert.equal(codeSituation('帮我看看这段代码有没有问题'), 'review');
  assert.equal(codeSituation('给 utils.py 补几个单元测试'), 'test');
  assert.equal(codeSituation('把这个文件重构一下，拆成几个函数'), 'refactor');
  assert.equal(codeSituation('登录接口报错 500，修一下'), 'bug');
  assert.equal(codeSituation('写一个批量改文件名的脚本'), 'new');
  assert.equal(codeSituation('给记录页加一个按月导出'), 'change');
  assert.equal(codeSituation(''), 'change');
});

test('a code message gets a short card that ends with the full playbook path', () => {
  forgetCards();
  const card = workCardBlock(['code'], '给记录页加一个按月导出', {mode: 'project', sessionKey: 'agent:project:a', playbookRoot: '/ws'});
  assert.match(card, /^【这件活：在已有项目里改代码】/);
  assert.match(card, /不编命令/);
  assert.match(card, /code_edit/);
  assert.match(card, /run_tests/);
  assert.ok(card.endsWith(path.join('/ws', 'playbooks', 'coding.md')));
  assert.ok(card.length < 900, `card is ${card.length} chars`);
});

test('the same card is given in full once per session, again after compaction', () => {
  forgetCards();
  const options = {mode: 'project', sessionKey: 'agent:project:b', playbookRoot: '/ws'};
  const first = workCardBlock(['code'], '登录报错了', options);
  const second = workCardBlock(['code'], '还是报错', options);
  assert.match(first, /1\. 先复现/);
  assert.ok(second.length < 160 && /前面给过/.test(second), second);
  assert.match(workCardBlock(['code'], '写一个爬虫脚本', options), /1\. 技术我来选/, 'a different card is still given in full');
  forgetCards('agent:project:b');
  assert.match(workCardBlock(['code'], '又报错', options), /1\. 先复现/);
});

test('no card for the unrestricted mode, small talk, or kinds without a card', () => {
  forgetCards();
  assert.equal(workCardBlock(['code'], '写个脚本', {mode: 'none'}), '');
  assert.equal(workCardBlock(['simple'], '你好', {mode: 'project'}), '');
  assert.equal(workCardBlock(['ideas'], '给奶茶店起个名字', {mode: 'chat'}), '');
  assert.equal(workCardBlock(['writing'], '翻译成英文：今天天气很好', {mode: 'chat'}), '');
  assert.equal(workCardBlock([], '', {mode: 'project'}), '');
  assert.equal(pickCard(['writing', 'web_ui'], '做个页面'), 'web_ui');
});

test('every card stays short and points at a playbook that ships in every mode', () => {
  for (const id of CARD_IDS) {
    forgetCards();
    const [kind] = id.split('.');
    const prompts = {review: '帮我看看这段代码', test: '补单元测试', refactor: '重构一下', bug: '报错了', new: '写一个脚本', change: '加个功能',
      slides: '做个PPT', word: '写一份合同', copy: '写段文案', poster: '做张海报'};
    const card = workCardBlock([kind], prompts[id.split('.')[1]] || '做一下', {mode: 'project'});
    assert.ok(card, id);
    assert.ok(card.length <= 900, `${id}: ${card.length}`);
    const book = /playbooks\/([a-z-]+\.md)$/.exec(card)?.[1];
    assert.ok(book, id);
    for (const mode of ['chat', 'project', 'thinking', 'learning']) assert.ok(fs.existsSync(path.join(ROOT, 'personas', mode, 'playbooks', book)), `${mode}/${book}`);
  }
});

// 分类 → 补认日常办公活 → 给卡，和 mode-architecture-core.mjs 里走的是同一条路。
const officeCard = (prompt, mode = 'chat') => {
  const routed = routingKinds(classifyWorkKind(prompt, {mode}), prompt, {mode});
  return pickCard(routed.kinds, prompt, {mode});
};

test('office work gets its own card: slides, Word and official papers, copy and email, posters', () => {
  const cases = {
    'document.slides': ['帮我做一份毕业答辩的PPT，十页左右', '帮我做个季度工作汇报PPT', '做个班会课件', '把讲稿做成PPT', '做PPT并写讲稿', '给PPT第三页加个图表', 'make slides for my thesis defense'],
    'document.word': ['写个放假通知，按公文格式', '写个放假通知', '写个停水通知贴在楼下', '做个班级值日排班表', '能帮我做个排班表吗？', '做个签到表，明天开会用', '帮我写份租房合同', '帮我拟一份请示',
      '开个在职证明', '帮我写一份实习报告，word的', '帮我排一下论文格式', '把我这份简历改一下，投产品运营', '帮我写个活动方案'],
    'writing.copy': ['帮我写一篇小红书文案，介绍我家的手工饼干', '帮我写一封给老师的请假邮件', '帮我写一段五十字的生日祝福', '帮我写一封辞职信', '帮我写一份招聘启事', '写封道歉信，主题是迟到', '帮我写PPT的演讲稿', '帮我润色一下这段文案', '发微信给老板说我请假', '不知道怎么写，帮我写一封请假邮件'],
    'image_print.poster': ['帮我设计一张音乐节海报', '帮我做个朋友圈宣传图，周末买一送一', '做个公众号首图', '做个婚礼请柬', '帮我做张优惠活动的图', '做个小红书封面，讲租房避坑'],
  };
  const misses = Object.entries(cases).flatMap(([want, prompts]) => prompts.map(prompt => [prompt, want, officeCard(prompt)]).filter(([, , got]) => got !== want));
  assert.deepEqual(misses, []);
});

test('office cards stay out of reading, translating, asking, software and other pictures', () => {
  for (const prompt of ['帮我总结一下这个PPT讲了什么', '帮我看看这份合同有没有坑', '把这几个PDF合并成一个', '总结一下这篇文章', '帮我看看这篇文章写得怎么样', '把这封邮件翻译成英文', '写首诗', '给孩子出 10 道两位数加法题',
    '你会写合同吗', '排班表怎么做比较合理', '请示和报告有什么区别', '写个合同管理系统', '写个消息队列', '写个通知功能', '写完通知我一声', '开个会通知大家', '证明根号 2 是无理数',
    '做个logo', '做个头像', '把这张照片背景换成白的', '帮我做个三天的成都旅游攻略', '今天好累',
    // 问思路的不给动手的卡（第一句也是老模式注入基线里的样本）
    '给这个新产品起几个名字，顺便想想海报怎么设计', 'PPT怎么做才好看', '请假邮件怎么写']) assert.equal(officeCard(prompt), '', prompt);
  // 网页、写代码、排错那几句照旧，不会拿到办公卡。
  for (const [prompt, card] of [['用 Python 写一个批量重命名照片的小工具', 'web_ui'], ['写个 Python 脚本，把这个网站的新闻标题抓下来', 'code.new'], ['把登录页的按钮改成蓝色', 'web_ui'], ['网页打不开，一片空白', 'debugging'],
    ['帮我做个班级值日排班的小工具', 'web_ui']]) assert.equal(officeCard(prompt), card, prompt);
  assert.equal(officeCard('写个通知功能', 'project'), 'code.change');
});

test('everyday office wording only widens routing; the gates keep the classifier result', () => {
  for (const [prompt, kind, kinds] of [['做个班级值日排班表', 'craft', ['document']], ['写个放假通知', 'simple', ['document']], ['帮我写一封辞职信', 'simple', ['writing']], ['做个婚礼请柬', 'craft', ['image_print']]]) {
    const classified = classifyWorkKind(prompt);
    assert.equal(classified.kind, kind, prompt);
    assert.deepEqual(routingKinds(classified, prompt).kinds, kinds, prompt);
    assert.deepEqual(classified.kinds, [kind], 'the classifier result itself is not touched');
  }
  // 为一张排班表不先下载几百 MB 的 LibreOffice；正经做 PPT、Word 照旧备齐。
  assert.ok(!toolboxCaps(['document'], {light: true}).includes('office-view'));
  assert.ok(toolboxCaps(['document']).includes('office-view'));
});

test('the office cards say what the playbooks say, and a repeat is one line about that job', () => {
  const full = (kind, prompt) => { forgetCards(); return workCardBlock([kind], prompt, {mode: 'chat'}); };
  assert.match(full('document', '做个PPT'), /标题写结论[\s\S]*分几次生成[\s\S]*用 read 一页一页看/);
  assert.match(full('document', '写个通知，按公文格式'), /w:eastAsia[\s\S]*三号仿宋[\s\S]*转成图片/);
  assert.match(full('writing', '写段文案'), /给谁看[\s\S]*赋能[\s\S]*发不发由用户定/);
  assert.match(full('image_print', '做张海报'), /不要任何文字[\s\S]*300 像素/);
  forgetCards();
  const options = {mode: 'chat', sessionKey: 'agent:main:office'};
  workCardBlock(['document'], '做个PPT', options);
  const again = workCardBlock(['document'], '给PPT加一页', options);
  assert.ok(again.length < 160 && /前面给过.*分几次生成/.test(again), again);
  assert.doesNotMatch(again, /真的跑过/);
});

// 12-21 特意加的「创作类说得太短先问一句」不能被卡片顶掉：问的那一轮不给卡，答完再给，卡里也不叫她再问。
test('ask-first for short creative requests still comes before the card', async () => {
  const {ModeArchitecture} = await import('../services/mode-architecture/index.mjs');
  forgetCards();
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'main', sessionKey: 'agent:main:ask-then-card', workspaceDir: tmp()};
  const ask = runtime.prompt({prompt: '帮我设计一张音乐节海报', messages: []}, ctx);
  assert.match(ask.appendContext, /第一步只调用 ask_user/);
  assert.doesNotMatch(ask.appendSystemContext, /【这件活：/);
  const answered = runtime.prompt({prompt: '【回答碧琪的提问】鲜明有力', messages: []}, ctx);
  assert.match(answered.appendContext, /不重复问题/);
  assert.match(answered.appendSystemContext, /【这件活：做海报、封面、宣传图】[\s\S]*不再问第二遍/);
  const sheet = runtime.prompt({prompt: '做个班级值日排班表', messages: []}, ctx).appendSystemContext;
  assert.match(sheet, /【这件活：做 Word、公文、表格文件】/);
  assert.doesNotMatch(sheet, /canvas-design|【这次的视觉方向】/);
});

test('the code kind routes to the coding playbooks, and they exist', () => {
  assert.deepEqual([...WORK_KINDS.code.playbooks], ['coding.md', 'debugging.md', 'code-stacks.md']);
  assert.ok(classifyWorkKind('把 utils.js 重构一下', {mode: 'project'}).kinds.includes('code'));
});

test('project mode gives a code card to coding requests the classifier leaves as simple', () => {
  const card = (prompt, mode = 'project') => pickCard(classifyWorkKind(prompt, {mode}).kinds, prompt, {mode});
  assert.equal(card('实现一个 LRU 缓存'), 'code.new');
  assert.equal(card('加个暗色模式'), 'code.change');
  assert.equal(card('add pagination to the users endpoint'), 'code.change');
  assert.equal(card('登录接口报 500 了'), 'code.bug');
  assert.equal(card('为什么我的 for 循环只跑一次'), 'code.bug');
  assert.equal(card('合并冲突了帮我解决'), 'code.bug');
  assert.equal(card('这个函数是干嘛的'), 'code.review');
  assert.equal(card('把这个 Python 2 的脚本升级到 3'), 'code.change');
  assert.equal(card('这个项目怎么跑起来'), 'code.change');
  assert.equal(card('给这个项目加一个导出 CSV 的函数'), 'code.change');
  assert.equal(card('fix the failing test in auth.test.ts'), 'debugging');
  // 不是在要改代码的，不给卡
  for (const prompt of ['你好', '谢谢', '今天天气怎么样', '你是什么模型', '帮我写一篇小红书文案', '给我讲个笑话', '好的']) assert.ok(!card(prompt).startsWith('code.'), prompt);
  // 别的模式不放宽
  assert.equal(card('加个暗色模式', 'chat'), '');
  assert.equal(card('实现一个 LRU 缓存', 'thinking'), '');
});

test('project brief reads real commands from package.json and never invents a test command', () => {
  const root = tmp();
  write(path.join(root, 'package.json'), JSON.stringify({type: 'module', scripts: {dev: 'vite', lint: 'eslint .', test: 'echo "Error: no test specified" && exit 1', seed: 'node seed.js'}, dependencies: {react: '^19', vite: '^7'}}));
  write(path.join(root, 'pnpm-lock.yaml'), '');
  write(path.join(root, 'src/App.jsx'), '');
  write(path.join(root, 'node_modules/x/index.js'), '');
  write(path.join(root, 'README.md'), '# demo');
  write(path.join(root, 'AGENTS.md'), 'rules');
  write(path.join(root, '.git/HEAD'), 'ref: refs/heads/feature/导出\n');
  const brief = projectBrief(root);
  assert.match(brief, /Node\.js（React、Vite）/);
  assert.match(brief, /包管理器 pnpm/);
  assert.match(brief, /启动：pnpm run dev（= vite）/);
  assert.match(brief, /没有可用的 test 命令，不要直接跑 npm test/);
  assert.match(brief, /检查：pnpm run lint/);
  assert.match(brief, /其他脚本：seed/);
  assert.match(brief, /项目自己的规矩：AGENTS\.md/);
  assert.match(brief, /当前分支 feature\/导出/);
  assert.match(brief, /src\/：App\.jsx/);
  assert.match(brief, /不用看的：node_modules/);
  assert.ok(!/node_modules\/：/.test(brief));
  assert.ok(brief.length <= 1400);
});

test('project brief handles Python, plain web pages, unknown and missing folders', () => {
  const py = tmp();
  write(path.join(py, 'requirements.txt'), 'flask\npytest\n');
  write(path.join(py, 'app.py'), '');
  write(path.join(py, 'tests/test_app.py'), '');
  const brief = projectBrief(py);
  assert.match(brief, /Python（Flask）/);
  assert.match(brief, /还没有虚拟环境/);
  assert.match(brief, /测试：python -m pytest -q/);
  assert.match(brief, /没有 git/);

  const web = tmp();
  write(path.join(web, '我的 页面/index.html'), '<p>');
  write(path.join(web, 'index.html'), '<p>');
  assert.match(projectBrief(web), /纯网页/);

  const unknown = tmp();
  write(path.join(unknown, 'notes.txt'), 'x');
  assert.match(projectBrief(unknown), /没认出来/);

  assert.equal(projectBrief(tmp()), '', 'an empty folder has nothing to say');
  assert.equal(projectBrief(path.join(os.tmpdir(), 'no-such-folder-pinkie')), '');
  assert.equal(projectBrief(''), '');
});

test('a broken package.json is reported, not thrown', () => {
  const root = tmp();
  write(path.join(root, 'package.json'), '{oops');
  assert.match(projectBrief(root), /解析不了/);
});

test('the brief follows the session binding, is given once, and again when the project changes', () => {
  forgetBrief();
  const state = tmp();
  const project = tmp();
  write(path.join(project, 'package.json'), JSON.stringify({scripts: {start: 'node a.js'}}));
  write(path.join(state, 'project-scope/bindings.json'), JSON.stringify({'agent:project:s1': {root: project, name: 'demo', created: 1}}));
  assert.equal(boundProjectRoot('agent:project:s1', {stateRoot: state}), project);
  assert.equal(boundProjectRoot('agent:project:other', {stateRoot: state}), '');
  assert.equal(boundProjectRoot('agent:project:s1', {stateRoot: tmp()}), '', 'no bindings file');
  assert.match(projectBriefBlock('agent:project:s1', {stateRoot: state}), /启动：npm start/);
  assert.equal(projectBriefBlock('agent:project:s1', {stateRoot: state}), '', 'not repeated');
  assert.equal(projectBriefBlock('agent:project:other', {stateRoot: state}), '', 'unbound session');
  const later = new Date(Date.now() + 5000);
  write(path.join(project, 'package.json'), JSON.stringify({scripts: {start: 'node b.js'}}));
  fs.utimesSync(path.join(project, 'package.json'), later, later);
  assert.match(projectBriefBlock('agent:project:s1', {stateRoot: state}), /node b\.js/, 'changed package.json is re-read');
  forgetBrief('agent:project:s1');
  assert.match(projectBriefBlock('agent:project:s1', {stateRoot: state}), /node b\.js/, 'given again after compaction');
});

test('end to end: the real prompt hook adds the card and the project brief for a coding message, and not for small talk', async (t) => {
  const {ModeArchitecture} = await import('../services/mode-architecture/index.mjs');
  forgetCards(); forgetBrief();
  const state = tmp(), workspace = tmp(), project = tmp();
  write(path.join(project, 'package.json'), JSON.stringify({scripts: {dev: 'vite', test: 'vitest run'}}));
  write(path.join(project, 'src/main.js'), '');
  const sessionKey = 'agent:project:e2e';
  write(path.join(state, 'project-scope/bindings.json'), JSON.stringify({[sessionKey]: {root: project, name: 'demo', created: 1}}));
  const before = process.env.PINKIE_STATE_ROOT;
  process.env.PINKIE_STATE_ROOT = state;
  t.after(() => { if (before === undefined) delete process.env.PINKIE_STATE_ROOT; else process.env.PINKIE_STATE_ROOT = before; });
  const runtime = new ModeArchitecture();
  const ctx = {agentId: 'project', sessionKey, workspaceDir: workspace};
  const {appendSystemContext: first, appendContext: firstTurn} = runtime.prompt({prompt: '加个暗色模式', messages: []}, ctx);
  assert.match(first, /【这件活：在已有项目里改代码】/);
  assert.ok(first.includes(path.join(workspace, 'playbooks', 'coding.md')), 'the playbook path is absolute, inside the mode workspace');
  assert.match(firstTurn, /【项目速览】/);
  assert.match(firstTurn, /测试：npm test（= vitest run）/);
  assert.doesNotMatch(first, /【项目速览】/);
  const {appendSystemContext: second, appendContext: secondTurn} = runtime.prompt({prompt: '给 parser.js 再加一个参数', messages: []}, ctx);
  assert.match(second, /前面给过的那张要点卡/);
  assert.doesNotMatch(second, /【项目速览】/);
  assert.doesNotMatch(secondTurn || '', /【项目速览】/, 'the brief is not repeated while the project is unchanged');
  const chat = runtime.prompt({prompt: '谢谢', messages: []}, ctx).appendSystemContext;
  assert.doesNotMatch(chat, /【这件活/);
  runtime.afterCompaction({}, {sessionKey});
  const {appendSystemContext: again, appendContext: againTurn} = runtime.prompt({prompt: '登录接口报 500 了', messages: []}, ctx);
  assert.match(again, /【这件活：修 bug】\S*\n?[\s\S]*1\. 先复现/);
  assert.match(againTurn, /【项目速览】/, 'given again after compaction');
  const unrestricted = runtime.prompt({prompt: '加个暗色模式', messages: []}, {agentId: 'unrestricted', sessionKey: 'agent:unrestricted:x', workspaceDir: workspace}).appendSystemContext || '';
  assert.doesNotMatch(unrestricted, /【这件活/);
});

test('routing treats coding requests the classifier leaves as simple as code, only in project mode', () => {
  const simple = {kind: 'simple', kinds: ['simple']};
  for (const prompt of ['实现一个 LRU 缓存', 'add pagination to the users endpoint', '给这个函数加个超时参数']) {
    assert.deepEqual(routingKinds(simple, prompt, {mode: 'project'}).kinds, ['code'], prompt);
  }
  assert.deepEqual(routingKinds(simple, '登录接口报 500 了', {mode: 'project'}).kinds, ['code']);
  assert.equal(routingKinds(simple, '实现一个 LRU 缓存', {mode: 'chat'}), simple);
  assert.equal(routingKinds(simple, '你好呀', {mode: 'project'}), simple);
  const web = {kind: 'web_ui', kinds: ['web_ui']};
  assert.equal(routingKinds(web, '做一个记账网页', {mode: 'project'}), web);
});
