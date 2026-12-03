// W7 回归：两个真实缺陷（K7-mac-evidence §2.3 / §2.4）。
//
// 用例 A（缺陷 A）：仓库根有 SKILL.md，同时子目录 foo-skill/SKILL.md 也有技能。
//   scanSkillsOnly 的 skillMdPath 是「相对仓库根」，installPreview 过去当成「相对技能目录」拼成
//   foo-skill/foo-skill/SKILL.md → ENOENT。断言：两个技能都能预览，且都能完整装成。
// 用例 B（缺陷 B）：目标 stateDir 里已有同名技能 existing，本次同时请求 new-one 与 existing。
//   过去先复制 new-one、再在 existing 上抛错，留下半装目录，且预览临时目录不清。
//   断言：报错、0 个新文件落盘、临时克隆目录被清理。
//
// 全走临时目录 + file:// 假仓库（测试里允许），不联网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';

const CHINESE = /[一-龥]/;

function harness(root) {
  const stateDir = path.join(root, 'state');
  const tempRoot = path.join(root, 'temps');
  fs.mkdirSync(stateDir, {recursive: true});
  fs.mkdirSync(tempRoot, {recursive: true});
  const methods = new Map();
  const api = {
    registerGatewayMethod: (name, fn) => methods.set(name, fn),
    registerTool() {}, on() {}, registerHttpRoute() {},
    runtime: {
      state: {resolveStateDir: () => stateDir},
      config: {current: () => ({}), mutateConfigFile: async () => ({})},
    },
  };
  registerRichRuntime(api, {stateDir, tempRoot, allowLocalRepo: true});
  const call = (name, params) => new Promise(resolve => methods.get(name)({params, respond: (ok, value, error) => resolve({ok, value, error})}));
  return {stateDir, tempRoot, call};
}

const tmpRoot = (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k7-w7-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
};

const skillMd = (name, description) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

// 根目录一个技能 + 子目录一个技能（nuwa-skill 的常见布局）。
function rootAndChildRepo(root) {
  const repo = path.join(root, 'root-and-child');
  fs.mkdirSync(repo, {recursive: true});
  fs.writeFileSync(path.join(repo, 'SKILL.md'), skillMd('root-skill', '根目录技能'));
  fs.writeFileSync(path.join(repo, 'root-helper.md'), '# 根技能说明\n');
  fs.mkdirSync(path.join(repo, 'foo-skill'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'foo-skill', 'SKILL.md'), skillMd('foo-skill', '子目录技能'));
  fs.mkdirSync(path.join(repo, 'foo-skill', 'scripts'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'foo-skill', 'scripts', 'run.sh'), '#!/bin/sh\necho foo\n');
  return repo;
}

const skillsDirEntries = (stateDir) => {
  const dir = path.join(stateDir, 'skills');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};
const tempEntries = (tempRoot) => (fs.existsSync(tempRoot) ? fs.readdirSync(tempRoot) : []);

test('用例 A：根 SKILL.md + 子目录技能都能预览（不路径翻倍）', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(rootAndChildRepo(root)).href});
  assert.equal(preview.ok, true, `根 + 子目录布局预览不该失败：${preview.error?.message}`);
  const names = preview.value.skills.map(s => s.name).sort();
  assert.deepEqual(names, ['foo-skill', 'root-skill'], `应预览出两个技能，实际：${JSON.stringify(preview.value.skills.map(s => [s.name, s.dir]))}`);
  const foo = preview.value.skills.find(s => s.name === 'foo-skill');
  assert.ok(foo, '子目录技能要出现');
  assert.equal(foo.dir, 'foo-skill');
});

test('用例 A：根 SKILL.md + 子目录技能都能完整装成，文件齐全', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(rootAndChildRepo(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['root-skill', 'foo-skill']});
  assert.equal(confirm.ok, true, `两个技能应都能装成：${confirm.error?.message}`);
  assert.deepEqual([...confirm.value.installed].sort(), ['foo-skill', 'root-skill']);
  assert.ok(fs.existsSync(path.join(h.stateDir, 'skills', 'root-skill', 'SKILL.md')), '根技能 SKILL.md 要在');
  assert.ok(fs.existsSync(path.join(h.stateDir, 'skills', 'foo-skill', 'SKILL.md')), '子目录技能 SKILL.md 要在');
  assert.ok(fs.existsSync(path.join(h.stateDir, 'skills', 'foo-skill', 'scripts', 'run.sh')), '子目录技能自己的脚本要一起复制');
});

