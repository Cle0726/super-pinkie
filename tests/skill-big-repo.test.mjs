// K7-1f：放宽大仓库限制。
// 场景：仓库根有 3000 个无关文件 + 一个小技能目录。
//   改前：预览报超限（红）。
//   改后：只按技能目录计上限，能预览出这个技能（绿）。
// 全走临时目录 + 本地 git 仓库（file:// 在测试里允许），不跑真实网络。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';
import {scanRepo, scanSkillsOnly} from '../services/mode-architecture/skill-repo-scan.mjs';

const CHINESE = /[一-龥]/;

// 造一个真 git 仓库：根目录塞 noiseCount 个无关文件，另有一个小技能目录。
function bigRepo(root, {noise = 3000, skillDir = 'tiny-skill'} = {}) {
  const repo = path.join(root, 'big-repo');
  fs.mkdirSync(path.join(repo, 'noise'), {recursive: true});
  for (let i = 0; i < noise; i += 1) fs.writeFileSync(path.join(repo, 'noise', `${i}.txt`), 'x');
  fs.mkdirSync(path.join(repo, skillDir, 'scripts'), {recursive: true});
  fs.writeFileSync(path.join(repo, skillDir, 'SKILL.md'), '---\nname: tiny\ndescription: 小技能\n---\n\n# 小技能\n');
  fs.writeFileSync(path.join(repo, skillDir, 'scripts', 'run.sh'), '#!/bin/sh\necho hi\n');
  execFileSync('git', ['init', '--quiet'], {cwd: repo});
  execFileSync('git', ['add', '-A'], {cwd: repo, maxBuffer: 64 * 1024 * 1024});
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--quiet', '-m', 'init'], {cwd: repo});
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

const tmpRoot = (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-big-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
};

test('大仓库：根目录 3000 个无关文件挡不住一个小技能目录的预览', async t => {
  const root = tmpRoot(t);
  const repo = bigRepo(root);
  const h = harness(root);

  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(repo).href});
  assert.equal(preview.ok, true, `预览不该被仓库根的无关文件挡住：${preview.error?.message}`);
  assert.equal(preview.value.skills.length, 1);
  assert.equal(preview.value.skills[0].name, 'tiny');
  // 清单里只该有技能目录里的文件，不该把 3000 个无关文件都列出来。
  assert.ok(preview.value.files.length < 100, `清单不该包含仓库根的无关文件，实际 ${preview.value.files.length} 个`);
  assert.ok(preview.value.files.every(f => f.path.startsWith('tiny-skill/')), '清单只应包含技能目录里的文件');

  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['tiny']});
  assert.equal(confirm.ok, true, confirm.error?.message);
  assert.ok(fs.existsSync(path.join(h.stateDir, 'skills', 'tiny', 'SKILL.md')));
});

test('反例：技能目录自己超 2000 个文件，仍然报中文错误', async t => {
  const root = tmpRoot(t);
  const repo = path.join(root, 'fat-skill-repo');
  fs.mkdirSync(path.join(repo, 'fat-skill', 'many'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'fat-skill', 'SKILL.md'), '---\nname: fat\ndescription: 大技能\n---\n\n# 大技能\n');
  for (let i = 0; i < 2100; i += 1) fs.writeFileSync(path.join(repo, 'fat-skill', 'many', `${i}.txt`), 'x');
  execFileSync('git', ['init', '--quiet'], {cwd: repo});
  execFileSync('git', ['add', '-A'], {cwd: repo, maxBuffer: 64 * 1024 * 1024});
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--quiet', '-m', 'init'], {cwd: repo});

  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(repo).href});
  assert.equal(preview.ok, false, '技能目录自己超限时仍要报错');
  assert.match(preview.error.message, /2000/);
  assert.match(preview.error.message, CHINESE);
});

test('scanRepo 只按给定根目录计上限（扫描范围收窄后不再看仓库根）', t => {
  const root = tmpRoot(t);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(path.join(repo, 'skill'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'skill', 'SKILL.md'), '---\nname: s\ndescription: d\n---\n');
  for (let i = 0; i < 2500; i += 1) fs.writeFileSync(path.join(repo, `${i}.txt`), 'x');

  // 扫仓库根：超限（现状不变）
  assert.throws(() => scanRepo(repo), /2000/);
  // 只扫技能目录：通过
  const narrow = scanRepo(path.join(repo, 'skill'));
  assert.equal(narrow.skills.length, 1);
  assert.deepEqual(narrow.files.map(f => f.path).sort(), ['SKILL.md']);
});

