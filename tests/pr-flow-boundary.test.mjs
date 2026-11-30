// L131：pr-flow.mjs 单模块边界加固与契约单测（gh 非零退出、截断 JSON、空分支名、命令超时保护）。
// 只新增独立测试文件，不改业务源码；发现真缺陷（截断 JSON 未捕获）才在 pr-flow.mjs 做最小修复。
import test from 'node:test';
import assert from 'node:assert/strict';
import {PrFlow, defaultRun} from '../services/mode-architecture/pr-flow.mjs';

const KEY = 'agent:metre:boundary';
const HEAD = 'deadbeef0000';
const PR = {number: 9, title: '边界测试', url: 'https://example.test/pr/9', state: 'OPEN', isDraft: false,
  headRefName: 'feat/边界', headRefOid: HEAD, baseRefName: 'main', mergeable: 'MERGEABLE', reviewDecision: '',
  statusCheckRollup: [{name: 'ci', conclusion: 'SUCCESS'}]};

// cannedViewStdout: 'pr view' 返回的原始 stdout；viewCode: 'pr view' 的退出码。
function harness({viewCode = 0, cannedViewStdout = JSON.stringify(PR), listCode = 0, cannedListStdout = '[]', branch = 'feat/边界'} = {}) {
  const calls = [];
  const ok = (stdout = '') => ({code: 0, stdout, stderr: ''});
  const run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    const a = args.join(' ');
    if (cmd === 'git') {
      if (a === 'rev-parse --is-inside-work-tree') return ok('true\n');
      if (a === 'rev-parse --abbrev-ref HEAD') return ok(branch + '\n');
      return ok('');
    }
    if (a === 'auth status') return ok('');
    if (a.startsWith('pr view') && !a.includes(String(PR.number))) return {code: viewCode, stdout: cannedViewStdout, stderr: viewCode === 0 ? '' : '出错了'};
    if (a.startsWith(`pr view ${PR.number}`)) return {code: viewCode, stdout: cannedViewStdout, stderr: viewCode === 0 ? '' : '出错了'};
    if (a.startsWith('pr list')) return {code: listCode, stdout: cannedListStdout, stderr: ''};
    if (a.startsWith('pr diff')) return ok('diff --git a/x.js b/x.js\n+1\n');
    if (a.startsWith('pr checks')) return ok(JSON.stringify([{name: 'ci', state: 'SUCCESS', bucket: 'pass', link: ''}]));
    return ok('');
  };
  const flow = new PrFlow({scope: () => ({root: '/repo', bound: true}), run,
    ask: async () => '[]', fix: async () => ({threadId: 't1'})});
  return {flow, calls};
}

// ---- 1. gh 非零退出：review / followUp / merge 都应该给友好 fail，不崩、不漏令牌（锁现有行为，不是缺陷）----
test('边界·gh 非零退出：pr view 失败时 review/followUp/merge 给友好一句话，不是原始异常', async () => {
  const stderrWithToken = '出错了，token ghp_abcdefghijklmnopqrstuvwxyz0123';
  const h = harness({viewCode: 1, cannedViewStdout: ''});
  // 覆盖 run 让 stderr 带令牌，验证会被抹掉
  const run2 = async (cmd, args) => {
    const a = args.join(' ');
    if (cmd === 'git') {
      if (a === 'rev-parse --is-inside-work-tree') return {code: 0, stdout: 'true\n', stderr: ''};
      return {code: 0, stdout: '', stderr: ''};
    }
    if (a === 'auth status') return {code: 0, stdout: '', stderr: ''};
    if (a.startsWith('pr view')) return {code: 1, stdout: '', stderr: stderrWithToken};
    return {code: 0, stdout: '', stderr: ''};
  };
  const flow = new PrFlow({scope: () => ({root: '/repo', bound: true}), run: run2, ask: async () => '[]', fix: async () => ({threadId: 't1'})});
  await assert.rejects(flow.review({sessionKey: KEY, number: 9}), (e) => e instanceof Error && !/ghp_/.test(e.message) && e.code === 'INVALID_REQUEST');
  await assert.rejects(flow.followUp({sessionKey: KEY, number: 9, steps: []}), (e) => !/ghp_/.test(e.message));
  await assert.rejects(flow.merge({sessionKey: KEY, number: 9, confirm: `9@${HEAD}`}), (e) => !/ghp_/.test(e.message));
});