test('用例 A 补：技能目录套技能目录时，skillMdPath 相对各自的技能目录', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  const repo = path.join(root, 'nested');
  fs.mkdirSync(path.join(repo, 'outer', 'inner'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'outer', 'SKILL.md'), skillMd('outer', '外层'));
  fs.writeFileSync(path.join(repo, 'outer', 'inner', 'SKILL.md'), skillMd('inner', '内层'));
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(repo).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const byDir = Object.fromEntries(preview.value.skills.map(s => [s.dir, s.skillMdPath]));
  assert.deepEqual(byDir, {outer: 'SKILL.md', 'outer/inner': 'SKILL.md'},
    `每个技能目录都该读自己的 SKILL.md，实际：${JSON.stringify(byDir)}`);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['outer', 'inner']});
  assert.equal(confirm.ok, true, confirm.error?.message);
  assert.ok(fs.existsSync(path.join(h.stateDir, 'skills', 'outer', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(h.stateDir, 'skills', 'inner', 'SKILL.md')));
});

test('用例 B：本机已装同名时报错，不留半装目录，且清掉预览临时目录', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  // 先放一个已装的 existing
  fs.mkdirSync(path.join(h.stateDir, 'skills', 'existing'), {recursive: true});
  fs.writeFileSync(path.join(h.stateDir, 'skills', 'existing', 'SKILL.md'), skillMd('existing', '已经装过'));
  const before = skillsDirEntries(h.stateDir).sort();

  const repo = path.join(root, 'collide-repo');
  fs.mkdirSync(path.join(repo, 'new-one'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'new-one', 'SKILL.md'), skillMd('new-one', '新技能'));
  fs.mkdirSync(path.join(repo, 'existing'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'existing', 'SKILL.md'), skillMd('existing', '撞名的技能'));

  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(repo).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const token = preview.value.token;

  // new-one 先选，existing 后选：过去会先写 new-one 再报错
  const confirm = await h.call('pinkie.skills.installConfirm', {token, skills: ['new-one', 'existing']});
  assert.equal(confirm.ok, false, '本机已装同名应该报错');
  assert.match(confirm.error.message, CHINESE);
  assert.match(confirm.error.message, /existing/, '报错要带撞名技能名');
  assert.deepEqual(skillsDirEntries(h.stateDir).sort(), before, `不该写任何新目录（0 个半装），实际：${JSON.stringify(skillsDirEntries(h.stateDir))}`);
  assert.equal(tempEntries(h.tempRoot).length, 0, `预览临时目录要被清掉，实际残留：${JSON.stringify(tempEntries(h.tempRoot))}`);
});

test('用例 B：倒序（existing 先选、new-one 后选）同样 0 半装且清临时目录', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  fs.mkdirSync(path.join(h.stateDir, 'skills', 'existing'), {recursive: true});
  fs.writeFileSync(path.join(h.stateDir, 'skills', 'existing', 'SKILL.md'), skillMd('existing', '已经装过'));
  const before = skillsDirEntries(h.stateDir).sort();

  const repo = path.join(root, 'collide-repo');
  for (const name of ['existing', 'new-one']) {
    fs.mkdirSync(path.join(repo, name), {recursive: true});
    fs.writeFileSync(path.join(repo, name, 'SKILL.md'), skillMd(name, name));
  }
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(repo).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['existing', 'new-one']});
  assert.equal(confirm.ok, false);
  assert.deepEqual(skillsDirEntries(h.stateDir).sort(), before);
  assert.equal(tempEntries(h.tempRoot).length, 0, `预览临时目录要被清掉，实际残留：${JSON.stringify(tempEntries(h.tempRoot))}`);
});
