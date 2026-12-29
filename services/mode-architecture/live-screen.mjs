// 手机上看碧琪操作电脑的画面，并能随时接管、再交还。
//
//   pinkie.live.status    {rev?, waitMs?}  画面能不能看、碧琪在不在动电脑、谁接管着；带 rev 时等到有变化才回
//   pinkie.live.frame     {after?, maxEdge?, quality?, waitMs?}  取一帧 JPEG；画面没变就等，等不到回 unchanged
//   pinkie.live.control   {action: 'take' | 'release'}
//   pinkie.live.input     {kind: click | drag | scroll | move | text | key, …}  坐标是 0~1 的比例；只有接管着的设备能用
//
// 接管期间碧琪的桌面操作停在原地等，交还后要先重新看画面，不会照着旧画面接着点。
import {agentHalo} from './windows-halo.mjs';
import {fork} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const SLOT = Symbol.for('pinkie.liveScreen');
export const DESKTOP_TOOLS = new Set(['computer', 'computer_flow']);
export const LIVE_TOOLS = new Set(['computer', 'computer_flow', 'app_browser']);
const LOOKING = new Set(['get_desktop_state', 'get_window_state', 'list_windows', 'list_apps', 'list_tools', 'describe_tool', 'get_screen_size', 'get_cursor_position', 'get_guide', 'verify_state', 'zoom']);
const BROWSER_LOOKING = new Set(['status', 'snapshot', 'screenshot', 'locate', 'read', 'recipes', 'serve_logs']);
const HANDED_BACK = '用户刚接管过电脑，现在已经交还。画面可能变了：先重新看一眼屏幕，再决定下一步，不要照着之前的画面继续。';
const LEFT = '用户接管电脑后离开了，还没有交还。不要继续操作电脑；停下来，告诉用户做到了哪一步。';
const KEY = /^(?:[a-z0-9]|f(?:[1-9]|1[0-2])|ctrl|shift|alt|win|cmd|enter|tab|esc|space|backspace|delete|left|right|up|down|home|end|pageup|pagedown|[-=[\]\\;',./`])$/;

const plain = message => Object.assign(new Error(message), {plain: true});
const clamp = (value, low, high, fallback) => (Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : fallback);

function stepSummary(tool, params = {}) {
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (tool === 'computer_flow') {
    const action = String(params.do || 'run');
    if (action === 'run_flow' && params.name) return `流程：${clean(params.name)}`;
    if (action === 'save_flow' && params.name) return `保存流程：${clean(params.name)}`;
    if (action === 'flows') return '查找已存流程';
    const steps = Array.isArray(params.steps) ? params.steps : [];
    const first = steps[0] || {};
    if (steps.length > 1) return first.op === 'open_app' && first.name ? `打开 ${clean(first.name)} 等 ${steps.length} 步` : `连做 ${steps.length} 步`;
    if (first.op === 'open_app' && first.name) return `打开 ${clean(first.name)}`;
    if (first.op === 'ui_click' && first.name) return `点击 ${clean(first.name)}`;
    if (first.op === 'ui' && first.window) return `查看 ${clean(first.window)}`;
    return '操作软件';
  }
  if (tool === 'computer') {
    const action = String(params.action || '');
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    if (action === 'run_steps' && Array.isArray(args.steps) && args.steps.length) return `连做 ${args.steps.length} 步`;
    if (action === 'launch_app' && args.name) return `打开 ${clean(args.name)}`;
    if (action === 'get_window_state' || action === 'get_desktop_state') return '查看画面';
    if (action === 'verify_state') return '核验结果';
    if (action === 'click' || action === 'double_click') return '点击控件';
    if (action === 'type_text') return '输入文字';
    return action ? `电脑：${clean(action)}` : '';
  }
  if (tool === 'app_browser') {
    const action = String(params.action || '');
    if (action === 'open' || action === 'navigate') return '打开网页';
    if (action === 'click') return '点击网页';
    if (action === 'type' || action === 'fill') return '填写网页';
    if (action === 'snapshot' || action === 'read' || action === 'screenshot') return '查看网页';
    return '操作浏览器';
  }
  return '';
}

function targetFrom(tool, params = {}) {
  if (tool === 'app_browser') return {kind: 'browser'};
  if (tool === 'computer') {
    const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    const pid = Number(args.pid), windowId = Number(args.window_id);
    if (Number.isInteger(pid) && pid > 0 && Number.isInteger(windowId) && windowId > 0) return {kind: 'window', pid, window_id: windowId};
  }
  return {kind: 'desktop'};
}

export function parseInput(params = {}) {
  const ratio = name => { const value = params[name]; if (typeof value !== 'number' || !(value >= 0 && value <= 1)) throw plain('位置不对'); return value; };
  switch (params.kind) {
    case 'click': {
      const button = params.button ?? 'left';
      if (!['left', 'right', 'middle'].includes(button)) throw plain('按键不对');
      return {kind: 'click', x: ratio('x'), y: ratio('y'), button, count: params.count === 2 ? 2 : 1};
    }
    case 'move': return {kind: 'move', x: ratio('x'), y: ratio('y')};
    case 'drag': return {kind: 'drag', x: ratio('x'), y: ratio('y'), x2: ratio('x2'), y2: ratio('y2')};
    case 'scroll':
      if (!['up', 'down', 'left', 'right'].includes(params.direction)) throw plain('滚动方向不对');
      return {kind: 'scroll', x: ratio('x'), y: ratio('y'), direction: params.direction, amount: clamp(params.amount, 1, 20, 3)};
    case 'text':
      if (typeof params.text !== 'string' || !params.text || params.text.length > 2000) throw plain('文字是空的或太长');
      return {kind: 'text', text: params.text};
    case 'key': {
      const keys = String(params.keys || '').toLowerCase().split('+').map(key => key.trim());
      if (keys.length > 4 || !keys.every(key => KEY.test(key))) throw plain('不认识的按键');
      return {kind: 'key', keys};
    }
    default: throw plain('不认识的操作');
  }
}

// 懒启动，闲下来就退出；意外退出时把等着的请求都报错，下次再起。
let driverSeq = 0;
export function startWorker({root, pointer = false, halo = agentHalo, idleMs = 60_000, timeoutMs = 20_000, haloGraceMs = 1500, forkImpl = fork}) {
  let child = null, idle = null, next = 1, driverKey = '', letGo = null;
  const waiting = new Map();
  const holdDriver = () => {
    if (!pointer || !child) return false;
    if (!driverKey) driverKey = `worker-driver:${++driverSeq}`;
    const ok = Boolean(halo.acquire ? halo.acquire(driverKey) : halo.warm?.());
    if (!ok) driverKey = '';
    return ok;
  };
  const releaseDriver = ({immediate = false} = {}) => {
    clearTimeout(letGo);
    const key = driverKey;
    driverKey = '';
    if (immediate) {
      if (pointer) halo.cue('stop');
    } else if (key) {
      halo.release?.(key);
    }
  };
  const drop = message => { for (const job of waiting.values()) { clearTimeout(job.timer); job.reject(plain(message)); } waiting.clear(); };
  function stop(reason = '画面已停止', {immediate = true} = {}) { clearTimeout(idle); const old = child; child = null; drop(reason); releaseDriver({immediate}); old?.kill(); }
  function open() {
    const proc = child = forkImpl(path.join(path.dirname(fileURLToPath(import.meta.url)), 'live-worker.mjs'), [], {
      env: {...process.env, PINKIE_LIVE_ROOT: root, PINKIE_LIVE_POINTER: pointer ? '1' : '', CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false', CUA_DRIVER_RS_UPDATE_CHECK: 'false'}, execArgv: [], stdio: ['ignore', 'ignore', pointer ? 'inherit' : 'ignore', 'ipc'], windowsHide: true});
    proc.on('message', ({id, result, error, cue}) => {
      const job = waiting.get(id);
      if (!job || child !== proc) return;
      if (cue) {
        if (pointer) {
          if (cue.kind === 'hold') holdDriver();
          else if (cue.kind !== 'release') halo.cue(cue.kind, cue.position);
        }
        return;
      }
      waiting.delete(id); clearTimeout(job.timer);
      // 驱动进程为了省启动时间会留很久，提示条不能跟着留：没有动作在做就放手。连着的几步之间由对话那一份撑住，不会闪。
      if (!waiting.size) { clearTimeout(letGo); letGo = setTimeout(() => { if (!waiting.size) releaseDriver(); }, haloGraceMs); letGo.unref?.(); }
      if (error) job.reject(Object.assign(plain(error.message), {code: error.code})); else job.resolve(result);
    });
    const gone = () => { if (child === proc) { child = null; drop('画面组件意外退出，请重试。'); releaseDriver({immediate: false}); } };
    proc.on('exit', gone); proc.on('error', gone);
  }
  function run(job, {timeoutMs: limit = timeoutMs} = {}) {
    if (!child) open();
    clearTimeout(letGo);
    clearTimeout(idle); idle = setTimeout(() => stop('画面已停止', {immediate: false}), idleMs + limit); idle.unref?.();
    return new Promise((resolve, reject) => {
      const id = next++;
      const useHalo = pointer && job.op === 'tool' && holdDriver();
      const entry = {resolve, reject, timer: null};
      entry.timer = setTimeout(() => { waiting.delete(id); reject(plain('电脑没有及时响应')); stop(); }, limit);
      waiting.set(id, entry);
      child.send({id, ...job, ...(useHalo ? {useHalo:true} : {})}, error => { if (error && waiting.delete(id)) { clearTimeout(entry.timer); reject(plain('画面组件没有启动')); } });
    });
  }
  return {run, stop};
}

export function createLiveScreen({worker, pointer = async () => null, browserShot = null, allowed = () => true, interrupt = () => {}, halo = null, now = Date.now, pollMs = 300, silentMs = 5 * 60_000}) {
  let generation = 0, rev = 1, control = null, staleAt = 0, working = null, watchers = new Set();
  const views = new Map();   // 尺寸 + 画面来源 → 最近一帧
  const heldSessions = new Set();
  const holdSession = session => {
    const key = `live-session:${session || 'default'}`;
    heldSessions.add(key);
    halo?.acquire?.(key);
  };
  const releaseSession = session => {
    const key = `live-session:${session || 'default'}`;
    if (heldSessions.delete(key)) halo?.release?.(key);
  };
  const clearHalo = () => {
    for (const key of heldSessions) halo?.release?.(key);
    heldSessions.clear();
    halo?.cue?.('stop');
  };
  const changed = () => { rev += 1; const list = watchers; watchers = new Set(); for (const wake of list) wake(); };
  const nextChange = ms => new Promise(resolve => { const done = () => { clearTimeout(timer); watchers.delete(done); resolve(); }; const timer = setTimeout(done, Math.max(0, ms)); watchers.add(done); });
  const expired = () => control && now() - control.seen > silentMs;
  const check = () => { if (!allowed()) throw plain('这台电脑没有开放画面，请在电脑上打开「手机连接」。'); };
  const state = who => ({rev, available: allowed(), working: working && {tool: working.tool, session: working.session, since: working.since, source: working.target?.kind || 'desktop', ...(working.step ? {step: working.step} : {})},
    control: control && {mine: control.who === who, name: control.name, since: control.since}});

  async function status(params, {who}) {
    const until = now() + clamp(params.waitMs, 0, 25_000, 0);
    while (params.rev === rev && now() < until) await nextChange(until - now());
    return state(who);
  }

  function activeSurface(params) {
    // 默认传主屏；仅观看者主动选择聚焦时才裁成目标窗口。接管优先于聚焦。
    if (control || params.source !== 'focus' || !working) return {kind: 'desktop', tag: 'desktop'};
    const target = working.target;
    if (target?.kind === 'browser' && browserShot) return {kind: 'browser', tag: 'browser'};
    if (target?.kind === 'window') return {kind: 'window', pid: target.pid, window_id: target.window_id, tag: `win:${target.pid}:${target.window_id}`};
    return {kind: 'desktop', tag: 'desktop'};
  }

  // A reset must also cancel in-flight long polls before they respawn a worker.
  function checkGeneration(epoch) {
    if (epoch !== generation) throw plain('本次观看已结束。');
    check();
  }
  async function captureSurface(surface, {maxEdge, quality, seen}, epoch) {
    if (surface.kind === 'browser') {
      const pngBase64 = await browserShot().catch(() => null);
      checkGeneration(epoch);
      if (pngBase64) return worker.run({op: 'encode', pngBase64, maxEdge, quality, seen, source: 'browser'});
    }
    const spot = working && !working.ended ? await pointer().catch(() => null) : null;
    checkGeneration(epoch);
    const win = surface.kind === 'window' ? {pid: surface.pid, window_id: surface.window_id} : undefined;
    return worker.run({op: 'frame', maxEdge, quality, seen, ...(win ? {window: win} : {}), ...(spot ? {pointer: spot} : {})});
  }

  async function frame(params, {who}) {
    const epoch = generation;
    const maxEdge = clamp(params.maxEdge, 240, 1920, 640), quality = clamp(params.quality, 20, 85, 50);
    const until = now() + clamp(params.waitMs, 0, 10_000, 0);
    for (;;) {
      checkGeneration(epoch);
      if (control?.who === who) control.seen = now();
      const surface = activeSurface(params), key = `${maxEdge}:${quality}:${surface.tag}`;
      const view = views.get(key) || {hash: '', frame: null, at: 0, busy: null};
      views.set(key, view);
      // 几台手机同时看同一个尺寸时共用一次截图。
      view.busy ||= captureSurface(surface, {maxEdge, quality, seen: view.hash}, epoch).then(got => {
        if (!got.same) Object.assign(view, {hash: got.hash, frame: got});
      }).finally(() => { view.busy = null; });
      await view.busy;
      // Ownership may change during a slow window capture. Never expose that
      // stale window as a tappable desktop.
      checkGeneration(epoch);
      if (activeSurface(params).tag !== surface.tag) continue;
      const {hash, data, width, height, screenWidth, screenHeight, source} = view.frame;
      if (params.after !== hash) return {id: hash, mime: 'image/jpeg', width, height, screenWidth, screenHeight, ...(source ? {source} : {}), data};
      if (now() >= until) return {id: hash, unchanged: true};
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
  }

  function setControl(params, {who, name}) {
    if (params.action === 'take') {
      check();
      if (control && control.who !== who && !expired()) throw plain(`「${control.name}」正在接管这台电脑。`);
      if (control?.who !== who) { control = {who, name, since: now(), seen: now(), used: false}; clearHalo(); interrupt(); changed(); }
    } else if (params.action === 'release') {
      if (control && control.who !== who) throw plain('电脑不在你手上。');
      if (control) { staleAt = control.used ? now() : 0; control = null; changed(); }
    } else throw plain('action 要写 take 或 release');
    return state(who);
  }

  async function input(params, {who}) {
    check();
    if (control?.who !== who) throw plain('请先接管电脑。');
    const step = parseInput(params);
    control.seen = now(); control.used = true;
    await worker.run({op: 'input', ...step});
    return {ok: true};
  }

  // 碧琪要动电脑或内置浏览器时先过这里。返回要拦下的理由，或 undefined 放行。
  async function gate(tool, params = {}, session = '') {
    if (!LIVE_TOOLS.has(tool)) return undefined;
    let waited = false;
    while (control) {
      if (expired()) { control = null; staleAt = 0; changed(); return LEFT; }
      waited = true;
      await nextChange(Math.min(30_000, control.seen + silentMs - now() + 1));
    }
    const action = String(params.action || '');
    const looking = tool === 'computer' ? LOOKING.has(action) : tool === 'app_browser' ? BROWSER_LOOKING.has(action) : false;
    const stale = waited || now() - staleAt < 10 * 60_000;
    staleAt = 0;
    if (stale && !looking) return HANDED_BACK;
    // Template management and tool documentation never touch the screen.
    if (!usesScreen(tool, params)) return undefined;
    // The phone keys dismiss/expand by since. A new click changes the step, not the window.
    const since = working?.session === session ? working.since : now();
    working = {tool, session, since, target: targetFrom(tool, params), step: stepSummary(tool, params)};
    // 「碧琪正在使用电脑」只属于整机操控。换到她自己的浏览器里干活时收起来。
    if (DESKTOP_TOOLS.has(tool)) holdSession(session); else releaseSession(session);
    changed();
    return undefined;
  }
  function usesScreen(tool, params) {
    if (tool === 'computer_flow') return !['flows', 'save_flow', 'delete_flow'].includes(params?.do);
    if (tool === 'computer') return !['list_tools', 'describe_tool', 'get_guide'].includes(params?.action);
    return tool === 'app_browser';
  }
  const finished = (tool, session, params) => {
    if (!working || working.tool !== tool || !usesScreen(tool, params)) return;
    if (session != null && working.session !== session) return;
    working = {...working, ended: now()};
    const mine = working;
    setTimeout(() => {
      if (working === mine) { working = null; changed(); }
    }, 4000).unref?.();
  };
  const turnEnded = (session = '') => {
    releaseSession(session);
    if (working?.session === session) { working = null; changed(); }
  };
  const reset = () => {
    generation++;
    views.clear();
    working = control = null;
    clearHalo();
    changed();
    worker.stop();
  };
  return {status, frame, control: setControl, input, gate, finished, turnEnded, reset};
}

const identity = client => {
  const device = client?.connect?.device?.id, info = client?.connect?.client || {};
  return {who: String(device || client?.connId || 'local'), name: String(info.displayName || info.id || '手机').slice(0, 60)};
};

export function registerLiveScreen(api, {root, pointer, browserShot, allowed, slot = globalThis, interrupt, worker, halo = agentHalo, prewarmHalo = false} = {}) {
  // 插件会在同一进程里注册多次，接管状态只能有一份。
  const live = slot[SLOT] ||= createLiveScreen({worker: worker || startWorker({root}), pointer, browserShot, allowed, interrupt, halo});
  for (const [name, scope, run] of [['status', 'operator.read', live.status], ['frame', 'operator.write', live.frame], ['control', 'operator.write', live.control], ['input', 'operator.write', live.input]]) {
    api.registerGatewayMethod(`pinkie.live.${name}`, async ({params, client, respond}) => {
      try { respond(true, await run(params || {}, identity(client))); }
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '画面出错了，请重试。'}); }
    }, {scope});
  }
  if (prewarmHalo) {
    api.on?.('gateway_start', () => { halo?.warm?.({standby: true}); });
  }
  api.on?.('before_agent_run', (event, ctx) => {
    live.turnEnded(String(ctx?.sessionKey || event?.sessionKey || ''));
    if (prewarmHalo) halo?.warm?.({standby: true});
  });
  api.on?.('before_tool_call', async (event, ctx) => {
    const reason = await live.gate(String(event?.toolName || ''), event?.params, String(ctx?.sessionKey || event?.sessionKey || ''));
    return reason ? {block: true, blockReason: reason} : undefined;
  }, {priority: -90000});
  api.on?.('after_tool_call', (event, ctx) => {
    live.finished(String(event?.toolName || ''), ctx?.sessionKey ?? event?.sessionKey, event?.params);
  });
  api.on?.('agent_end', (event, ctx) => { live.turnEnded(String(ctx?.sessionKey || event?.sessionKey || '')); });
  api.on?.('gateway_stop', () => { live.reset(); if (prewarmHalo) halo?.close?.(); });
  return live;
}
