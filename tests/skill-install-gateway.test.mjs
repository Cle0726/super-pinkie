// K7-1c：技能安装网关方法的测试。全走临时目录 + file:// 假仓库，不跑真实网络 git clone。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';

const CHINESE = /[一-龥]/;

function fixture(root) {
  const repo = path.join(root, 'fake-repo');
  const skill = path.join(repo, 'demo-skill');
  fs.mkdirSync(path.join(skill, 'scripts'), {recursive: true});
  fs.writeFileSync(path.join(skill, 'SKILL.md'), [
    '---',
    'name: Demo Skill',
    'description: 演示技能',
    'disable-model-invocation: true',
    '---',
    '',
    '# 演示',
    '',
    '正文。',
  ].join('\n'));
  fs.writeFileSync(path.join(skill, 'scripts', 'run.sh'), '#!/bin/sh\necho hi\n');
  return repo;
}

function harness(root, options = {}) {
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
  registerRichRuntime(api, {stateDir, tempRoot, allowLocalRepo: true, ...options});
  const call = (name, params) => new Promise(resolve => methods.get(name)({params, respond: (ok, value, error) => resolve({ok, value, error})}));
  return {stateDir, tempRoot, call};
}

test('预览 → 确认：扫描文件、转换头、装到 stateDir/skills/<name>，temp 被清掉', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-gateway-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  assert.equal(typeof preview.value.token, 'string');
  assert.ok(preview.value.token.length > 10);
  assert.ok(preview.value.files.some(f => f.path === 'demo-skill/SKILL.md'));
  assert.ok(preview.value.files.some(f => f.path === 'demo-skill/scripts/run.sh' && f.isScript === true));
  assert.equal(preview.value.skills.length, 1);
  assert.equal(preview.value.skills[0].name, 'demo-skill');
  assert.deepEqual(preview.value.skills[0].dropped, ['disable-model-invocation']);
  assert.equal(h.tempRoot && fs.readdirSync(h.tempRoot).length, 1, '预览留下一个临时目录');

  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: [preview.value.skills[0]]});
  assert.equal(confirm.ok, true, confirm.error?.message);
  assert.equal(confirm.value.installed.length, 1);
  const installed = path.join(h.stateDir, 'skills', 'demo-skill');
  assert.match(fs.readFileSync(path.join(installed, 'SKILL.md'), 'utf8'), /^---\nname: demo-skill\n/);
  assert.doesNotMatch(fs.readFileSync(path.join(installed, 'SKILL.md'), 'utf8'), /disable-model-invocation/);
  assert.equal(fs.readFileSync(path.join(installed, 'scripts', 'run.sh'), 'utf8'), '#!/bin/sh\necho hi\n');
  assert.deepEqual(fs.readdirSync(h.tempRoot), [], '确认后临时目录被清掉');
});

test('token 不存在 / 已取消：preview、confirm、cancel 都报中文错', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-gateway-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  for (const name of ['pinkie.skills.installConfirm', 'pinkie.skills.installCancel']) {
    const result = await h.call(name, {token: 'not-a-token', skills: []});
    assert.equal(result.ok, false, name);
    assert.match(result.error.message, CHINESE);
  }
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const cancel = await h.call('pinkie.skills.installCancel', {token: preview.value.token});
  assert.equal(cancel.ok, true, cancel.error?.message);
  assert.deepEqual(fs.readdirSync(h.tempRoot), []);
  const after = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: []});
  assert.equal(after.ok, false);
  assert.match(after.error.message, CHINESE);
});

test('已存在同名技能：报中文错、不覆盖、不复制', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-gateway-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  const target = path.join(h.stateDir, 'skills', 'demo-skill');
  fs.mkdirSync(target, {recursive: true});
  fs.writeFileSync(path.join(target, 'SKILL.md'), '原来的内容\n');

  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: [preview.value.skills[0].name]});
  assert.equal(confirm.ok, false);
  assert.match(confirm.error.message, CHINESE);
  assert.equal(fs.readFileSync(path.join(target, 'SKILL.md'), 'utf8'), '原来的内容\n');
  assert.equal(fs.readdirSync(target).length, 1, '失败时不复制别的文件');
});

test('技能目录里有符号链接：确认时报中文错，不复制链接指向的仓库外内容', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-gateway-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const repo = fixture(root);
  const secret = path.join(root, 'secret.txt');
  fs.writeFileSync(secret, '不能装进技能的内容\n');
  const link = path.join(repo, 'demo-skill', 'leak.txt');
  try { fs.symlinkSync(secret, link); }
  catch { t.skip('这个文件系统不允许建符号链接'); return; }

  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(repo).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: [preview.value.skills[0].name]});
  assert.equal(confirm.ok, false);
  assert.match(confirm.error.message, CHINESE);
  assert.match(confirm.error.message, /符号链接/);
  const installed = path.join(h.stateDir, 'skills', 'demo-skill');
  assert.equal(fs.existsSync(installed), false, '整单被拒，不留半个技能目录');
});

test('URL 格式：只收 GitHub https 仓库地址，非法地址报中文错', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-gateway-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  for (const url of ['http://github.com/a/b', 'https://example.com/a/b', 'https://github.com/a', 'https://github.com/a/b/c', 'not a url', '']) {
    const result = await h.call('pinkie.skills.installPreview', {url});
    assert.equal(result.ok, false, url);
    assert.match(result.error.message, CHINESE);
  }
  // 合法的 GitHub URL 必须走到 clone 那一步（这里注入失败，绝不求真网络）。
  const offline = harness(root, {clone: async () => { throw new Error('模拟下载失败'); }});
  const valid = await offline.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/repo/tree/main/sub'});
  assert.equal(valid.ok, false);
  assert.match(valid.error.message, /下载失败/);
});
