// 计划 E 11-10 隔离实测（workbuddy/hy4free）：四个模式不发组件写法那一句后，项目模式画图有时改成做网页、不出 chart 代码块；
// 每轮只省 63 字，不值得冒这个险。所有会话照发完整原文，防止以后又被「去重」删掉。
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {PLAN_CONTROL_MARK, PLAN_RULES, PLAN_TOOL_DESCRIPTION, REPLY_SHAPE, RICH_RULES, RichStore, planNextHint, planPendingNote, planRulesFor, registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';

test('every session keeps the component syntax line in the rich rules', () => {
  assert.match(RICH_RULES, /按钮\/表单用 ui JSON 代码块，图表用 chart，流程用 mermaid，公式用 \$…\$，追问用 followups。/);
  for (const kept of ['plan_update', 'app 代码块', 'cron', 'pinkie-deep-research']) assert.ok(RICH_RULES.includes(kept), kept);
});

// 打计划时有时无（12-28）：清单规矩单独成段，碧琪的四个对话模式都带；Metre、角色和无限制模式不加。
test('the plan-list rule reaches the four conversation modes only', () => {
  for (const mode of ['main', 'thinking', 'project', 'learning']) assert.equal(planRulesFor(`agent:${mode}:main`), `${PLAN_RULES}\n`, mode);
  for (const key of ['agent:metre:main', 'agent:roles:x', 'agent:unrestricted:main', '']) assert.equal(planRulesFor(key), '', key);
  assert.match(PLAN_RULES, /两步以上.*plan_update/);
  assert.match(PLAN_TOOL_DESCRIPTION, /什么时候用.*不用.*怎么写.*怎么维护/);
});

test('every plan_update result says what to tick next', () => {
  const items = [{text: '找到按钮', status: 'completed'}, {text: '改颜色', status: 'in_progress'}, {text: '跑测试', status: 'pending'}];
  assert.match(planNextHint({items}), /还有 2 项.*「改颜色」/);
  assert.match(planNextHint({items: items.map(item => ({...item, status: 'completed'}))}), /都完成了/);
});

// 追加一句话后清单停在旧的几步（2027-01-01）：没做完的清单摆到这一轮眼前。
test('an unfinished list is put in front of the next turn', () => {
  const plan = {updatedAt: 1_000_000, items: [{id: '1', text: '改登录页', status: 'completed'}, {id: '2', text: '改注册页', status: 'in_progress'}]};
  assert.match(planPendingNote(plan, '顺便把找回密码也改了', 1_000_500), /\[已完成\] 改登录页[\s\S]*\[进行中\] 改注册页[\s\S]*追加[\s\S]*plan_update/);
  assert.equal(planPendingNote(plan, `${PLAN_CONTROL_MARK} 续跑`, 1_000_500), '');
  assert.equal(planPendingNote(plan, '', 1_000_000 + 25 * 3_600_000), '');
  assert.equal(planPendingNote({...plan, items: [plan.items[0]]}, '', 1_000_500), '');
  assert.equal(planPendingNote(null), '');

  const hooks = [];
  const api = new Proxy({on: (name, run) => { if (name === 'before_prompt_build') hooks.push(run); }}, {get: (target, key) => target[key] ?? (() => undefined)});
  const store = {plan: () => ({...plan, updatedAt: Date.now()})};
  try { registerRichRuntime(api, {store, stateDir: os.tmpdir()}); } catch {}
  const added = key => hooks.map(run => run({prompt: '继续'}, {sessionKey: key})?.appendContext || '').join('');
  for (const mode of ['main', 'project', 'thinking', 'learning', 'metre']) assert.match(added(`agent:${mode}:x`), /上一份清单还没做完/, mode);
  for (const key of ['agent:roles:x', 'agent:unrestricted:x', 'agent:project:x:pinkie-child:y', 'agent:project:subagent:y']) assert.equal(added(key), '', key);
});

// 插一步时只给一部分编号、忘了收掉上一项：不打回去，卡片才跟得上。
test('inserting a step or leaving two in progress still updates the list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-plan-insert-'));
  try {
    const plan = new RichStore(dir).updatePlan('agent:main:main', {items: [
      {id: '1', text: '读代码', status: 'completed'},
      {text: '插进来的新步骤', status: 'in_progress'},
      {id: '2', text: '改页面', status: 'in_progress'},
    ]});
    assert.deepEqual(plan.items.map(item => item.status), ['completed', 'in_progress', 'pending']);
    assert.equal(new Set(plan.items.map(item => item.id)).size, 3);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('how to answer comes last in every chat mode, and never reaches Metre or role sessions', () => {
  const hooks = [];
  const api = new Proxy({on: (name, run) => { if (name === 'before_prompt_build') hooks.push(run); }}, {get: (target, key) => target[key] ?? (() => undefined)});
  try { registerRichRuntime(api, {store: {}, stateDir: os.tmpdir()}); } catch { /* only the prompt hook matters here */ }
  const added = (key, prompt) => hooks.map(run => run({prompt}, {sessionKey: key})?.appendSystemContext || '').join('');
  for (const mode of ['main', 'project', 'thinking', 'learning', 'unrestricted']) assert.ok(added(`agent:${mode}:x`, '帮我比较两个方案').endsWith(REPLY_SHAPE), mode);
  for (const key of ['agent:metre:x', 'agent:roles:x']) assert.ok(!added(key, '你好').includes(REPLY_SHAPE), key);
});

test('RichStore canonicalizes bare main to agent:main:main so pinkie.plan.get finds plans from default chat UI', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-plan-main-'));
  try {
    const store = new RichStore(dir);
    store.updatePlan('agent:main:main', {title: '核对清单', items: [{text: '第一步', status: 'in_progress'}]}, {runId: 'r1', toolCallId: 'c1'});
    const got = store.plan('main');
    assert.equal(got?.title, '核对清单');
    assert.equal(got?.sessionKey, 'agent:main:main');
    assert.equal(got?.toolCallId, 'c1');
    assert.throws(() => store.plan('not-a-session'), /没有找到当前聊天/);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
