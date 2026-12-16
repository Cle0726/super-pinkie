// K7-2f：技能安装预览带出仓库里的 MCP 服务，确认时按选择保存连接器。全走临时目录 + file:// 假仓库。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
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

function harness(root, options = {}) {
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
  registerRichRuntime(api, {stateDir, tempRoot, allowLocalRepo: true, ...options});
  const call = (name, params) => new Promise(resolve => methods.get(name)({params, respond: (ok, value, error) => resolve({ok, value, error})}));
  return {stateDir, tempRoot, config, call};
}

// 造一个真 git 仓库（本地，测试里允许），给注入的 clone 当源。
function gitRepo(root, name, files) {
  const repo = path.join(root, name);
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(repo, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, content);
  }
  execFileSync('git', ['init', '--quiet'], {cwd: repo});
  execFileSync('git', ['add', '-A'], {cwd: repo});
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--quiet', '-m', 'init'], {cwd: repo});
  return repo;
}

// K7-2（稀疏检出漏 MCP）：真实 git clone + sparse-checkout 路径必须保留 MCP 配置。
// file:// 走整目录复制、绕开稀疏检出，覆盖不到这条路径；这里用注入 clone 把真 git 仓库
// 放进 tempDir，但稀疏检出仍由 fetchSkillRepo 自己跑（和现有 big-repo 测试同一套手法）。
function realCloneHarness(root, repo) {
  const h = harness(root, {
    clone: async args => {
      const target = args[args.length - 1];
      execFileSync('git', ['clone', '--quiet', '--no-local', '--filter=blob:none', '--sparse', pathToFileURL(repo).href, target], {stdio: 'ignore'});
    },
  });
  return h;
}

// 真实稀疏仓库：技能在 skills/demo，MCP 配置散落在仓库根、tools/plugin 和技能目录里。
const SPARSE_FILES = {
  'skills/demo/SKILL.md': '---\nname: sparse-demo\ndescription: 稀疏技能\n---\n\n正文。\n',
  '.mcp.json': JSON.stringify({mcpServers: {'root-server': {command: 'node', args: ['root.mjs']}}}),
  'tools/plugin/mcp.json': JSON.stringify({mcpServers: {'nested-server': {command: 'node', args: ['nested.mjs']}}}),
  'tools/plugin/package.json': JSON.stringify({name: 'noise', mcpServers: {'ignored-server': {command: 'node'}}}),
  'skills/demo/mcp-config.json': JSON.stringify({mcpServers: {'skill-server': {url: 'https://mcp.example.com/mcp'}}}),
  'noise/big.txt': 'x'.repeat(10_000),
};

test('K7-2：真实稀疏检出后，根目录与嵌套目录的 MCP 配置都能被预览识别', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-sparse-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const h = realCloneHarness(root, gitRepo(root, 'sparse-repo', SPARSE_FILES));
  const preview = await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/sparse-repo'});
  assert.equal(preview.ok, true, preview.error?.message);
  assert.deepEqual(preview.value.skills.map(s => s.name), ['sparse-demo']);
  assert.deepEqual(preview.value.mcp.map(item => item.name).sort(), ['ignored-server', 'nested-server', 'root-server', 'skill-server']);
  assert.deepEqual(preview.value.mcpWarnings, []);

  const confirm = await h.call('pinkie.skills.installConfirm', {
    token: preview.value.token,
    skills: [preview.value.skills[0]],
    mcp: ['root-server', 'nested-server'],
  });
  assert.equal(confirm.ok, true, confirm.error?.message);
  assert.deepEqual(confirm.value.mcpInstalled.sort(), ['nested-server', 'root-server']);
  assert.equal(h.config.mcp.servers['root-server'].command, 'node');
  assert.equal(h.config.mcp.servers['nested-server'].command, 'node');
});

test('K7-2：纯 MCP 仓库（没有 SKILL.md）稀疏检出后仍能识别配置', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-sparse-mcp-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const files = {...SPARSE_FILES};
  delete files['skills/demo/SKILL.md'];
  delete files['skills/demo/mcp-config.json'];
  const h = realCloneHarness(root, gitRepo(root, 'mcp-only', files));
  const preview = await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/mcp-only'});
  assert.equal(preview.ok, true, preview.error?.message);
  assert.deepEqual(preview.value.skills, []);
  assert.deepEqual(preview.value.mcp.map(item => item.name).sort(), ['ignored-server', 'nested-server', 'root-server']);
  assert.deepEqual(preview.value.mcpWarnings, []);
});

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
