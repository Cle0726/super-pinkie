import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {TaskCopies} from '../services/mode-architecture/task-copies.mjs';

const PARENT = 'agent:project:dashboard:parent';
const FIRST = 'agent:project:pinkie-child:first';
const SECOND = 'agent:project:pinkie-child:second';

const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding: 'utf8'});
const write = (root, file, content) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
  fs.writeFileSync(path.join(root, file), content);
};
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');
const lines = (...list) => list.join('\n') + '\n';

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'task-copies-')));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const project = path.join(dir, 'project');
  fs.mkdirSync(project);
  git(project, 'init', '-q');
  git(project, 'config', 'user.email', 'test@example.invalid');
  git(project, 'config', 'user.name', 'test');
  git(project, 'config', 'core.autocrlf', 'false');
  write(project, 'a.txt', lines('1', '2', '3', '4', '5', '6', '7', '8', '9'));
  write(project, 'gone.txt', 'bye\n');
  write(project, '.gitignore', 'node_modules/\n');
  git(project, 'add', '-A');
  git(project, 'commit', '-qm', 'start');
  const calls = [];
  const rpc = async (method, params) => {
    calls.push(method);
    if (method === 'worktrees.create') {
      const target = path.join(dir, 'worktrees', params.name);
      git(params.repoRoot, 'worktree', 'add', '-q', '-b', `openclaw/${params.name}`, target, params.baseRef);
      return {id: params.name, path: target};
    }
    if (method === 'worktrees.remove') return {removed: true};
    if (method === 'pinkie.project.bind') return {binding: {root: project, name: 'project'}};
    throw new Error(method);
  };
  const running = new Set();
  const lineage = {
    entries: {},
    lineage() { return this.entries; },
    async familyRows() { return new Map(); },
    busy: key => running.has(key),
  };
  const copies = new TaskCopies({file: path.join(dir, 'state', 'task-copies.json'), rpc});
  const binding = {root: project, name: 'project'};
  const start = async key => {
    const chosen = await copies.folderFor(lineage, PARENT, key, binding);
    lineage.entries[key] = {parentKey: PARENT};
    running.add(key);
    return chosen;
  };
  return {dir, project, copies, lineage, running, calls, start, binding};
}

test('only a task that runs beside another one gets its own copy, with uncommitted work carried over', async t => {
  const {project, copies, start, calls} = setup(t);
  write(project, 'a.txt', lines('1', '2', '3', '4', '5', '6', '7', '8', 'nine, not committed'));
  write(project, 'new.txt', 'untracked\n');
  write(project, 'node_modules/x/index.js', 'ignored\n');

  const first = await start(FIRST);
  assert.equal(first.path, project);
  const second = await start(SECOND);
  assert.notEqual(second.path, project);
  assert.equal(read(second.path, 'a.txt'), read(project, 'a.txt'));
  assert.equal(read(second.path, 'new.txt'), 'untracked\n');
  assert.equal(fs.existsSync(path.join(second.path, 'node_modules')), false);
  assert.deepEqual(calls.filter(name => name.startsWith('worktrees.')), ['worktrees.create']);
  // 同一个子任务重试时用回同一个副本。
  assert.equal((await copies.folderFor({}, PARENT, SECOND, {root: project, name: 'project'})).path, second.path);
  assert.match(copies.childNote(SECOND), /项目副本/);
  assert.equal(copies.childNote(FIRST), '');
});

test('a finished copy is merged into the project beside changes made there meanwhile', async t => {
  const {project, copies, start} = setup(t);
  await start(FIRST);
  const {path: copy} = await start(SECOND);
  write(copy, 'a.txt', lines('1', 'two from the copy', '3', '4', '5', '6', '7', '8', '9'));
  write(copy, 'added/b.txt', 'made in the copy\n');
  fs.rmSync(path.join(copy, 'gone.txt'));
  write(project, 'a.txt', lines('1', '2', '3', '4', '5', '6', '7', 'eight from the first task', '9'));

  await copies.finish(SECOND, true);

  assert.equal(read(project, 'a.txt'), lines('1', 'two from the copy', '3', '4', '5', '6', '7', 'eight from the first task', '9'));
  assert.equal(read(project, 'added/b.txt'), 'made in the copy\n');
  assert.equal(fs.existsSync(path.join(project, 'gone.txt')), false);
  assert.match(await copies.parentNote(PARENT, () => '改第二行'), /"改第二行"在项目副本里做的改动已经合回项目（3 个文件）/);
  assert.equal(await copies.parentNote(PARENT, () => ''), '');

  // 同一个子任务接着改，只合新的那部分。
  write(copy, 'added/b.txt', 'second round\n');
  await copies.finish(SECOND, true);
  assert.equal(read(project, 'added/b.txt'), 'second round\n');
  assert.match(await copies.parentNote(PARENT, () => ''), /（1 个文件）/);
});

