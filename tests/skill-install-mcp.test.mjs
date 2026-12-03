// K7-2f：技能安装预览带出仓库里的 MCP 服务，确认时按选择保存连接器。全走临时目录 + file:// 假仓库。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';

function fixture(root) {
  const repo = path.join(root, 'fake-repo');
  const skill = path.join(repo, 'demo-skill');
  fs.mkdirSync(skill, {recursive: true});
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: demo\ndescription: 演示\n---\n\n正文。\n');
  fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({mcpServers: {
    'demo-tools': {command: 'node', args: ['tools.mjs']},
    'demo-remote': {url: 'https://mcp.example.com/mcp?experimental=1'},
  }}));
  return repo;
}

function harness(root) {
  const stateDir = path.join(root, 'state');
  const tempRoot = path.join(root, 'temps');
  fs.mkdirSync(stateDir, {recursive: true});
  fs.mkdirSync(tempRoot, {recursive: true});
  const methods = new Map();
  const config = {};
  const api = {
    registerGatewayMethod: (name, fn) => methods.set(name, fn),
    registerTool() {}, on() {}, registerHttpRoute() {},
    runtime: {
      state: {resolveStateDir: () => stateDir},
      config: {
        current: () => config,
        async mutateConfigFile({mutate}) {
          const draft = structuredClone(config);
          mutate(draft);
          for (const key of Object.keys(config)) delete config[key];
          Object.assign(config, draft);
          return {};
        },
      },
    },
  };
  registerRichRuntime(api, {stateDir, tempRoot, allowLocalRepo: true});
  const call = (name, params) => new Promise(resolve => methods.get(name)({params, respond: (ok, value, error) => resolve({ok, value, error})}));
  return {stateDir, tempRoot, config, call};
}

test('预览带出 mcp 列表和 warnings，安装选中 MCP 时保存连接器，没选就不存', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  assert.deepEqual(preview.value.mcp.map(item => item.name), ['demo-tools', 'demo-remote']);
  assert.deepEqual(preview.value.mcpWarnings, []);
  assert.equal(preview.value.mcp[0].config.command, 'node');

  const confirm = await h.call('pinkie.skills.installConfirm', {
    token: preview.value.token,
    skills: [preview.value.skills[0]],
    mcp: ['demo-tools'],
  });
  assert.equal(confirm.ok, true, confirm.error?.message);
  assert.deepEqual(confirm.value.installed, ['demo']);
  assert.deepEqual(confirm.value.mcpInstalled, ['demo-tools']);
  assert.equal(h.config.mcp.servers['demo-tools'].command, 'node');
  assert.equal(h.config.mcp.servers['demo-remote'], undefined, '没选的 MCP 不保存');
});

test('不传 mcp 时行为和原来一样：只装技能，不碰连接器', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: [preview.value.skills[0]]});
  assert.equal(confirm.ok, true, confirm.error?.message);
  assert.deepEqual(confirm.value.installed, ['demo']);
  assert.equal(h.config.mcp, undefined);
});

test('同名 MCP 已存在：报中文错、不覆盖', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  h.config.mcp = {servers: {'demo-tools': {command: 'old'}}};
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {
    token: preview.value.token, skills: [preview.value.skills[0]], mcp: ['demo-tools'],
  });
  assert.equal(confirm.ok, false);
  assert.match(confirm.error.message, /[一-龥]/);
  assert.match(confirm.error.message, /同名/);
  assert.equal(h.config.mcp.servers['demo-tools'].command, 'old');
});

// K7-2g：校验都在写盘之前；保存 MCP 失败时本次写的技能全部撤掉，不留半截。
const skillEntries = stateDir => {
  const dir = path.join(stateDir, 'skills');
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};

function fixtureTwoSkills(root, remoteUrl = 'https://mcp.example.com/mcp?experimental=1') {
  const repo = path.join(root, 'fake-repo-2');
  for (const [dir, name] of [['alpha-skill', 'alpha'], ['beta-skill', 'beta']]) {
    fs.mkdirSync(path.join(repo, dir), {recursive: true});
    fs.writeFileSync(path.join(repo, dir, 'SKILL.md'), `---\nname: ${name}\ndescription: 演示\n---\n\n正文。\n`);
  }
  fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({mcpServers: {
    'demo-tools': {command: 'node', args: ['tools.mjs']},
    'demo-remote': {url: remoteUrl},
  }}));
  return repo;
}

test('K7-2g：同名 MCP 已存在时一个技能都不写', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  h.config.mcp = {servers: {'demo-tools': {command: 'old'}}};
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixtureTwoSkills(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['alpha', 'beta'], mcp: ['demo-tools']});
  assert.equal(confirm.ok, false);
  assert.match(confirm.error.message, /同名/);
  assert.deepEqual(skillEntries(h.stateDir), []);
  assert.equal(h.config.mcp.servers['demo-tools'].command, 'old');
});

test('K7-2g：MCP 配置不合格（地址带 token）时一个技能都不写、连接器也不存', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixtureTwoSkills(root, 'https://mcp.example.com/mcp?token=x')).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['alpha'], mcp: ['demo-tools', 'demo-remote']});
  assert.equal(confirm.ok, false);
  assert.match(confirm.error.message, /[一-龥]/);
  assert.deepEqual(skillEntries(h.stateDir), []);
  assert.equal(h.config.mcp?.servers?.['demo-tools'], undefined, '一批里有一个不合格就都不存');
});

test('K7-2g：选了两个技能、第二个本机已有时，第一个也不写', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  fs.mkdirSync(path.join(h.stateDir, 'skills', 'beta'), {recursive: true});
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixtureTwoSkills(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['alpha', 'beta']});
  assert.equal(confirm.ok, false);
  assert.match(confirm.error.message, /已经装有技能「beta」/);
  assert.deepEqual(skillEntries(h.stateDir), ['beta']);
});

test('K7-2g：同一次重复选同一个 MCP 报错、不写', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixtureTwoSkills(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['alpha'], mcp: ['demo-tools', 'demo-tools']});
  assert.equal(confirm.ok, false);
  assert.match(confirm.error.message, /重复/);
  assert.deepEqual(skillEntries(h.stateDir), []);
  assert.equal(h.config.mcp?.servers?.['demo-tools'], undefined);
});
