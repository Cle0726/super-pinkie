// K7-1g：同一个仓库里有多个目录，转换后的技能 name 相同。
// 预览要标出 duplicateOf（第一个出现的 dir）；installConfirm 同一批选了两个同名的要报中文错且不写文件；
// 只选其中一个时正常装。
// 全走临时目录 + file:// 假仓库，不连网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';

const CHINESE = /[一-龥]/;

function fixture(root) {
  // 两个目录，SKILL.md 里写同一个 name
  const repo = path.join(root, 'dup-repo');
  for (const dir of ['a-first', 'b-second']) {
    fs.mkdirSync(path.join(repo, dir), {recursive: true});
    fs.writeFileSync(path.join(repo, dir, 'SKILL.md'), '---\nname: shared-skill\ndescription: 同名技能\n---\n\n# 同名\n');
  }
  // 第三个不重名，用来确认正常技能不受影响
  fs.mkdirSync(path.join(repo, 'c-unique'), {recursive: true});
  fs.writeFileSync(path.join(repo, 'c-unique', 'SKILL.md'), '---\nname: unique-skill\ndescription: 独有技能\n---\n\n# 独有\n');
  return repo;
}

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-skill-dup-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
};

const skillsDirEntries = (stateDir) => {
  const dir = path.join(stateDir, 'skills');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};

test('预览：同名技能标出 duplicateOf，指向第一个出现的 dir', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);

  const shared = preview.value.skills.filter(s => s.name === 'shared-skill');
  assert.equal(shared.length, 2, `两个同名技能都该出现在预览里：${JSON.stringify(preview.value.skills.map(s => s.name))}`);

  // 第一个出现的没有 duplicateOf（它就是本体）
  const first = shared.find(s => s.dir === 'a-first');
  assert.ok(first, '应该有 a-first 那个');
  assert.equal(first.duplicateOf, undefined, '第一个出现的不该带 duplicateOf');

  // 第二个出现的标出 duplicateOf = 第一个的 dir
  const second = shared.find(s => s.dir === 'b-second');
  assert.ok(second, '应该有 b-second 那个');
  assert.equal(second.duplicateOf, 'a-first', `第二个同名的 duplicateOf 应指向 a-first，实际 ${second.duplicateOf}`);

  // 不重名的技能不受影响
  const unique = preview.value.skills.find(s => s.name === 'unique-skill');
  assert.ok(unique);
  assert.equal(unique.duplicateOf, undefined);
});

test('同一批选两个同名技能：报中文错，且不写任何文件', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);

  // 按名字选 shared-skill：两个同名的都会被选中
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['shared-skill']});
  assert.equal(confirm.ok, false, '同一批里两个同名技能应该报错');
  assert.match(confirm.error.message, CHINESE);
  assert.match(confirm.error.message, /同名/);
  assert.match(confirm.error.message, /shared-skill/, '报错里要带上重名的技能名');
  assert.deepEqual(skillsDirEntries(h.stateDir), [], `报错时不该写任何文件，实际：${JSON.stringify(skillsDirEntries(h.stateDir))}`);
});

test('只选一个同名技能时正常装成', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);

  // 用 {name, dir} 精确指定第一个
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: [{name: 'shared-skill', dir: 'a-first'}]});
  assert.equal(confirm.ok, true, confirm.error?.message);
  assert.deepEqual(confirm.value.installed, ['shared-skill']);
  assert.ok(fs.existsSync(path.join(h.stateDir, 'skills', 'shared-skill', 'SKILL.md')));
});

test('只选一个不重名技能时照常工作（不受本次改动影响）', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: ['unique-skill']});
  assert.equal(confirm.ok, true, confirm.error?.message);
  assert.deepEqual(confirm.value.installed, ['unique-skill']);
});

test('{name} 不带 dir 时按名字选，与传字符串等价（不回归旧调用方式）', async t => {
  const root = tmpRoot(t);
  const h = harness(root);
  const preview = await h.call('pinkie.skills.installPreview', {url: pathToFileURL(fixture(root)).href});
  assert.equal(preview.ok, true, preview.error?.message);

  // 只给 name、不给 dir：应该按名字选中（不重名的那个），不能变成「找不到」
  const confirm = await h.call('pinkie.skills.installConfirm', {token: preview.value.token, skills: [{name: 'unique-skill'}]});
  assert.equal(confirm.ok, true, `{name} 不带 dir 应该能选中：${confirm.error?.message}`);
  assert.deepEqual(confirm.value.installed, ['unique-skill']);
});
