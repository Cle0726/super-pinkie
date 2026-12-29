// 计划 E 11-10 隔离实测（workbuddy/hy4free）：四个模式不发组件写法那一句后，项目模式画图有时改成做网页、不出 chart 代码块；
// 每轮只省 63 字，不值得冒这个险。所有会话照发完整原文，防止以后又被「去重」删掉。
import test from 'node:test';
import os from 'node:os';
import assert from 'node:assert/strict';
import {registerRichRuntime, REPLY_SHAPE, RICH_RULES} from '../services/mode-architecture/rich-runtime.mjs';

test('every session keeps the component syntax line in the rich rules', () => {
  assert.match(RICH_RULES, /按钮\/表单用 ui JSON 代码块，图表用 chart，流程用 mermaid，公式用 \$…\$，追问用 followups。/);
  for (const kept of ['plan_update', 'app 代码块', 'cron', 'pinkie-deep-research']) assert.ok(RICH_RULES.includes(kept), kept);
});

test('how to answer comes last in every chat mode, and never reaches Metre or role sessions', () => {
  const hooks = [];
  const api = new Proxy({on: (name, run) => { if (name === 'before_prompt_build') hooks.push(run); }}, {get: (target, key) => target[key] ?? (() => undefined)});
  try { registerRichRuntime(api, {store: {}, stateDir: os.tmpdir()}); } catch { /* only the prompt hook matters here */ }
  const added = (key, prompt) => hooks.map(run => run({prompt}, {sessionKey: key})?.appendSystemContext || '').join('');
  for (const mode of ['main', 'project', 'thinking', 'learning', 'unrestricted']) assert.ok(added(`agent:${mode}:x`, '帮我比较两个方案').endsWith(REPLY_SHAPE), mode);
  for (const key of ['agent:metre:x', 'agent:roles:x']) assert.ok(!added(key, '你好').includes(REPLY_SHAPE), key);
});
