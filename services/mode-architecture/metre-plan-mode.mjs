// Metre「先出方案」（第五批 I4，对比-主流-Metre-1124.md 第 98 行）。
// 原生 OpenClaw 没有计划模式开关，这里只用碧琪插件层已有的钩子做，不动内核：
//   - pinkie.metre.planMode.get / set：按会话记开关（默认关，存在 <root>/plan-mode.json）；
//   - 开着时 before_prompt_build 加一段约束：先用 plan_update 写方案、停下等用户批，不动手；
//   - 开着时 before_tool_call 拦下改文件、跑命令、派活这几类工具，并说明为什么；读文件、写计划、问用户照常。
// 用户点「照这个方案做」= 界面先 set {on:false} 再发一句「照这个方案做。」（laolao-metre-perm.js）。
// 只管 Metre 会话（agent:metre:…），其他五个模式不受影响。
// 项目和无限制模式另有「权限档位」（自动 / 改前问 / 先出方案），在本文件后半段。
import fs from 'node:fs';
import path from 'node:path';

export const isMetreKey = (key) => /^agent:metre:/.test(String(key || ''));

// 先出方案时不让做的：改文件（和 artifacts.mjs 的 WRITE_TOOLS 同一组）、跑命令、派给外部引擎。
export const PLAN_BLOCKED_TOOLS = new Set(['write', 'edit', 'apply_patch', 'multi_edit', 'create', 'update', 'code_edit',
  'exec', 'bash', 'process', 'run_tests', 'pinkie_engine_task']);

export const PLAN_MODE_CONTEXT = '【先出方案】用户打开了「先出方案」：这一轮先不要动手。'
  + '先把要做的事看清楚（可以读文件、搜索），然后用 plan_update 写出方案（每一步一句话），'
  + '再用一两句话告诉用户方案要点，停下来等用户点「照这个方案做」。'
  + '在用户批准之前，不要改文件、不要跑命令、不要派活给别的引擎。';

export const PLAN_BLOCK_REASON = '现在是「先出方案」：用户批准方案之前不改文件、不跑命令、不派活。'
  + '请先用 plan_update 写出方案，告诉用户要点，等用户点「照这个方案做」。';

export function createPlanModeStore(root) {
  const file = root ? path.join(root, 'plan-mode.json') : '';
  let on = new Set();
  try { if (file) on = new Set(JSON.parse(fs.readFileSync(file, 'utf8')).on || []); } catch {}
  const save = () => {
    if (!file) return;
    fs.mkdirSync(root, {recursive: true});
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({on: [...on]}));
    fs.renameSync(tmp, file);
  };
  return {
    get: (key) => on.has(String(key || '')),
    set(key, value) {
      key = String(key || '');
      if (!isMetreKey(key)) throw new Error('只有 Metre 会话能开「先出方案」');
      const before = on.has(key);
      if (value) on.add(key); else on.delete(key);
      if (before !== Boolean(value)) save();
      return on.has(key);
    },
  };
}

export function registerMetrePlanMode(api, {root, isLocked = () => false} = {}) {
  const store = createPlanModeStore(root);
  const method = (name, scope, fn) => api.registerGatewayMethod?.(name, async ({params, respond}) => {
    try { respond(true, await fn(params || {})); }
    catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: String(error?.message || error)}); }
  }, {scope});
  method('pinkie.metre.planMode.get', 'operator.read', (p) => ({sessionKey: String(p.sessionKey || ''), on: store.get(p.sessionKey)}));
  method('pinkie.metre.planMode.set', 'operator.admin', (p) => ({sessionKey: String(p.sessionKey || ''), on: store.set(p.sessionKey, p.on === true)}));

  const active = (ctx) => {
    const key = String(ctx?.sessionKey || '');
    return isMetreKey(key) && !isLocked(key) && store.get(key);
  };
  api.on?.('before_prompt_build', (_event, ctx) => (active(ctx) ? {appendSystemContext: `\n${PLAN_MODE_CONTEXT}\n`} : undefined), {priority: -10860});
  api.on?.('before_tool_call', (event, ctx) => {
    if (!active(ctx)) return undefined;
    const name = String(event?.toolName || event?.name || '');
    return PLAN_BLOCKED_TOOLS.has(name) ? {block: true, blockReason: PLAN_BLOCK_REASON} : undefined;
  }, {priority: -10860});
  return store;
}