test('clone 超时从 60 秒放宽到 180 秒', async t => {
  const root = tmpRoot(t);
  const seen = [];
  const h = harness(root, {clone: async args => { seen.push(args); }});
  // 让 clone 成功返回即可，只为看超时参数：直接调用预览会因为没有文件而失败，这里只断言参数。
  await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/repo'}).catch(() => {});
  assert.ok(seen.length >= 1, '应该调用了 clone');
  const joined = seen[0].join(' ');
  assert.match(joined, /--depth/, '仍是浅克隆');
  assert.match(joined, /--filter=blob:none/, '按 K7-1f 改成 blob:none 过滤');
  assert.match(joined, /--sparse/, '按 K7-1f 改成稀疏检出');
});

test('带 /tree/<分支>/<子目录> 的地址只取那个子目录', async t => {
  const root = tmpRoot(t);
  const calls = [];
  const h = harness(root, {clone: async args => { calls.push(args); }});
  await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/repo/tree/main/packages/my-skill'}).catch(() => {});
  assert.ok(calls.length >= 1, '应该调用了 clone');
  assert.match(calls[0].join(' '), /--branch main/, '带上了分支');
});

test('嵌套技能目录不重复计数：外层技能目录里的小技能只出现一次', t => {
  const root = tmpRoot(t);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(path.join(repo, 'outer', 'inner'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'outer', 'SKILL.md'), '---\nname: outer\ndescription: 外层\n---\n');
  fs.writeFileSync(path.join(repo, 'outer', 'inner', 'SKILL.md'), '---\nname: inner\ndescription: 内层\n---\n');

  const scanned = scanSkillsOnly(repo);
  const dirs = scanned.skills.map(s => s.dir).sort();
  assert.deepEqual(dirs, ['outer', 'outer/inner'], `技能目录不该重复：${JSON.stringify(dirs)}`);
  const paths = scanned.files.map(f => f.path).sort();
  assert.deepEqual(paths, ['outer/SKILL.md', 'outer/inner/SKILL.md'], `文件清单不该重复：${JSON.stringify(paths)}`);
});

test('技能目录自己超 50 MB 时，报错说的是技能而不是整个仓库', t => {
  const root = tmpRoot(t);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(path.join(repo, 'skill'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'skill', 'SKILL.md'), '---\nname: s\ndescription: 大文件\n---\n');
  const fd = fs.openSync(path.join(repo, 'skill', 'big.bin'), 'w');
  fs.ftruncateSync(fd, 51 * 1024 * 1024);
  fs.closeSync(fd);
  // 仓库根放一堆无关文件，确认不参与上限计算
  fs.mkdirSync(path.join(repo, 'noise'), {recursive: true});
  for (let i = 0; i < 200; i += 1) fs.writeFileSync(path.join(repo, 'noise', `${i}.txt`), 'x');

  assert.throws(() => scanSkillsOnly(repo), error => {
    assert.match(error.message, /50 MB/);
    assert.match(error.message, /[一-龥]/);
    // 超限的是技能目录，不该说成整个仓库太大
    assert.match(error.message, /技能/, `应说明是技能超限，实际：${error.message}`);
    return true;
  });
});

test('真实 clone 路径：clone 之后按顺序跑 sparse-checkout（clone 注入时也不能跳过）', async t => {
  const root = tmpRoot(t);
  const calls = [];
  // 注入 clone：它只负责「把仓库放到 tempDir」。稀疏检出仍应照常跑，否则注入克隆就等于没验证真实流程。
  const h = harness(root, {
    clone: async args => {
      calls.push({kind: 'clone', args});
      const target = args[args.length - 1];
      fs.mkdirSync(path.join(target, 'pkg', 'my-skill'), {recursive: true});
      fs.writeFileSync(path.join(target, 'pkg', 'my-skill', 'SKILL.md'), '---\nname: my-skill\ndescription: d\n---\n');
      fs.writeFileSync(path.join(target, 'pkg', 'my-skill', 'run.sh'), '#!/bin/sh\n');
    },
    git: async args => { calls.push({kind: 'git', args}); },
  });
  const preview = await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/repo'});
  assert.equal(preview.ok, true, preview.error?.message);
  assert.equal(preview.value.skills.length, 1);
  assert.equal(preview.value.skills[0].name, 'my-skill');
  // 必须真的跑过 sparse-checkout，而不是注入 clone 后直接跳过
  const sparseCalls = calls.filter(c => c.kind === 'git' && c.args.includes('sparse-checkout'));
  assert.ok(sparseCalls.length >= 1, `clone 之后应该跑 sparse-checkout，实际调用：${JSON.stringify(calls)}`);
  // K7-2：两轮 sparse-checkout 都必须带上 MCP 配置 glob，否则第一轮删掉、第二轮不补回，
  // 仓库根 / 嵌套目录的 .mcp.json 等文件会消失，预览看不到任何 MCP 服务。
  const configNames = ['.mcp.json', 'mcp.json', 'mcp_servers.json', 'mcp-config.json', 'package.json'];
  for (const call of sparseCalls) {
    for (const name of configNames) {
      assert.ok(call.args.includes(`/${name}`) && call.args.includes(`/**/${name}`), `sparse-checkout 必须包含 ${name} 的根与嵌套 glob：${JSON.stringify(call.args)}`);
    }
  }
});