// ---- 2. 截断 / 损坏 JSON：这是真缺陷。gh 退出码 0，但输出不是合法 JSON ----
test('边界·截断 JSON：pr view 退出码 0 但输出是半截 JSON 时，status/review/followUp/merge 都给友好一句话，不抛原始 SyntaxError', async () => {
  const broken = '{"number":9,"title":"边界测试","headRefName":"feat/边';  // 故意截断
  const h1 = harness({cannedViewStdout: broken});
  const st = await h1.flow.status({sessionKey: KEY});
  // status() 设计上不抛错：读不懂就当没有当前 PR，而不是崩
  assert.equal(st.ready, true);
  assert.equal(st.current, null);

  const h2 = harness({cannedViewStdout: broken});
  await assert.rejects(h2.flow.review({sessionKey: KEY, number: 9}), (e) => {
    assert.ok(e instanceof Error, '应该是 Error 实例');
    assert.doesNotMatch(e.message, /Unexpected (token|end of JSON input)/, '不能把原始 JSON 解析异常甩给用户');
    assert.equal(e.code, 'INVALID_REQUEST');
    return true;
  });

  const h3 = harness({cannedViewStdout: broken});
  await assert.rejects(h3.flow.followUp({sessionKey: KEY, number: 9, steps: []}), (e) => {
    assert.doesNotMatch(e.message, /Unexpected (token|end of JSON input)/);
    return true;
  });

  const h4 = harness({cannedViewStdout: broken});
  await assert.rejects(h4.flow.merge({sessionKey: KEY, number: 9, confirm: `9@${HEAD}`}), (e) => {
    assert.doesNotMatch(e.message, /Unexpected (token|end of JSON input)/);
    return true;
  });

  // pr list 坏了也不该让 status() 崩，应退化成空列表
  const h5 = harness({cannedListStdout: 'not json at all'});
  const st2 = await h5.flow.status({sessionKey: KEY});
  assert.equal(st2.ready, true);
  assert.deepEqual(st2.recent, []);
});

// ---- 3. 空分支名：gh 给的 headRefName 是空字符串时，跟 main / 推送步骤安全拒绝，不崩 ----
test('边界·空分支名：PR 的 headRefName 是空字符串时，followUp 的 main/push 步骤安全拒绝（不崩、不误操作）', async () => {
  const prEmptyBranch = {...PR, headRefName: ''};
  const h = harness({cannedViewStdout: JSON.stringify(prEmptyBranch), branch: 'feat/边界'});
  await assert.rejects(h.flow.followUp({sessionKey: KEY, number: 9, steps: ['main']}), /先切过去/);
  await assert.rejects(h.flow.followUp({sessionKey: KEY, number: 9, steps: ['push']}), /先切过去/);
  // merge() 不依赖分支名，只靠 confirm 的头一致性，空分支名不影响合并校验本身
  const h2 = harness({cannedViewStdout: JSON.stringify(prEmptyBranch)});
  const m = await h2.flow.merge({sessionKey: KEY, number: 9, confirm: `9@${HEAD}`});
  assert.deepEqual(m, {number: 9, merged: true, head: HEAD});
});

// ---- 4. 命令超时保护：真的 defaultRun() 对挂起的子进程会按超时杀掉，不会测试/进程永远卡住 ----
test('边界·命令超时保护：defaultRun 对挂住的子进程按超时杀掉，返回非零 code 而不是挂起', async () => {
  const run = defaultRun();
  const start = Date.now();
  const hungScript = 'setInterval(() => {}, 1000);'; // 让子进程事件循环一直转，不主动退出
  const r = await run(process.execPath, ['-e', hungScript], {timeout: 300});
  const elapsed = Date.now() - start;
  assert.notEqual(r.code, 0, 'timeout 杀掉的进程不该是 code 0');
  assert.ok(elapsed < 5000, `应该在超时附近就返回，不该挂很久（实际 ${elapsed}ms）`);
});