// ---- 项目 / 无限制模式的权限档位（输入框旁的小按钮）----
//   自动（默认）：和原来一样。
//   改前问：改文件、跑命令之前弹内核自带的确认卡（允许一次 / 本对话都允许 / 拒绝），没人点就不做。
//   先出方案：改文件、跑命令、派活一律拦下，先写方案。
// 派出去的子任务没单独设过的，跟父会话同一档。「完全授权」不会替这一档的确认卡点同意（见 trust.mjs）。
export const ASK_TITLE = '改前问';
export const PERM_MODES = ['auto', 'ask', 'plan'];
const PERM_KEY = /^agent:(?:project|unrestricted):/;
const EDIT_TOOLS = new Set(['write', 'edit', 'apply_patch', 'multi_edit', 'create', 'update', 'code_edit']);
const RUN_TOOLS = new Set(['exec', 'bash', 'process', 'run_tests', 'pinkie_engine_task']);
const DISPATCH_TOOLS = new Set(['pinkie_session_start', 'sessions_spawn']);
// 只看不改的命令不用问：一条命令、没有管道和重定向，是下面这几种。
const READ_ONLY = /^(?:ls|pwd|cat|head|tail|wc|grep|rg|git (?:status|diff|log|show))(?: [^;&|<>`$\n\r]*)?$/;
const WRITES_ANYWAY = /(?:^| )(?:--output|--pre|--ext-diff|--textconv)\b/;

export const PERM_PLAN_CONTEXT = '【先出方案】用户把权限档位切到了「先出方案」：这一轮先不要动手。'
  + '可以读文件、搜索，然后用 plan_update 写出方案（每一步一句话），用一两句话告诉用户要点就停下。'
  + '用户切回「自动」或「改前问」之前，不要改文件、不要跑命令、不要派子任务。';
export const PERM_PLAN_REASON = '现在是「先出方案」：不改文件、不跑命令、不派活。先用 plan_update 写出方案，等用户切回「自动」或「改前问」。';

export const isReadOnlyCommand = command => {
  const text = String(command || '').trim();
  return READ_ONLY.test(text) && !WRITES_ANYWAY.test(text);
};

// 这次调用在「改前问」下要问什么；null = 不用问。
export function askAbout(name, params = {}) {
  if (EDIT_TOOLS.has(name)) {
    const file = params.path || params.file_path
      || [...String(params.input || '').matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map(match => match[1]).join('、');
    return {kind: 'edit', title: `${ASK_TITLE}：要改文件`, description: String(file || name)};
  }
  if (!RUN_TOOLS.has(name)) return null;
  // process 只在往进程里送东西或结束它时问，查看输出不问。
  if (name === 'process' && !['write', 'send-keys', 'submit', 'paste', 'kill'].includes(String(params.action || ''))) return null;
  const command = params.command || params.cmd || '';
  if ((name === 'exec' || name === 'bash') && isReadOnlyCommand(command)) return null;
  return {kind: 'run', title: `${ASK_TITLE}：要运行命令`, description: String(command || params.action || name)};
}

export function createPermStore(root) {
  const file = root ? path.join(root, 'perm-modes.json') : '';
  let data = {};
  try { if (file) data = JSON.parse(fs.readFileSync(file, 'utf8')).sessions || {}; } catch {}
  const save = () => {
    if (!file) return;
    fs.mkdirSync(root, {recursive: true});
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({sessions: data}));
    fs.renameSync(tmp, file);
  };
  return {
    entry: key => data[String(key || '')] || null,
    set(key, mode) {
      key = String(key || '');
      if (!PERM_KEY.test(key)) throw new Error('这个模式没有权限档位');
      if (!PERM_MODES.includes(mode)) throw new Error('没有这一档');
      data[key] = {mode, always: []};
      save();
      return mode;
    },
    allowAlways(key, kind) {
      const item = data[key];
      if (!item || item.always.includes(kind)) return;
      item.always.push(kind);
      save();
    },
  };
}

export function registerPermModes(api, {root, isLocked = () => false, parentOf = () => ''} = {}) {
  const store = createPermStore(root);
  const method = (name, scope, fn) => api.registerGatewayMethod?.(name, async ({params, respond}) => {
    try { respond(true, await fn(params || {})); }
    catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: String(error?.message || error)}); }
  }, {scope});
  // 自己设过就用自己的，没设过跟着父会话；记「本对话都允许」记在定档位的那个会话上。
  const resolve = key => {
    for (let current = key, depth = 0; current && depth < 4; current = parentOf(current), depth++) {
      const item = store.entry(current);
      if (item) return {owner: current, ...item};
    }
    return {owner: key, mode: 'auto', always: []};
  };
  method('pinkie.perm.get', 'operator.read', p => ({sessionKey: String(p.sessionKey || ''), supported: PERM_KEY.test(String(p.sessionKey || '')), mode: resolve(String(p.sessionKey || '')).mode}));
  method('pinkie.perm.set', 'operator.admin', p => ({sessionKey: String(p.sessionKey || ''), mode: store.set(p.sessionKey, p.mode)}));

  const current = ctx => {
    const key = String(ctx?.sessionKey || '');
    return PERM_KEY.test(key) && !isLocked(key) ? resolve(key) : null;
  };
  api.on?.('before_prompt_build', (_event, ctx) => (current(ctx)?.mode === 'plan' ? {appendSystemContext: `\n${PERM_PLAN_CONTEXT}\n`} : undefined), {priority: -10861});
  api.on?.('before_tool_call', (event, ctx) => {
    const state = current(ctx);
    if (!state || state.mode === 'auto') return undefined;
    const name = String(event?.toolName || event?.name || '');
    if (state.mode === 'plan') {
      return EDIT_TOOLS.has(name) || RUN_TOOLS.has(name) || DISPATCH_TOOLS.has(name) ? {block: true, blockReason: PERM_PLAN_REASON} : undefined;
    }
    const ask = askAbout(name, event?.params);
    if (!ask || state.always.includes(ask.kind)) return undefined;
    const text = ask.description.trim() || name;
    return {requireApproval: {title: ask.title, description: text.length > 500 ? text.slice(0, 499) + '…' : text, severity: 'info',
      timeoutMs: 10 * 60_000, timeoutBehavior: 'deny', allowedDecisions: ['allow-once', 'allow-always', 'deny'],
      onResolution: decision => { if (decision === 'allow-always') store.allowAlways(state.owner, ask.kind); }}};
  }, {priority: -10861});
  return store;
}