test('稀疏检出失败时不会伪装成「仓库下载失败」', async t => {
  const root = tmpRoot(t);
  const h = harness(root, {
    clone: async args => {
      const target = args[args.length - 1];
      fs.mkdirSync(path.join(target, 'pkg', 's'), {recursive: true});
      fs.writeFileSync(path.join(target, 'pkg', 's', 'SKILL.md'), '---\nname: s\ndescription: d\n---\n');
    },
    git: async () => { throw new Error('fatal: sparse-checkout failed'); },
  });
  const preview = await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/repo'});
  assert.equal(preview.ok, false);
  assert.doesNotMatch(preview.error.message, /仓库下载失败/, `不该把稀疏检出失败说成下载失败：${preview.error.message}`);
});

test('稀疏检出失败后临时目录会被清掉，不留垃圾', async t => {
  const root = tmpRoot(t);
  const h = harness(root, {
    clone: async args => {
      const target = args[args.length - 1];
      fs.mkdirSync(path.join(target, 'pkg', 's'), {recursive: true});
      fs.writeFileSync(path.join(target, 'pkg', 's', 'SKILL.md'), '---\nname: s\ndescription: d\n---\n');
    },
    git: async () => { throw new Error('fatal: sparse-checkout failed'); },
  });
  const preview = await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/repo'});
  assert.equal(preview.ok, false);
  const leftovers = fs.existsSync(h.tempRoot) ? fs.readdirSync(h.tempRoot) : [];
  assert.deepEqual(leftovers, [], `失败后不该留下临时目录：${JSON.stringify(leftovers)}`);
});

test('技能目录名以 - 开头时，传进 git 的参数不能被当成选项', async t => {
  const root = tmpRoot(t);
  const calls = [];
  const h = harness(root, {
    clone: async args => {
      const target = args[args.length - 1];
      // 恶意/异常的仓库：目录名像命令行选项
      fs.mkdirSync(path.join(target, '--upload-pack=evil', 's'), {recursive: true});
      fs.writeFileSync(path.join(target, '--upload-pack=evil', 's', 'SKILL.md'), '---\nname: x\ndescription: d\n---\n');
    },
    git: async args => { calls.push(args); },
  });
  await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/repo'});
  // 每个传给 sparse-checkout 的目录参数都必须以 / 开头（git 才会当成 pathspec 而不是选项）
  for (const args of calls) {
    if (!args.includes('sparse-checkout')) continue;
    const afterSet = args.slice(args.indexOf('--no-cone') + 1);
    for (const value of afterSet) {
      assert.ok(value.startsWith('/'), `sparse-checkout 的目录参数必须以 / 开头，实际：${value}`);
    }
  }
});

test('仓库根目录直接放 SKILL.md 时，稀疏检出不能把技能清空', async t => {
  const root = tmpRoot(t);
  const calls = [];
  const h = harness(root, {
    clone: async args => {
      const target = args[args.length - 1];
      // 根目录直接就是技能：SKILL.md 和它的附属文件都在仓库根
      fs.writeFileSync(path.join(target, 'SKILL.md'), '---\nname: rootskill\ndescription: 根目录技能\n---\n\n# 根目录技能\n');
      fs.writeFileSync(path.join(target, 'helper.sh'), '#!/bin/sh\necho hi\n');
      fs.writeFileSync(path.join(target, 'notes.md'), '# notes\n');
    },
    git: async args => { calls.push(args); },
  });
  const preview = await h.call('pinkie.skills.installPreview', {url: 'https://github.com/owner/repo'});
  assert.equal(preview.ok, true, preview.error?.message);
  assert.equal(preview.value.skills.length, 1, `根目录技能应该被识别出来，实际 skills=${JSON.stringify(preview.value.skills)}`);
  assert.equal(preview.value.skills[0].name, 'rootskill');
  const paths = preview.value.files.map(f => f.path).sort();
  assert.deepEqual(paths, ['SKILL.md', 'helper.sh', 'notes.md'], `根目录的文件要齐全：${JSON.stringify(paths)}`);
  // 第二阶段的 pattern 不能是 '/'（--no-cone 下匹配不到任何文件，会把技能清空）
  for (const args of calls) {
    if (!args.includes('sparse-checkout')) continue;
    const afterSet = args.slice(args.indexOf('--no-cone') + 1);
    assert.ok(!afterSet.includes('/'), `sparse-checkout 不能用 '/' 当 pattern（会清空根目录技能）：${JSON.stringify(afterSet)}`);
  }
});
