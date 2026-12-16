// K7-1d 复发防护：「从 GitHub 安装技能」的交互逻辑（预览 → 选技能 → 安装 / 取消）。
// 不连真网关：window.__laolaoSidebar.gwRequest 换成本地假实现，按 K7-1c 的三个方法形状回包。
// 用 tests/fixtures/mini-dom.cjs 的最小 DOM 跑，不依赖 Playwright；视觉由 tools/pr-shots 的截图脚本负责。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {createDocument} = require('./fixtures/mini-dom.cjs');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'ui/injections/laolao-skill-install.js'), 'utf8');

const FILES = [
  {path: 'SKILL.md', size: 120, isScript: false},
  {path: 'run.sh', size: 40, isScript: true},
  {path: 'tools/build.py', size: 90, isScript: true},
  {path: 'notes.txt', size: 12, isScript: false},
];
const SKILLS = [
  {name: 'demo-skill', description: '演示技能', dir: '.', skillMdPath: 'SKILL.md', text: '---\nname: demo-skill\n---\n'},
  {name: 'second-skill', description: '第二个', dir: 'second', skillMdPath: 'second/SKILL.md', text: '---\nname: second-skill\n---\n'},
];

function harness({preview = {token: 'tok-1', files: FILES, skills: SKILLS, warnings: []}, failPreview = null} = {}) {
  const document = createDocument();
  const calls = [];
  const responses = {
    'pinkie.skills.installPreview': () => { if (failPreview) throw new Error(failPreview); return preview; },
    'pinkie.skills.installConfirm': params => ({ok: true, installed: params.skills.map(skill => typeof skill === 'string' ? skill : skill.name)}),
    'pinkie.skills.installCancel': () => ({ok: true}),
  };
  const listeners = new Map();
  const intervals = new Map();
  const polls = [];
  let nextTimer = 1;
  const window = {
    document,
    Pinkie: {domWatch: {poll(fn) { polls.push(fn); return {stop() {}}; }}},
    localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
    __laolaoSidebar: {
      gwRequest: async (method, params) => {
        calls.push({method, params});
        const handler = responses[method];
        if (!handler) throw new Error('没有这个方法：' + method);
        return structuredClone(handler(params));
      },
    },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener() {},
    setInterval(fn) { const id = nextTimer++; intervals.set(id, fn); return id; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout(fn) { return nextTimer++; },
    clearTimeout() {},
  };
  const context = {
    window, document, globalThis: {navigator: {platform: 'Linux'}}, navigator: {platform: 'Linux'},
    Map, Set, Array, Object, Promise, Math, Number, String, Boolean, JSON, Error, structuredClone,
    setTimeout: window.setTimeout, clearTimeout: window.clearTimeout,
    setInterval: window.setInterval, clearInterval: window.clearInterval,
    URL, Intl, Date,
  };
  context.globalThis = context;
  vm.runInNewContext(SOURCE, context, {filename: 'laolao-skill-install.js'});
  return {document, window, calls, polls, context, tick: () => [...intervals.values()].forEach(fn => fn())};
}

const tick = () => new Promise(resolve => setImmediate(resolve));

function mount(env) {
  const api = env.window.Pinkie?.skillInstall;
  assert.ok(api, 'laolao-skill-install.js 必须挂在 window.Pinkie.skillInstall 下');
  const target = env.document.createElement('openclaw-skills-page');
  env.document.body.append(target);
  api.mount(target);
  return target;
}

// 真页面里技能页是客户端路由画的：脚本先加载，页面后出现，靠 domWatch.poll 补挂。
function skillsPage(env) {
  const page = env.document.createElement('openclaw-skills-page');
  env.document.body.append(page);
  return page;
}

const q = (root, sel) => root.querySelector(sel);
// mini-dom 的 textContent 不会自动汇总子节点，这里自己拼出可见文字。
const text = node => (node.textContent || '') + node.children.map(text).join('');

test('挂载后有输入框和「预览」键，点预览走 installPreview 并列出全部文件', async () => {
  const env = harness();
  const target = mount(env);
  const input = q(target, 'input.pk-skill-install__url');
  assert.ok(input, '要有仓库地址输入框');
  assert.ok(q(target, 'button.pk-skill-install__preview'), '要有「预览」键');
  input.value = 'https://github.com/owner/repo';
  q(target, 'button.pk-skill-install__preview').click();
  await tick(); await tick(); await tick();
  assert.equal(env.calls.filter(c => c.method === 'pinkie.skills.installPreview').length, 1);
  assert.equal(env.calls.find(c => c.method === 'pinkie.skills.installPreview').params.url, 'https://github.com/owner/repo');
  const rows = target.querySelectorAll('.pk-skill-install__file');
  assert.equal(rows.length, FILES.length, '文件清单要列出全部文件');
  assert.deepEqual(rows.map(r => r.querySelector('.pk-skill-install__path').textContent.trim()), FILES.map(f => f.path));
});

test('脚本文件高亮，普通文件不高亮', async () => {
  const env = harness();
  const target = mount(env);
  q(target, 'input.pk-skill-install__url').value = 'https://github.com/owner/repo';
  q(target, 'button.pk-skill-install__preview').click();
  await tick(); await tick(); await tick();
  const rows = target.querySelectorAll('.pk-skill-install__file');
  const scriptRows = rows.filter(r => r.classList.contains('pk-skill-install__file--script'));
  assert.deepEqual(scriptRows.map(r => r.querySelector('.pk-skill-install__path').textContent.trim()), ['run.sh', 'tools/build.py']);
});

test('列出要装的技能，默认选中全部；取消勾选后只装选中的', async () => {
  const env = harness();
  const target = mount(env);
  q(target, 'input.pk-skill-install__url').value = 'https://github.com/owner/repo';
  q(target, 'button.pk-skill-install__preview').click();
  await tick(); await tick(); await tick();
  const boxes = target.querySelectorAll('input.pk-skill-install__pick');
  assert.equal(boxes.length, SKILLS.length);
  assert.ok(boxes.every(b => b.checked), '默认全选');
  boxes[1].checked = false;
  q(target, 'button.pk-skill-install__confirm').click();
  await tick(); await tick(); await tick();
  const confirm = env.calls.find(c => c.method === 'pinkie.skills.installConfirm');
  assert.ok(confirm, '要调用 installConfirm');
  assert.equal(confirm.params.token, 'tok-1');
  assert.deepEqual([...confirm.params.skills], ['demo-skill']);
});

test('同名技能在预览中按目录区分；只勾选第二项时按其目录安装', async () => {
  const skills = [
    {name: 'demo', dir: '.'},
    {name: 'demo', dir: 'examples/demo', duplicateOf: '.'},
    {name: 'unique', dir: 'other'},
  ];
  const env = harness({preview: {token: 'tok-dup', files: [], skills, warnings: []}});
  const target = mount(env);
  q(target, 'input.pk-skill-install__url').value = 'https://github.com/owner/repo';
  q(target, 'button.pk-skill-install__preview').click();
  await tick();
  assert.deepEqual(target.querySelectorAll('.pk-skill-install__pick-name').map(el => el.textContent),
    ['demo · .', 'demo · examples/demo', 'unique']);
  target.querySelectorAll('.pk-skill-install__pick')[0].checked = false;
  q(target, 'button.pk-skill-install__confirm').click();
  await tick();
  const confirm = env.calls.find(call => call.method === 'pinkie.skills.installConfirm');
  assert.deepEqual(structuredClone(confirm.params), {token: 'tok-dup', skills: [{name: 'demo', dir: 'examples/demo'}, 'unique']});
  assert.equal(q(target, '.pk-skill-install__status').textContent, '已安装：demo、unique');
});

test('「取消」调 installCancel 并清掉清单', async () => {
  const env = harness();
  const target = mount(env);
  q(target, 'input.pk-skill-install__url').value = 'https://github.com/owner/repo';
  q(target, 'button.pk-skill-install__preview').click();
  await tick(); await tick(); await tick();
  q(target, 'button.pk-skill-install__cancel').click();
  await tick(); await tick(); await tick();
  assert.equal(env.calls.filter(c => c.method === 'pinkie.skills.installCancel').length, 1);
  assert.equal(env.calls.find(c => c.method === 'pinkie.skills.installCancel').params.token, 'tok-1');
  assert.equal(target.querySelectorAll('.pk-skill-install__file').length, 0, '取消后清单要清空');
});

test('预览失败时显示中文报错，不出现文件清单', async () => {
  const env = harness({failPreview: '技能仓库地址请用 https://github.com/<所有者>/<仓库> 格式。'});
  const target = mount(env);
  q(target, 'input.pk-skill-install__url').value = 'not a url';
  q(target, 'button.pk-skill-install__preview').click();
  await tick(); await tick(); await tick();
  const status = q(target, '.pk-skill-install__status');
  assert.match(status.textContent, /技能仓库地址/);
  assert.equal(status.dataset.state, 'error');
  assert.equal(target.querySelectorAll('.pk-skill-install__file').length, 0);
});

test('没预览过就点安装：不调用 installConfirm', async () => {
  const env = harness();
  const target = mount(env);
  const confirm = q(target, 'button.pk-skill-install__confirm');
  assert.ok(confirm.hidden, '没预览时「安装」是藏着的');
  confirm.click();
  await tick(); await tick();
  assert.equal(env.calls.filter(c => c.method === 'pinkie.skills.installConfirm').length, 0);
});

test('安装成功后显示装好的技能名，清单清掉', async () => {
  const env = harness();
  const target = mount(env);
  q(target, 'input.pk-skill-install__url').value = 'https://github.com/owner/repo';
  q(target, 'button.pk-skill-install__preview').click();
  await tick(); await tick(); await tick();
  q(target, 'button.pk-skill-install__confirm').click();
  await tick(); await tick(); await tick();
  const status = q(target, '.pk-skill-install__status');
  assert.equal(status.dataset.state, 'ok');
  assert.match(status.textContent, /demo-skill/);
  assert.equal(target.querySelectorAll('.pk-skill-install__file').length, 0);
});

test('界面只有标签、按钮和报错：没有说明段落、副标题、灰色提示', () => {
  const env = harness();
  const target = mount(env);
  const texts = [];
  const walk = el => {
    if (el.getAttribute?.('aria-hidden') === 'true') return;
    if (el.textContent && !el.children.length) texts.push(el.textContent.trim());
    for (const child of el.children) walk(child);
  };
  walk(target);
  const labels = ['从 GitHub 安装', '仓库地址', '预览', '安装', '取消'];
  for (const text of texts) {
    assert.ok(text.length <= 12, `界面文字太长，像说明段落：「${text}」`);
    assert.ok(labels.includes(text) || text === '', `出现了不在标签白名单里的文字：「${text}」`);
  }
});

test('技能页是客户端路由后画出来的：页面晚到也挂上，已有卡片不重复挂', () => {
  const env = harness();
  assert.ok(env.polls.length, '要注册 domWatch.poll 去看技能页出来没有');
  // 页面还没出现时轮询什么都不做。
  for (const poll of env.polls) poll();
  assert.equal(env.document.body.querySelectorAll('.pk-skill-install').length, 0);
  // 页面出现后轮询把它挂上。
  const page = skillsPage(env);
  for (const poll of env.polls) poll();
  assert.equal(page.querySelectorAll('.pk-skill-install').length, 1);
  // 再轮询一次不会挂第二张。
  for (const poll of env.polls) poll();
  assert.equal(page.querySelectorAll('.pk-skill-install').length, 1);
});

test('卡片插在标题下面、原生「技能」大卡片上面，和它同一层容器', () => {
  const env = harness();
  const page = skillsPage(env);
  // 真页面结构：页面标题 → .settings-workspace > .settings-workspace__body > section.card
  const header = env.document.createElement('section');
  header.className = 'content-header';
  const workspace = env.document.createElement('section');
  workspace.className = 'settings-workspace';
  const body = env.document.createElement('div');
  body.className = 'settings-workspace__body';
  const nativeCard = env.document.createElement('section');
  nativeCard.className = 'card';
  nativeCard.textContent = 'Installed skills';
  body.append(nativeCard);
  workspace.append(body);
  page.append(header, workspace);
  env.window.Pinkie.skillInstall.mount(page);
  const mine = page.querySelector('.pk-skill-install');
  assert.ok(mine, '要挂上卡片');
  assert.equal(mine.parentElement, body, '要和原生大卡片同一层容器（左右边距才对得齐）');
  assert.equal(body.children[0], mine, '要排在原生「技能」大卡片前面');
  assert.equal(body.children[1], nativeCard, '原生大卡片仍在后面');
  // 不能跑到页面标题上面去
  const order = [...page.children];
  assert.ok(order.indexOf(header) < order.indexOf(workspace), '标题要仍在这块容器前面');
});
