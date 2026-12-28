// 并行子任务各用一份项目副本（git worktree），做完自动合回项目。
// 只在已有另一个子任务时开副本。非 Git 项目仍共用，Git 项目建副本失败则停下。
// 副本由内核的 worktrees.create 建（「工作树」页里看得到、删得掉）；这里只管带上没提交的改动和合回去。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';

const MAX_UNTRACKED_FILES = 2000;
const MAX_UNTRACKED_BYTES = 200 * 1024 * 1024;
const KEEP_MERGED_MS = 7 * 24 * 60 * 60 * 1000;
const CLAIM_MS = 60_000;
const GIT_TIMEOUT = 60_000;

export function runGit(cwd, args, {ok = [0], index} = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'core.quotepath=off', ...args], {cwd, encoding: 'buffer', windowsHide: true, env: index ? {...process.env, GIT_INDEX_FILE:index} : process.env,
      timeout: GIT_TIMEOUT, maxBuffer: 256 * 1024 * 1024}, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0;
      if (!ok.includes(code)) reject(new Error(`git ${args[0]} 失败：${String(stderr || error?.message || '').trim().slice(0, 300)}`));
      else resolve({code, stdout});
    });
  });
}

const text = async (cwd, args) => (await runGit(cwd, args)).stdout.toString('utf8').trim();
const names = buffer => buffer.toString('utf8').split('\0').filter(Boolean);
const same = (a, b) => a === null || b === null ? a === b : a.equals(b);
const isText = buffer => !buffer.subarray(0, 8000).includes(0);

// 不存在是 null；链接、文件夹之类的不当普通文件读，交给调用方算冲突。
function readFileOrNull(file) {
  const stat = fs.lstatSync(file, {throwIfNoEntry: false});
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('不是普通文件');
  return fs.readFileSync(file);
}

// Windows 上同一个文件夹有长、短两种写法（RUNNER~1）；native 版统一成长的。
const realPath = file => fs.realpathSync.native(file);

function insideRoot(root, relative) {
  const target = path.resolve(root, relative);
  if (!target.startsWith(root + path.sep)) throw new Error('路径越出项目');
  let parent = path.dirname(target);
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  const real = realPath(parent);
  if (real !== parent) throw new Error('不能通过链接写入项目');
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error('路径越出项目');
  return target;
}

