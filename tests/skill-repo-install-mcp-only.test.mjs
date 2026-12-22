import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';

async function fixture(t, {withSkill = false, failCommit = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k7-mcp-only-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const repo = path.join(root, 'repository');
  const stateDir = path.join(root, 'state');
  const tempRoot = path.join(root, 'previews');
  for (const dir of [repo, stateDir, tempRoot]) fs.mkdirSync(dir);
  const servers = {
    alpha: {url: 'https://alpha.example.invalid/mcp'},
    beta: {url: 'https://beta.example.invalid/mcp'},
  };
  fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({mcpServers: servers}));
  if (withSkill) fs.writeFileSync(path.join(repo, 'SKILL.md'), '---\nname: demo\ndescription: 演示\n---\n正文。\n');
  const handlers = new Map();
  const configPath = path.join(stateDir, 'fixture-config.json');
  const original = '{"mcp":{"servers":{"existing":{"url":"https://existing.example.invalid/mcp"}}}}\n';
  fs.writeFileSync(configPath, original);
  const current = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  let writes = 0;
  let attempts = 0;
  registerRichRuntime({
    registerGatewayMethod: (name, fn) => handlers.set(name, fn),
    registerTool() {}, on() {}, registerHttpRoute() {},
    runtime: {
      state: {resolveStateDir: () => stateDir},
      config: {current, async mutateConfigFile({mutate}) {
        attempts++;
        const draft = current();
        mutate(draft);
        if (failCommit) throw new Error('模拟配置写入失败');
        const staged = configPath + '.next';
        fs.writeFileSync(staged, JSON.stringify(draft));
        fs.renameSync(staged, configPath);
        writes++;
        return {};
      }},
    },
  }, {stateDir, tempRoot, allowLocalRepo: true});
  const call = (name, params) => new Promise(resolve => handlers.get('pinkie.skills.' + name)({
    params, respond: (ok, value, error) => resolve({ok, value, error}),
  }));
  const result = await call('installPreview', {url: pathToFileURL(repo).href});
  assert.equal(result.ok, true, result.error?.message);
  assert.deepEqual(result.value.mcp.map(x => x.name).sort(), ['alpha', 'beta']);
  const {token, skills} = result.value;
  assert.deepEqual(skills.map(x => x.name), withSkill ? ['demo'] : []);
  return {
    stateDir, current, writes: () => writes, attempts: () => attempts,
    configUnchanged: () => assert.equal(fs.readFileSync(configPath, 'utf8'), original),
    confirm: selection => call('installConfirm', {token, skills: [], ...selection}),
    cancel: () => call('installCancel', {token}),
    previews: () => fs.readdirSync(tempRoot),
  };
}

test('纯 MCP 仓库：只原子写入选中的连接器，不创建技能目录，预览仅消费一次', async t => {
  const h = await fixture(t);
  const result = await h.confirm({mcp: ['beta']});
  assert.equal(result.ok, true, result.error?.message);
  assert.deepEqual(result.value, {ok: true, installed: [], mcpInstalled: ['beta']});
  assert.deepEqual(Object.keys(h.current().mcp.servers).sort(), ['beta', 'existing']);
  assert.equal(h.current().mcp.servers.beta.url, 'https://beta.example.invalid/mcp');
  assert.equal(h.writes(), 1);
  assert.deepEqual(fs.readdirSync(h.stateDir), ['fixture-config.json']);
  assert.deepEqual(h.previews(), []);
  assert.match((await h.confirm({mcp: ['beta']})).error.message, /预览已过期/);
});

test('两项为空时不写盘，并保留预览供重新选择', async t => {
  const h = await fixture(t);
  for (const selection of [{}, {mcp: []}]) {
    const result = await h.confirm(selection);
    assert.equal(result.ok, false);
    assert.match(result.error.message, /至少.*技能.*MCP/);
  }
  assert.equal(h.attempts(), 0);
  h.configUnchanged();
  assert.deepEqual(fs.readdirSync(h.stateDir), ['fixture-config.json']);
  assert.equal(h.previews().length, 1);
  assert.equal((await h.confirm({mcp: ['alpha']})).ok, true);
});