test('a clash leaves every project file untouched and says where the copy is', async t => {
  const {project, copies, start} = setup(t);
  await start(FIRST);
  const {path: copy} = await start(SECOND);
  write(copy, 'a.txt', lines('copy', '2', '3', '4', '5', '6', '7', '8', '9'));
  write(copy, 'clean.txt', 'would merge\n');
  const mine = lines('project', '2', '3', '4', '5', '6', '7', '8', '9');
  write(project, 'a.txt', mine);

  await copies.finish(SECOND, true);

  assert.equal(read(project, 'a.txt'), mine);
  assert.equal(fs.existsSync(path.join(project, 'clean.txt')), false);
  const note = await copies.parentNote(PARENT, () => '第二个');
  assert.match(note, /没能合回项目/);
  assert.match(note, /"a\.txt"/);
  assert.ok(note.includes(JSON.stringify(copies.record(SECOND).copy)));
});

test('copies finishing together are merged one after another, without a git identity', async t => {
  const {project, copies, start} = setup(t);
  git(project, 'config', '--unset', 'user.name');
  git(project, 'config', '--unset', 'user.email');
  write(project, 'gone.txt', 'edited, not committed\n');
  const third = 'agent:project:pinkie-child:third';
  await start(FIRST);
  const one = await start(SECOND), two = await start(third);
  assert.equal(read(one.path, 'gone.txt'), 'edited, not committed\n');
  write(one.path, 'a.txt', lines('one', '2', '3', '4', '5', '6', '7', '8', '9'));
  write(two.path, 'a.txt', lines('1', '2', '3', '4', '5', '6', '7', '8', 'two'));
  await Promise.all([copies.finish(SECOND, true), copies.finish(third, true)]);
  assert.equal(read(project, 'a.txt'), lines('one', '2', '3', '4', '5', '6', '7', '8', 'two'));
});

test('a task that did not finish is not merged', async t => {
  const {project, copies, start} = setup(t);
  await start(FIRST);
  const {path: copy} = await start(SECOND);
  write(copy, 'half.txt', 'half done\n');
  await copies.finish(SECOND, false);
  assert.equal(fs.existsSync(path.join(project, 'half.txt')), false);
  assert.match(await copies.parentNote(PARENT, () => ''), /没做完/);
});

test('a project folder inside a repository gets the same folder inside the copy', async t => {
  const {project, copies, lineage, running} = setup(t);
  write(project, 'web/index.html', 'before\n');
  git(project, 'add', '-A');
  git(project, 'commit', '-qm', 'web');
  const root = path.join(project, 'web');
  const binding = {root, name: 'web'};
  lineage.entries[FIRST] = {parentKey: PARENT};
  running.add(FIRST);
  copies.claims.set(FIRST, {parentKey: PARENT, root, at: Date.now()});
  const chosen = await copies.folderFor(lineage, PARENT, SECOND, binding);
  assert.notEqual(chosen.path, root);
  assert.equal(path.basename(chosen.path), 'web');
  write(chosen.path, 'index.html', 'after\n');
  await copies.finish(SECOND, true);
  assert.equal(read(root, 'index.html'), 'after\n');
});

test('a folder that is not a git repository is shared as before', async t => {
  const {dir, copies, lineage, running, calls} = setup(t);
  const plain = path.join(dir, 'plain');
  fs.mkdirSync(plain);
  lineage.entries[FIRST] = {parentKey: PARENT};
  running.add(FIRST);
  const chosen = await copies.folderFor({...lineage, familyRows: async () => new Map()}, PARENT, SECOND, {root: plain, name: 'plain'});
  assert.equal(chosen.path, plain);
  assert.equal(calls.includes('worktrees.create'), false);
});