// 三方合并一个文本文件；有冲突返回 null。
async function mergeText(ours, base, theirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-merge-'));
  try {
    const files = [ours, base, theirs].map((content, index) => {
      const file = path.join(dir, String(index));
      fs.writeFileSync(file, content);
      return file;
    });
    const result = await runGit(dir, ['merge-file', '-p', ...files], {ok: Array.from({length: 128}, (_, i) => i)});
    return result.code === 0 ? result.stdout : null;
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

// 副本里自 base 以来的改动合回原项目。有一个文件合不上就一个都不写。
// Never stage or reset the user's copy. A separate index represents only this snapshot.
async function snapshot(copy, base) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-copy-index-'));
  const index = path.join(dir, 'index');
  try {
    await runGit(copy, ['read-tree', base], {index});
    await runGit(copy, ['add', '-A'], {index});
    return (await runGit(copy, ['write-tree'], {index})).stdout.toString().trim();
  } finally { fs.rmSync(dir, {recursive:true, force:true}); }
}

async function checkOrigin(top, head, branch) {
  if (head && await text(top, ['rev-parse','HEAD']) !== head) throw new Error('项目提交已改变');
  if (branch !== undefined && await text(top, ['rev-parse','--abbrev-ref','HEAD']) !== branch)
    throw new Error('项目分支已改变');
}

export async function mergeCopy({top, copy, base, head, branch, protectedPaths = [], inner = ''}) {
  await checkOrigin(top, head, branch);
  const next = await snapshot(copy, base);
  const changed = names((await runGit(copy, ['diff', '--name-status', '--no-renames', '-z', base, next])).stdout);
  const protectedSet = new Set([...protectedPaths, ...names((await runGit(top, ['diff','--cached','--name-only','--no-renames','-z'])).stdout)]);
  const plan = [], conflicts = [];
  for (let i = 0; i + 1 < changed.length; i += 2) {
    const status = changed[i], file = changed[i + 1];
    try {
      if (protectedSet.has(file) || (inner && !file.startsWith(inner + '/'))) throw new Error('原来有未提交改动或超出项目');
      const target = insideRoot(top, file);
      // --filters：按工作区的换行和过滤规则取旧内容，Windows 上不会因为 CRLF 全算冲突。
      const before = status === 'A' ? null : (await runGit(copy, ['cat-file', '--filters', `${base}:${file}`])).stdout;
      const theirs = status === 'D' ? null : readFileOrNull(insideRoot(copy, file));
      const ours = readFileOrNull(target);
      if (same(ours, theirs)) continue;
      const mode = theirs === null ? 0 : fs.statSync(path.join(copy, file)).mode;
      if (same(ours, before)) plan.push({file, target, ours, data: theirs, mode});
      else if (before && ours && theirs && [before, ours, theirs].every(isText)) {
        const merged = await mergeText(ours, before, theirs);
        if (merged === null) conflicts.push(file);
        else plan.push({file, target, ours, data: merged, mode});
      } else conflicts.push(file);
    } catch {
      conflicts.push(file);
    }
  }
  if (conflicts.length) return {merged: false, conflicts, files: 0, base};
  // 列出改动和三方合并可能耗时，此间即使切到了同一提交上的另一分支也不能写入。
  await checkOrigin(top, head, branch);
  const staged = new Set(names((await runGit(top, ['diff','--cached','--name-only','--no-renames','-z'])).stdout));
  if (plan.some(step => staged.has(step.file))) throw new Error('合回期间原件已暂存');
  // Recheck every input after all asynchronous merges, then publish with exclusive links.
  // Keep the old file until the whole batch succeeds. Never truncate an existing inode.
  const applied = [];
  try {
    for (const step of plan) {
      const {file, target, ours} = step;
      if (!same(readFileOrNull(insideRoot(top, file)), ours)) throw new Error('合回期间原件已改变');
      fs.mkdirSync(path.dirname(target), {recursive:true});
      step.temp = target + '.pinkie-' + crypto.randomUUID();
      if (step.data !== null) fs.writeFileSync(step.temp, step.data, {flag:'wx', mode:step.mode & 0o777});
    }
    for (const step of plan) {
      const {file, target, ours, data, temp} = step;
      insideRoot(top, file);
      applied.push(step);
      if (ours !== null) {
        fs.renameSync(target, temp + '.old');
        step.backup = temp + '.old';
        if (!same(readFileOrNull(step.backup), ours)) throw new Error('合回期间原件已改变');
      }
      if (data !== null) { fs.linkSync(temp, target); step.published = true; }
    }
  } catch (error) {
    for (const step of applied.reverse()) {
      try {
        if (step.published && same(readFileOrNull(step.target), step.data)) fs.unlinkSync(step.target);
        if (step.backup) {
          fs.linkSync(step.backup, step.target);
          fs.unlinkSync(step.backup);
        }
      } catch { /* An intervening edit wins. Keep the .old file for recovery. */ }
    }
    throw error;
  } finally {
    for (const step of plan) if (step.temp) fs.rmSync(step.temp, {force:true});
  }
  for (const {backup} of plan) if (backup) fs.rmSync(backup, {force:true});
  return {merged: true, conflicts: [], files: plan.length, base: next};
}

export class TaskCopies {
  constructor({file, rpc, now = Date.now, log = () => {}}) {
    Object.assign(this, {file, rpc, now, log});
    this.claims = new Map();
    this.merging = new Map();
    this.queue = Promise.resolve();
    this.mergeQueue = Promise.resolve();
  }

  load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch { return {}; }
  }

  save(key, record) {
    const data = this.load();
    if (record) data[key] = record; else delete data[key];
    fs.mkdirSync(path.dirname(this.file), {recursive: true, mode: 0o700});
    const temp = `${this.file}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(data, null, 2), {mode: 0o600});
    fs.renameSync(temp, this.file);
  }

  record(key) { return this.load()[key] || null; }

  // 子任务该绑哪个文件夹。串行执行：同一轮里连着派两个时，第二个要看得见第一个。
  folderFor(lineage, parentKey, key, binding) {
    const run = this.queue.then(() => this.choose(lineage, parentKey, key, binding));
    this.queue = run.catch(() => {});
    return run;
  }

  async choose(lineage, parentKey, key, binding) {
    const shared = {path: binding.root, name: binding.name};
    const existing = this.record(key);
    if (existing) {
      if (existing.origin !== binding.root || !fs.existsSync(existing.path)) throw new Error('项目绑定已改变或副本已移除');
      return {path: existing.path, name: binding.name};
    }
    try {
      const parallel = await this.someoneElseWorking(lineage, parentKey, key, binding.root);
      this.claims.set(key, {parentKey, root: binding.root, at: this.now()});
      if (!parallel) return shared;
      await this.prune(lineage);
      const made = await this.create(binding.root);
      this.save(key, {...made, parentKey, createdAt: this.now()});
      return {path: made.path, name: binding.name};
    } catch (error) {
      this.claims.delete(key);
      for (let dir = path.resolve(binding.root); ; dir = path.dirname(dir)) {
        if (fs.existsSync(path.join(dir, '.git'))) throw error;
        if (path.dirname(dir) === dir) break;
      }
      this.log('非 Git 项目沿用共享文件夹');
      return shared;
    }
  }

  async someoneElseWorking(lineage, parentKey, key, root) {
    for (const [other, claim] of this.claims) {
      if (other !== key && claim.parentKey === parentKey && claim.root === root && this.now() - claim.at < CLAIM_MS) return true;
    }
    const rows = await lineage.familyRows(parentKey);
    for (const [other, entry] of Object.entries(lineage.lineage())) {
      if (other === key || entry.parentKey !== parentKey || !lineage.busy(other, rows.get(other))) continue;
      const origin = this.record(other)?.origin || (await this.rpc('pinkie.project.bind', {key: other}))?.binding?.root;
      if (origin === root) return true;
    }
    return false;
  }

  async create(origin) {
    const top = realPath(await text(origin, ['rev-parse', '--show-toplevel']));
    // 项目文件夹在仓库里的位置问 git 要；两个绝对路径相减，写法不一样时会算错。
    const inner = (await text(origin, ['rev-parse', '--show-prefix'])).replace(/\/$/, '');
    const head = await text(top, ['rev-parse', '--verify', 'HEAD']);
    const branch = await text(top, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const dirty = names((await runGit(top, ['diff','--name-only','--no-renames','-z','HEAD'])).stdout);
    // Older gateways run repository-provided setup for worktrees.create. Never opt into that implicitly.
    if (fs.existsSync(path.join(top, '.openclaw', 'worktree-setup.sh')) || fs.existsSync(path.join(top, '.worktreeinclude')))
      throw new Error('项目有工作树初始化脚本或私有文件清单，不自动创建副本');
    const untracked = names((await runGit(top, ['ls-files', '--others', '--exclude-standard', '-z'])).stdout)
      .filter(file => !file.endsWith('/') && fs.lstatSync(path.join(top, file), {throwIfNoEntry: false})?.isFile());
    const bytes = untracked.reduce((sum, file) => sum + fs.statSync(path.join(top, file)).size, 0);
    if (untracked.length > MAX_UNTRACKED_FILES || bytes > MAX_UNTRACKED_BYTES) throw new Error('没进 git 的文件太多，不复制');
    const name = `pinkie-${crypto.randomBytes(4).toString('hex')}`;
    // 内核从主工作树执行 git worktree add。绑定的是另一棵工作树时，两边的 HEAD 可以不同。
    const worktree = await this.rpc('worktrees.create', {repoRoot: top, name, baseRef: head});
    try {
      const copy = realPath(worktree.path);
      if (copy === top || await text(copy, ['rev-parse','HEAD']) !== head) throw new Error('副本起点与原项目不一致');
      await checkOrigin(top, head, branch);
      // stash create 要有作者名；这个提交只是搬改动用的，不进任何分支。
      const stash = await text(top, ['-c', 'user.name=pinkie', '-c', 'user.email=pinkie@localhost', 'stash', 'create']);
      if (stash) await runGit(copy, ['stash', 'apply', stash]);
      for (const file of untracked) {
        const target = insideRoot(copy, file);
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.copyFileSync(insideRoot(top, file), target, fs.constants.COPYFILE_EXCL);
      }
      const base = await snapshot(copy, head);
      const carried = names((await runGit(copy, ['diff','--name-only','--no-renames','-z',head,base])).stdout);
      const protectedPaths = [...new Set([...dirty,...untracked,...carried])];
      // 记一个引用，git 清理时不会把开工时的快照回收掉。
      await runGit(copy, ['update-ref', `refs/pinkie/copies/${name}`, base]);
      fs.mkdirSync(path.join(copy, inner), {recursive: true});
      return {id: worktree.id, name, origin, top, copy, inner, head, branch, protectedPaths, path: path.join(copy, inner), base};
    } catch (error) {
      await this.rpc('worktrees.remove', {id: worktree.id, force: true}).catch(() => {});
      throw error;
    }
  }

  // 合完超过七天、也不在跑的副本收掉（内核删之前会留快照）。没合进去的一律不动。
  async prune(lineage) {
    for (const [key, record] of Object.entries(this.load())) {
      if (!record.mergedAt || record.pending || this.now() - record.mergedAt < KEEP_MERGED_MS || lineage.busy(key)) continue;
      try {
        if (!record.head || await text(record.copy, ['rev-parse', 'HEAD']) !== record.head) continue;
        if (await text(record.copy, ['status', '--porcelain', '--ignored', '--untracked-files=all'])) continue;
        await this.rpc('worktrees.remove', {id: record.id});
        this.save(key, null);
        await runGit(record.top, ['update-ref', '-d', `refs/pinkie/copies/${record.name}`, record.base]);
      }
      catch (error) { this.log(`旧副本没删掉：${String(error?.message || error).slice(0, 200)}`); }
    }
  }

  // 子任务一轮结束：成功就合回项目，结果留给父会话下一轮看。
  finish(key, success) {
    this.claims.delete(key);
    if (!this.record(key)) return undefined;
    // 合并一个一个来：两个副本同时改同一个文件时，后合的要看得见先合的。
    const run = this.mergeQueue.then(async () => {
      const record = this.record(key);
      if (!record) return;
      if (!success) { this.save(key, {...record, pending: {failed: true}}); return; }
      let result;
      try { result = await mergeCopy(record); }
      catch (error) { result = {merged: false, conflicts: [], files: 0, error: String(error?.message || error).slice(0, 200)}; }
      if (result.merged) {
        await runGit(record.copy, ['update-ref', `refs/pinkie/copies/${record.name}`, result.base]).catch(() => {});
        this.save(key, {...record, base: result.base, mergedAt: this.now(),
          pending: result.files ? {merged: true, files: result.files} : null});
      } else this.save(key, {...record, mergedAt: 0, pending: {conflicts: result.conflicts.slice(0, 20), error: result.error}});
    }).catch(error => this.log(`合回项目出错：${String(error?.message || error).slice(0, 200)}`));
    this.mergeQueue = run;
    this.merging.set(key, run);
    return run;
  }

  // 父会话这一轮要知道的合并结果；说过一次就不再重复。
  async parentNote(parentKey, titleOf) {
    const mine = () => Object.entries(this.load()).filter(([, record]) => record.parentKey === parentKey);
    await Promise.all(mine().map(([key]) => this.merging.get(key)));
    const lines = [];
    for (const [key, record] of mine()) {
      const news = record.pending;
      if (!news) continue;
      const title = JSON.stringify(titleOf(key) || '子任务');
      if (news.merged) lines.push(`${title}在项目副本里做的改动已经合回项目（${news.files} 个文件）。`);
      else if (news.failed) lines.push(`${title}没做完，它的改动还在副本 ${JSON.stringify(record.copy)}，没有进项目。`);
      else {
        lines.push(`${title}的改动没能合回项目，请核对项目和副本。` +
          (news.conflicts?.length ? `对不上的文件：${news.conflicts.map(file => JSON.stringify(file)).join('、')}。` : `原因：${news.error}。`) +
          `副本在 ${JSON.stringify(record.copy)}：对照两边内容手工合并，并如实告诉用户。`);
      }
      this.save(key, {...record, pending: null});
    }
    return lines.length ? `\n【子任务的项目副本】\n${lines.join('\n')}` : '';
  }

  childNote(key) {
    const record = this.record(key);
    if (!record) return '';
    return `\n【项目副本】同一个项目里还有别的任务在改文件，你在单独的副本里做：${JSON.stringify(record.path)}。`
      + `只改副本里的文件，不要直接改原项目 ${JSON.stringify(record.origin)}；做完会自动合回项目。`
      + 'node_modules、虚拟环境、.env 这类不进 git 的东西副本里没有，需要时在副本里装。';
  }
}

export function registerTaskCopies(api, {lineage, file}) {
  // worktrees.* 要管理员权限；大仓库检出可能要一阵子。
  const rpc = (method, params) => lineage.access.rpc(method, params, {admin: method.startsWith('worktrees.'), timeout: '120000'});
  const copies = new TaskCopies({file, rpc,
    log: message => api.logger?.warn?.(`task-copies: ${message}`)});
  lineage.childFolder = (parentKey, key, binding) => copies.folderFor(lineage, parentKey, key, binding);
  api.on?.('agent_end', (event, ctx) => { copies.finish(String(ctx?.sessionKey || ''), event?.success === true && !event?.aborted && !event?.error); });
  api.on?.('before_prompt_build', async (event, ctx) => {
    const key = String(ctx?.sessionKey || '');
    const added = copies.childNote(key) + await copies.parentNote(key, child => lineage.lineage()[child]?.title);
    return added ? {appendSystemContext: added} : undefined;
  }, {priority: -10001});
  return copies;
}