test('已指定但不存在的技能不会被合法 MCP 选项掩盖', async t => {
  const h = await fixture(t);
  const result = await h.confirm({skills: ['missing'], mcp: ['alpha']});
  assert.equal(result.ok, false);
  assert.match(result.error.message, /没有找到选中的技能/);
  assert.equal(h.attempts(), 0);
  h.configUnchanged();
  assert.equal((await h.cancel()).ok, true);
});

for (const [label, mcp, expected] of [
  ['未知服务', ['alpha', 'not-previewed'], /没有找到预览中的 MCP/],
  ['重复选择', ['alpha', 'alpha'], /重复选了连接器/],
  ['错误类型', 'alpha', /MCP 服务格式无效/],
]) {
  test(label + '：配置保持原样，清掉无效预览', async t => {
    const h = await fixture(t);
    const result = await h.confirm({mcp});
    assert.equal(result.ok, false);
    assert.match(result.error.message, expected);
    assert.equal(h.attempts(), 0);
    h.configUnchanged();
    assert.deepEqual(fs.readdirSync(h.stateDir), ['fixture-config.json']);
    assert.deepEqual(h.previews(), []);
  });
}

for (const withSkill of [false, true]) {
  test((withSkill ? '混合' : '纯 MCP') + '保存失败时没有半装和残留预览', async t => {
    const h = await fixture(t, {withSkill, failCommit: true});
    const result = await h.confirm({skills: withSkill ? ['demo'] : [], mcp: ['alpha', 'beta']});
    assert.equal(result.ok, false);
    assert.match(result.error.message, /模拟配置写入失败/);
    assert.equal(h.attempts(), 1);
    assert.equal(h.writes(), 0);
    h.configUnchanged();
    assert.deepEqual(fs.readdirSync(h.stateDir), ['fixture-config.json']);
    assert.deepEqual(h.previews(), []);
  });
}

test('混合回滚不依赖递归 mkdir 的返回值，并重试短暂的 Windows 拒绝删除', async t => {
  const h = await fixture(t, {withSkill: true, failCommit: true});
  const skillsRoot = path.join(h.stateDir, 'skills');
  const mkdir = fs.mkdirSync;
  t.mock.method(fs, 'mkdirSync', (dir, options) => {
    const result = mkdir(dir, options);
    return dir === skillsRoot && options?.recursive ? undefined : result;
  });
  const rmdir = fs.rmdirSync;
  let retries = 0;
  t.mock.method(fs, 'rmdirSync', (dir, options) => {
    if (dir === skillsRoot && retries++ === 0) {
      throw Object.assign(new Error('模拟 Windows 临时占用'), {code: 'EPERM'});
    }
    return rmdir(dir, options);
  });
  const result = await h.confirm({skills: ['demo'], mcp: ['alpha']});
  assert.match(result.error.message, /模拟配置写入失败/);
  assert.deepEqual(fs.readdirSync(h.stateDir), ['fixture-config.json']);
  assert.ok(retries >= 2);
  h.configUnchanged();
  assert.deepEqual(h.previews(), []);
});

test('混合回滚保留原有技能目录和内容', async t => {
  const h = await fixture(t, {withSkill: true, failCommit: true});
  const skillsRoot = path.join(h.stateDir, 'skills');
  fs.mkdirSync(skillsRoot);
  fs.writeFileSync(path.join(skillsRoot, 'keep.txt'), '原有内容');
  const result = await h.confirm({skills: ['demo'], mcp: ['alpha']});
  assert.match(result.error.message, /模拟配置写入失败/);
  assert.deepEqual(fs.readdirSync(skillsRoot), ['keep.txt']);
  assert.equal(fs.readFileSync(path.join(skillsRoot, 'keep.txt'), 'utf8'), '原有内容');
  h.configUnchanged();
  assert.deepEqual(h.previews(), []);
});
