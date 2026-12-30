// 手机上看碧琪操作电脑的画面，并能随时接管、再交还。
//
//   pinkie.live.status    {rev?, waitMs?}  画面能不能看、碧琪在不在动电脑、谁接管着；带 rev 时等到有变化才回
//   pinkie.live.frame     {after?, maxEdge?, quality?, waitMs?}  取一帧 JPEG；画面没变就等，等不到回 unchanged
//   pinkie.live.control   {action: 'take' | 'release'}
//   pinkie.live.input     {kind: click | drag | scroll | move | text | key, …}  坐标是 0~1 的比例；只有接管着的设备能用
//
// 接管期间碧琪的桌面操作停在原地等，交还后要先重新看画面，不会照着旧画面接着点。
import {agentHalo} from './windows-halo.mjs';
import {OFFICE_TOOLS} from './office-bridge.mjs';
import {WINDOW_CHECKS,parallelArgs,inputCommand,PARALLEL_NOTICE} from './parallel-control.mjs';
import {fork} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const SLOT = Symbol.for('pinkie.liveScreen');
export const DESKTOP_TOOLS = new Set(['computer', 'computer_flow']);
export const LIVE_TOOLS = new Set(['computer', 'computer_flow', 'app_browser']);
const LOOKING = new Set(['window_capture','window_path_view',...WINDOW_CHECKS,'get_desktop_state', 'get_window_state', 'list_windows', 'list_apps', 'list_tools', 'describe_tool', 'get_screen_size', 'get_cursor_position', 'window_status', 'window_find', 'window_probe', 'window_wait', 'control_profile', 'get_guide', 'verify_state', 'zoom']);
const BROWSER_LOOKING = new Set(['status', 'snapshot', 'screenshot', 'locate', 'read', 'recipes', 'serve_logs']);
const HANDED_BACK = '用户刚接管过电脑，现在已经交还。画面可能变了：先重新看一眼屏幕，再决定下一步，不要照着之前的画面继续。';
const LEFT = '用户接管电脑后离开了，还没有交还。不要继续操作电脑；停下来，告诉用户做到了哪一步。';
const KEY = /^(?:[a-z0-9]|f(?:[1-9]|1[0-2])|ctrl|shift|alt|win|cmd|enter|tab|esc|space|backspace|delete|left|right|up|down|home|end|pageup|pagedown|[-=[\]\\;',./`])$/;

const plain = message => Object.assign(new Error(message), {plain: true});
const clamp = (value, low, high, fallback) => (Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : fallback);

function activityFor(tool, params) {
  if (tool==='computer_flow') {
    const op=params.steps?.[0]?.op;
    return op==='wait' ? 'waiting' : ['ui_set','type','keys'].includes(op) ? 'typing' : op==='click' ? 'executing' : 'locating';
  }
  const action=params.action;
  if (action==='drag') return 'dragging';
  if (action==='window_wait') return 'waiting';
  if (action==='window_transfer'||action==='window_relay') return 'locating';
  if (WINDOW_CHECKS.includes(action)||action==='window_probe') return 'verifying';
  if (action==='window_find' || action==='list_windows' || action==='window_form' || params.arguments?.window_title) return 'locating';
  if (['verify_state','window_status'].includes(action)) return 'verifying';
  if (['type_text','set_value'].includes(action)) return 'typing';
  return LOOKING.has(action)?'reading':'executing';
}

// A successful transport receipt can still describe an unconfirmed outcome.
// Never interpolate raw tool text or private labels into the status strip.
function pendingReview(params,details) {
  if(params?.action==='window_wait') {
    if(details?.state==='timeout')return '等待已超时，请先核对';
    if(!['appeared','already_present'].includes(details?.state))return '状态未确认，请先核对';
  }
  if(details?.verification==='unconfirmed' || details?.saveState==='unconfirmed' || details?.mayHaveExecuted===true)
    return '结果未确认，请先核对';
  return '';
}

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
    if (first.op === 'click') return '点击';
    if (first.op === 'type') return '输入文字';
    if (first.op === 'keys') return '按快捷键';
    if (first.op === 'ui' && first.window) return `查看 ${clean(first.window)}`;
    return '操作软件';
  }
  if (tool === 'computer') {
    const action = String(params.action || '');
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    if (action === 'run_steps' && Array.isArray(args.steps) && args.steps.length) return `连做 ${args.steps.length} 步`;
    if (action === 'launch_app' && args.name) return `打开 ${clean(args.name)}`;
    if (action === 'get_window_state' || action === 'get_desktop_state') return '查看画面';
    if (action === 'window_find') return '查找匹配窗口';
    if (action === 'window_blanks') return '检查遗漏字段';
    if (action === 'window_duplicates') return '查找重复项';
    if (action === 'window_total') return '合计窗口数量';
    if (action === 'window_match') return '对照窗口字段';
    if (action === 'window_checklist') return '核对状态清单';
    if (action === 'window_probe') return '核对按钮和字段';
    if (action === 'drag') return '按住拖动';
    if (action === 'window_hold_drag') return '原地按住、拖动并核对';
    if (action === 'window_drag') return '按住拖动并核对落点';
    if (action === 'window_wait') return '等待窗口状态变化';
    if (action === 'window_status') return '核对窗口进度';
    if (action === 'window_relay') return args.preview_only?'预检三个窗口':'跨软件接力并核对草稿';
    if (action === 'window_transfer') return args.preview_only?'预检跨窗口字段':'后台转填并核对草稿';
    if (action === 'window_form') return args.preview_only?'只读核对字段对应关系':'填写并核对空白字段';
    if (action === 'verify_state') return '核验结果';
    if (action === 'click' || action === 'double_click') return '点击控件';
    if (action === 'type_text') return '输入文字';
    return action ? `电脑：${clean(action)}` : '';
  }
  if (tool === 'app_browser') {
    const action = String(params.action || '');
    if (action === 'fast' && params.template==='find_text') return '逐页核对原文';
    if (action === 'fast' && params.template==='draft') return '填写并核对网页草稿';
    if (action === 'fast' && params.template==='prices') return '摘录报价和计费单位';
    if (action === 'open' || action === 'navigate') return '打开网页';
    if (action === 'click') return '点击网页';
    if (action === 'type' || action === 'fill') return '填写网页';
    if (action === 'snapshot' || action === 'read' || action === 'screenshot') return '查看网页';
    return '操作浏览器';
  }
  return '';
}

function targetFrom(tool, params = {}) {
  if (tool === 'app_browser') {
    // Do not show the last active tab while a new one is opening.
    const tabId=params.tabId || (params.action==='fast'?params.pages?.[0]?.tabId:undefined);
    return {kind:'browser',tabId:typeof tabId==='string'?tabId:undefined};
  }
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
export function startWorker({root, pointer = false, halo = agentHalo, holdBetweenCalls = true, idleMs = 60_000, timeoutMs = 20_000, haloGraceMs = 1500, forkImpl = fork, onCrash}) {
  let child = null, idle = null, next = 1, driverKey = '', letGo = null;
  const waiting = new Map();
  let pointerWindow='', epoch=0, interrupted=new AbortController();
  function invalidateWorker() {
    epoch++;
    const previous=interrupted;
    interrupted=new AbortController();
    previous.abort();
  }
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
    if (immediate) pointerWindow='';
    if (immediate) {
      if (pointer) halo.cue('stop');
    } else if (key) {
      halo.release?.(key);
    }
  };
  const drop = (message,code) => { for (const job of waiting.values()) { clearTimeout(job.timer); job.reject(Object.assign(plain(message),{code})); } waiting.clear(); };
  function stop(reason = '画面已停止', {immediate = true} = {}) { invalidateWorker(); clearTimeout(idle); const old = child; child = null; drop(reason); releaseDriver({immediate}); old?.kill(); }
  // The first check precedes IPC. Recheck after startup and queueing, when
  // the worker is ready to call the SDK. Only the parent knows the original
  // immutable target; a child message cannot substitute a different window.
  async function confirmWindow(proc,id,job) {
    const guard=job.guard;
    const current=()=>child===proc && waiting.get(id)===job;
    const allowed=()=>current() && guard && guard.epoch===epoch && !guard.signal?.aborted &&
      !halo.paused && guard.deadline>Date.now();
    if(job.checking)return;
    job.checking=true;
    let ok=false;
    try{
      if(allowed())ok=await halo.backgroundTarget(guard.target,guard.deadline-Date.now());
    }catch{ /* no permission on a failed check */ }
    if(!current())return;
    const at=Number(process.hrtime.bigint()/1000000n);
    const permit=ok===true && allowed();
    const remaining=permit?Math.max(0,guard.deadline-Date.now()):0;
    try{
      proc.send({id,windowDecision:permit,at,until:at+Math.min(remaining,250)},
        error=>{if(error && current())stop('窗口核验中断，未继续。');});
    }catch{if(current())stop('窗口核验中断，未继续。');}
  }
  function open() {
    const proc = child = forkImpl(path.join(path.dirname(fileURLToPath(import.meta.url)), 'live-worker.mjs'), [], {
      env: {...process.env, PINKIE_LIVE_ROOT: root, PINKIE_LIVE_POINTER: pointer ? '1' : '', CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false', CUA_DRIVER_RS_UPDATE_CHECK: 'false'}, execArgv: [], stdio: ['ignore', 'ignore', pointer ? 'inherit' : 'ignore', 'ipc'], windowsHide: true});
    proc.on('message', ({id, result, error, cue, checkWindow}) => {
      const job = waiting.get(id);
      if (!job || child !== proc) return;
      if (checkWindow===true) { void confirmWindow(proc,id,job); return; }
      if (cue) {
        if (pointer) {
          if (cue.kind === 'hold') holdDriver();
          else if (cue.kind !== 'release') halo.cue(cue.kind, cue.position);
        }
        return;
      }
      if (!error && job.cardTarget && !job.signal?.aborted && !halo.paused) {
        const {pid,window_id}=job.cardTarget;
        if(job.cardTool!=='get_window_state' || (!unavailable(result) && result?.data?.pid===pid && result?.data?.window_id===window_id))
          halo.receipt?.(job.cardTarget,job.cardTool,result);
        else halo.clearPreview?.();
      }
      waiting.delete(id); clearTimeout(job.timer);
      if (!holdBetweenCalls && !waiting.size) releaseDriver();
      // 驱动进程为了省启动时间会留很久，提示条不能跟着留：没有动作在做就放手。连着的几步之间由对话那一份撑住，不会闪。
      if (holdBetweenCalls && driverKey && !waiting.size) { clearTimeout(letGo); letGo = setTimeout(() => { if (!waiting.size) releaseDriver(); }, haloGraceMs); letGo.unref?.(); }
      if (error) job.reject(Object.assign(plain(error.message), {code: error.code})); else job.resolve(result);
    });
    const gone = () => { if (child === proc) { onCrash?.(); invalidateWorker(); child = null; drop('画面组件意外退出，请重试。','ERR_IPC_CHANNEL_CLOSED'); releaseDriver({immediate: false}); } };
    proc.on('exit', gone); proc.on('error', gone);
  }
  async function dispatch(job, {timeoutMs: limit = timeoutMs, signal, polling} = {}) {
    if (signal?.aborted) throw plain('操作已取消。');
    const needsHalo = pointer && job.op === 'tool' && !['list_tools','describe_tool','get_guide'].includes(job.tool);
    if (needsHalo && !holdBetweenCalls) job={...job,args:parallelArgs(job.tool,job.args||{})};
    if (needsHalo && halo.paused) throw plain('碧琪已暂停操控，请在电脑上点继续。');
    if (!child) open();
    clearTimeout(letGo);
    clearTimeout(idle); idle = setTimeout(() => stop('画面已停止', {immediate: false}), idleMs + limit); idle.unref?.();
    const useHalo = needsHalo && holdDriver();
    if (needsHalo && !holdBetweenCalls) {
      const proc=child, start=Date.now();
      const visible=useHalo && await halo.whenVisible(Math.min(9000,limit));
      const writing=job.args.delivery_mode==='background';
      const free=!writing || (visible && !signal?.aborted && await halo.backgroundTarget(job.args,Math.max(1,limit-(Date.now()-start))));
      limit-=Date.now()-start;
      if (!visible || !free || halo.paused || proc!==child || signal?.aborted || limit<=0) {
        if (proc===child && !waiting.size) releaseDriver();
        if (signal?.aborted) throw plain('操作已取消，未发送这一步。');
        if (visible && !free) throw plain('用户正在前台用这个窗口，或窗口已经变化、无法核验。未执行这一步，等几秒重新查看窗口再做。');
        throw plain('操控已暂停或提示边框未就绪，本次未执行。请在电脑上核对后再继续。');
      }
    }
    return new Promise((resolve, reject) => {
      const id = next++;
      if (useHalo && !holdBetweenCalls && job.args?.window_id && job.args.pid) {
        const target=job.args.pid+':'+job.args.window_id;
        if (pointerWindow && target!==pointerWindow) halo.cue('dock');
        pointerWindow=target;
      }
      const entry = {resolve, reject, timer: null};
      if(useHalo && !holdBetweenCalls && !polling && job.args?.pid && job.args?.window_id) {
        entry.cardTarget={pid:job.args.pid,window_id:job.args.window_id};
        entry.cardTool=job.tool;
        entry.signal=signal;
        halo.card?.(entry.cardTarget);
      }
      if(useHalo && !holdBetweenCalls && job.args.delivery_mode==='background'){
        const {pid,window_id}=job.args;
        entry.guard={target:{pid,window_id},signal,epoch,deadline:Date.now()+limit};
      }
      entry.timer = setTimeout(() => { waiting.delete(id); reject(plain('电脑没有及时响应')); stop(); }, limit);
      waiting.set(id, entry);
      child.send({...job, id, ...(useHalo ? {useHalo:true} : {}), ...(entry.guard?{guardWrite:true}:{})}, error => { if (error && waiting.delete(id)) { clearTimeout(entry.timer); if (!holdBetweenCalls && !waiting.size) releaseDriver(); reject(Object.assign(plain('画面组件没有启动'),{code:error.code})); } });
    });
  }
  // A busy WPF provider can return this placeholder as a successful
  // snapshot. Never treat it as confirmation for a subsequent write.
  const unavailable=result=>/^\(The UIA provider for hwnd 0x[\da-f]+, class '[^\r\n]*', did not answer\. Refresh the window state for controls\.\)$/i
    .test(String(result?.data?.tree_markdown||'').trim());
  async function run(job, options={}) {
    const current=epoch, until=Date.now()+(options.timeoutMs??timeoutMs);
    const first=await dispatch(job,options);
    if (!pointer || holdBetweenCalls || job.op!=='tool' || job.tool!=='get_window_state' || !unavailable(first)) return first;
    const {pid,window_id,include_screenshot}=job.args||{};
    const mismatch=data=>(data?.pid!=null && data.pid!==pid) || (data?.window_id!=null && data.window_id!==window_id);
    const failed=()=>({isError:true,text:'窗口控件暂时没有响应，状态未确认。请稍后只读查看，不重放之前的操作。'});
    if (first.isError || include_screenshot!==false || ![pid,window_id].every(x=>Number.isSafeInteger(x)&&x>0) ||
        mismatch(first.data) || until-Date.now()<=250) return failed();
    if (current!==epoch || options.signal?.aborted || halo.paused) throw plain('已中断，取消控件复查。');
    halo.activity?.('waiting');
    await new Promise(resolve=>setTimeout(resolve,150));
    if (current!==epoch || options.signal?.aborted || halo.paused) throw plain('已中断，取消控件复查。');
    const remaining=until-Date.now();
    if (remaining<=0) return failed();
    // A retry inside window_wait is still the same timed wait, not a
    // separate reading stage. Do not reset its elapsed clock.
    if(!options.polling)halo.activity?.('reading');
    const nextRead=await dispatch(job,{...options,timeoutMs:remaining});
    if (current!==epoch || options.signal?.aborted || unavailable(nextRead) || mismatch(nextRead.data) ||
        nextRead.data?.pid!==pid || nextRead.data.window_id!==window_id) return failed();
    return nextRead;
  }
  return {run, stop, ...(pointer?{card:halo.card,receipt:halo.receipt,
    getBarrier:()=>halo.barrier, isPaused:()=>halo.paused,
    capture:async (target,timeoutMs=20_000)=>{
      if(!halo.held || !await halo.whenVisible(Math.min(20_000,Math.max(1000,timeoutMs))) || halo.paused)return 'unavailable';
      return halo.card(target,true);
    }}:{}), activity:stage=>{ if (pointer) halo.activity?.(stage); }, get epoch(){return epoch;}, get interruption(){return interrupted.signal;}};
}

export function createLiveScreen({worker, pointer = async () => null, browserShot = null, allowed = () => true, interrupt = () => {}, interruptBrowser = () => {}, halo = null, now = Date.now, pollMs = 300, silentMs = 5 * 60_000}) {
  let generation = 0, rev = 1, control = null, staleAt = 0, working = null, watchers = new Set();
  let browseRevision=0,relayRevision=0;
  // One native capture per in-flight surface, not per viewer resolution.
  // Only share while pending: a later poll must never get a cached bitmap.
  let pendingShot;
  function currentBrowserShot(surface,epoch){
    if(!browserShot)return null;
    if(pendingShot?.epoch===epoch&&pendingShot.tag===surface.tag)return pendingShot.promise;
    const shot={epoch,tag:surface.tag};
    pendingShot=shot;
    shot.promise=Promise.resolve().then(()=>{
      if(epoch!==generation||activeSurface({}).tag!==surface.tag)return null;
      return browserShot({session:surface.session,tabId:surface.tabId});
    }).catch(()=>null).finally(()=>{
      if(pendingShot===shot)pendingShot=null;
    });
    return shot.promise;
  }
  let activeRelay=null;
  function beginRelay(session,callId){
    if(!session||!callId||!working?.relay||callId!==working.callId||session!==working.session||working.ended||control||localPause)return;
    const task=working;
    activeRelay=task;
    return {
      show(role,target){
        if(working!==task||activeRelay!==task||task.ended||control||localPause||!pair(target))return;
        if(task.role===role)return;
        task.role=role;
        task.target={kind:'window',...target};
        task.step=({source:'核对来源窗口',via:'填写中转字段',destination:'核对最终草稿'})[role];
        relayRevision++;views.clear();changed();
      },
      end(failed){
        if(activeRelay===task)activeRelay=null;
        if(working!==task||task.ended)return;
        if(failed){task.target={kind:'window'};relayRevision++;views.clear();}
        task.step=failed?'接力停止，请核对结果':'接力核对完成，未发送';
        // /tools/invoke may not emit the agent's after_tool_call hook.
        finished('computer',session,{action:'window_relay'},!failed,undefined,callId);
      }
    };
  }
  const views = new Map();   // 尺寸 + 画面来源 → 最近一帧
  const heldSessions = new Set(), auxiliaryCalls=new Map();
  let localPause = Boolean(halo?.paused), pauseEpoch=0;
  const pendingRefresh=new Set(), observations=new Map(), pendingReads=new Map();
  const verifiedTurns=new Set();
  let requireRefreshAll=false;
  const pair=arg=>Number.isSafeInteger(arg?.pid) && Number.isSafeInteger(arg?.window_id) && arg.pid>0 && arg.window_id>0 ?
    arg.pid+':'+arg.window_id : '';
  const invalidate=()=>{
    pauseEpoch++;
    for (const key of heldSessions) pendingRefresh.add(key);
    // Never drop an outstanding pause barrier on agent_end. Bound the
    // retained keys by switching to stricter per-turn reads on overflow.
    if(pendingRefresh.size>256){requireRefreshAll=true;pendingRefresh.clear();}
    verifiedTurns.clear();
    observations.clear();
    pendingReads.clear();
    auxiliaryCalls.clear();
  };
  const sessionId=session=>'live-session:'+(session||'default');
  const requiresRead=session=>requireRefreshAll||pendingRefresh.has(sessionId(session));
  const hasRead=(tool,params,session)=>{
    const seen=observations.get(session);
    if (!seen) return false;
    if (tool==='computer') {
      if(params.action==='window_path'){
        const covers=id=>typeof id==='string' && [...seen.values()].some(o=>o.pathView && o.capture===id);
        return covers(params.arguments?.capture_id) && (!params.arguments?.destination_id||covers(params.arguments.destination_id));
      }
      const latest=seen.get(pair(params.arguments));
      if (!latest) return false;
      const fresh=args=>{
        if (!args || typeof args!=='object') return false;
        if (args.element_token!==undefined && (!latest.snapshot ||
            !String(args.element_token).startsWith(latest.snapshot+':'))) return false;
        if (['x','y','from_x','from_y','to_x','to_y','from_zoom','capture_id'].some(k=>args[k]!==undefined))
          return latest.capture!=null && args.capture_id===latest.capture && !args.from_zoom;
        return true;
      };
      if (!fresh(params.arguments)) return false;
      if (params.action==='window_transfer'||params.action==='window_relay') {
        if(params.action==='window_relay'){
          const via=params.arguments?.via;
          if(!via?.window_title||seen.get(pair(via))?.title!==via.window_title)return false;
        }
        const source=params.arguments?.source;
        return !!source && seen.get(pair(source))?.title===source.window_title &&
          latest.title===params.arguments.window_title && !!source.window_title && !!latest.title;
      }
      if (params.action!=='run_steps') return true;
      try {
        const {expect_label,...batch}=params.arguments;
        return parallelArgs('run_steps',batch).steps.every(step=>!step.tool || fresh(step.args));
      } catch { return false; }
    }
    if ((params.do??'run')!=='run' || !Array.isArray(params.steps)) return false;
    // A saved batch can contain different targets, so don't blindly resume it.
    return params.steps.every(s=>s && (['ui','windows','wait','wait_window','focus','screenshot'].includes(s.op) ||
      ['ui_click','ui_set','click','type','keys'].includes(s.op) && [...seen.values()].some(o=>o.title===s.window)));
  };
  const pausedReason='电脑上已暂停碧琪操控。不要继续操作，等待用户点击「继续」后重新读取窗口。';
  const readAgain='刚刚暂停过，先重新查看目标窗口和控件，使用新控件编号，不沿用旧坐标，核对结果后再继续。';
  const desktopRead=(tool,params)=>tool==='computer'
    ? params?.action==='get_window_state'||params?.action==='window_path_view'
    : tool==='computer_flow' && (params?.do??'run')==='run' && Array.isArray(params.steps) &&
      params.steps.length>0 && params.steps.every(s=>['windows','ui','screenshot'].includes(s?.op)) &&
      params.steps.some(s=>['ui','screenshot'].includes(s.op));
  const holdSession = session => {
    const key = `live-session:${session || 'default'}`;
    heldSessions.add(key);
    halo?.acquire?.(key);
  };
  const releaseSession = session => {
    auxiliaryCalls.delete(session);
    const key = `live-session:${session || 'default'}`;
    if (heldSessions.delete(key)) halo?.release?.(key);
  };
  const clearHalo = () => {
    auxiliaryCalls.clear();
    for (const key of heldSessions) halo?.release?.(key);
    heldSessions.clear();
    halo?.cue?.('stop');
  };
  const changed = () => { rev += 1; const list = watchers; watchers = new Set(); for (const wake of list) wake(); };
  function interruptRelay(){
    if(!working?.relay)return false;
    activeRelay=null;
    working={...working,ended:now(),target:{kind:'window'},step:'接力已中断，请先核对'};
    relayRevision++;views.clear();
    return true;
  }
  halo?.onControl?.(value=>{
    localPause=value;
    if (value) {
      invalidate();
      heldSessions.clear();
      if (!interruptRelay()&&DESKTOP_TOOLS.has(working?.tool)) working=null;
      interrupt(); interruptBrowser();
    }
    changed();
  });
  const nextChange = ms => new Promise(resolve => { const done = () => { clearTimeout(timer); watchers.delete(done); resolve(); }; const timer = setTimeout(done, Math.max(0, ms)); watchers.add(done); });
  const expired = () => control && now() - control.seen > silentMs;
  let unattended=false;
  function releaseControl(lost){
    const previous=control;
    control=null;
    unattended=lost;
    staleAt=previous.used||lost?now():0;
    if(previous.inFlight)worker.stop();
    halo?.manual?.(false);
    changed();
  }
  function expireControl(){
    if(!expired())return false;
    releaseControl(true);
    return true;
  }
  const check = () => { if (!allowed()) throw plain('这台电脑没有开放画面，请在电脑上打开「手机连接」。'); };
  const state = who => ({rev, ...(localPause ? {paused:true} : {}), available: allowed(), working: working && {tool: working.tool, session: working.session, since: working.since, source: working.target?.kind || 'desktop', ...(working.step ? {step: working.step} : {})},
    control: control && {mine: control.who === who, name: control.name, since: control.since}});

  async function status(params, {who}) {
    expireControl();
    const until = now() + clamp(params.waitMs, 0, 25_000, 0);
    while (params.rev === rev && now() < until) await nextChange(until - now());
    expireControl();
    return state(who);
  }

  function activeSurface(params) {
    // Existing Android/iOS watchers send "desktop" even for the small card.
    // While the browser is working, only an explicit takeover needs desktop
    // pixels for touch coordinates. Never inspect the system browser.
    if(control || !working)return {kind:'desktop',tag:'desktop'};
    const target=working.target;
    if(working.relay)return {kind:'window',strict:true,window:pair(target)?target:null,tag:'relay:'+relayRevision};
    if(target?.kind==='browser')return {kind:'browser',session:working.session,
      tabId:target.tabId,tag:'browser:'+browseRevision};
    if(params.source!=='focus')return {kind:'desktop',tag:'desktop'};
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
      const pngBase64=await currentBrowserShot(surface,epoch);
      checkGeneration(epoch);
      // Never substitute a cached unrelated frame or the physical screen.
      // Use the same JPEG stream so older clients replace the last picture.
      return worker.run({op:'encode',maxEdge,quality,seen,source:'browser',
        ...(pngBase64?{pngBase64}:{waiting:true,phase:Math.floor(now()/350)%3})});
    }
    // The layered desktop already contains the HUD. For cropped frames
    // only use a position the renderer accepted for this desktop session.
    const active=DESKTOP_TOOLS.has(working?.tool) && !control && !localPause &&
      (!working.ended || heldSessions.has(sessionId(working.session)));
    const spot = !active ? null : halo && 'position' in halo ? halo.position : await pointer().catch(() => null);
    checkGeneration(epoch);
    if(surface.strict){
      // Never substitute a user's desktop when a relay target disappears.
      if(surface.window){
        const frame=await worker.run({op:'frame',maxEdge,quality,seen,window:surface.window,strict:true,...(spot?{pointer:spot}:{})}).catch(()=>null);
        if((frame?.same&&seen)||frame?.source==='window')return frame;
      }
      return worker.run({op:'encode',maxEdge,quality,seen,source:'window',waiting:true,phase:Math.floor(now()/350)%3});
    }
    const win = surface.kind === 'window' ? {pid: surface.pid, window_id: surface.window_id} : undefined;
    return worker.run({op: 'frame', maxEdge, quality, seen, ...(win ? {window: win} : {}), ...(spot ? {pointer: spot} : {})});
  }

  async function frame(params, {who}) {
    const epoch = generation;
    const maxEdge = clamp(params.maxEdge, 240, 1920, 640), quality = clamp(params.quality, 20, 85, 50);
    const until = now() + clamp(params.waitMs, 0, 10_000, 0);
    for (;;) {
      checkGeneration(epoch);
      if(expireControl())throw plain(LEFT);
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
      if (activeSurface(params).tag !== surface.tag) {
        if((surface.strict||surface.kind==='browser')&&!working&&!control)return {unchanged:true,source:surface.kind};
        continue;
      }
      const {hash, data, width, height, screenWidth, screenHeight, source} = view.frame;
      if (params.after !== hash) return {id: hash, mime: 'image/jpeg', width, height, screenWidth, screenHeight, ...(source ? {source} : {}), data};
      if (now() >= until) return {id: hash, unchanged: true};
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
  }

  function setControl(params, {who, name}) {
    expireControl();
    if (params.action === 'take') {
      check();
      if(halo?.taken)throw plain('电脑已由本机用户接管。');
      if (control && control.who !== who && !expired()) throw plain(`「${control.name}」正在接管这台电脑。`);
      if (control?.who !== who) {
        unattended=false;
        control = {who, name, since: now(), seen: now(), used: false, inFlight:false};
        if (halo?.onControl) invalidate();
        interruptRelay(); clearHalo(); interrupt(); interruptBrowser(); halo?.manual?.(true); changed();
      }
    } else if (params.action === 'release') {
      if (control && control.who !== who) throw plain('电脑不在你手上。');
      if (control) releaseControl(false);
    } else throw plain('action 要写 take 或 release');
    return state(who);
  }

  async function input(params, {who}) {
    check();
    if (expireControl() || !control || control.who !== who) throw plain('请先接管电脑。');
    if(halo?.taken)throw plain('电脑已由本机用户接管。');
    const step = parseInput(params);
    const owner=control;
    if(owner.inFlight)throw plain('上一步手动操作正在进行，请等待确认。');
    owner.seen = now(); owner.used = owner.inFlight = true;
    try{
      await worker.run({op:'input',...step});
      if(control!==owner||expireControl())throw plain('接管状态已改变，操作结果未确认，请重新查看。');
      return {ok:true};
    }finally{owner.inFlight=false;}
  }

  // 碧琪要动电脑或内置浏览器时先过这里。返回要拦下的理由，或 undefined 放行。
  async function gate(tool, params = {}, session = '', callId='') {
    if (inputCommand(tool,params)) return PARALLEL_NOTICE;
    if (!LIVE_TOOLS.has(tool)) {
      // Only a session already showing desktop controls may announce a
      // helper tool. No HUD for an ordinary chat, a browser or another user.
      if (tool && !control && !localPause && heldSessions.has(sessionId(session)) &&
          (!working || (working.ended && working.session===session))) {
        const calls=auxiliaryCalls.get(session)||{ids:new Set(),failed:false};
        calls.ids.add(callId || tool);
        auxiliaryCalls.set(session,calls);
        halo?.activity?.('calling');
      }
      return undefined;
    }
    const started=generation;
    let waited = false;
    while (control) {
      if (expireControl())break;
      waited = true;
      await nextChange(Math.min(30_000, control.seen + silentMs - now() + 1));
    }
    if(started!==generation) return LEFT;
    if (!usesScreen(tool,params)) return undefined;
    if(unattended){
      // A disconnected device cannot implicitly hand control back. Do not
      // consume the warning on a capability probe, or on a queued write.
      if(tool==='computer'&&LOOKING.has(params.action)||desktopRead(tool,params)||
          tool==='app_browser'&&BROWSER_LOOKING.has(params.action))unattended=false;
      else return LEFT;
    }
    if(activeRelay&&activeRelay===working)return '跨软件接力正在进行，请等本次核对结束后再操作。';
    auxiliaryCalls.delete(session);
    if(localPause && tool==='app_browser' && !BROWSER_LOOKING.has(params.action))return pausedReason;
    const desktop=DESKTOP_TOOLS.has(tool);
    if (desktop) {
      if (localPause) { halo?.warm?.(); return pausedReason; }
      if (requiresRead(session) && !hasRead(tool,params,session) && !desktopRead(tool,params) &&
          !(tool==='computer' && LOOKING.has(params.action)) &&
          !(tool==='computer_flow' && (params.do??'run')==='run' && Array.isArray(params.steps) && params.steps.every(s=>s?.op==='windows')))
        return readAgain;
    }
    const action = String(params.action || '');
    const looking = tool === 'computer' ? LOOKING.has(action) : tool === 'app_browser' ? BROWSER_LOOKING.has(action) : false;
    const stale = waited || now() - staleAt < 10 * 60_000;
    staleAt = 0;
    if (stale && !looking) return HANDED_BACK;
    // The phone keys dismiss/expand by since. A new click changes the step, not the window.
    const since = working?.session === session ? working.since : now();
    if(tool==='app_browser'||working?.tool==='app_browser'){browseRevision++;views.clear();}
    working = {tool, session, since, callId, target: targetFrom(tool, params), step: stepSummary(tool, params), epoch:pauseEpoch};
    if(tool==='computer'&&params.action==='window_relay'){
      working.relay=true;
      working.target={kind:'window'};
      relayRevision++;views.clear();
    }
    if (desktop) {
      if(!pair(working.target) && action!=='window_path')halo?.clearPreview?.();
      holdSession(session);
      halo?.activity?.(requiresRead(session) && desktopRead(tool,params)?'refresh':activityFor(tool,params));
      if (requiresRead(session) && desktopRead(tool,params)) {
        // A new failed observation must not leave an older token usable.
        const key=tool==='computer'?pair(params.arguments):'';
        if(key)observations.get(session)?.delete(key);
        else observations.delete(session);
        pendingReads.set(session,{tool,callId,epoch:pauseEpoch,key});
      }
    } else {
      if(!localPause)halo?.clearPreview?.();
      releaseSession(session);
    }
    changed();
    return undefined;
  }
  function usesScreen(tool, params) {
    // Capability checks must not create or tear down a desktop session.
    if (tool === 'computer_flow') return !['flows', 'save_flow', 'delete_flow'].includes(params?.do);
    if (tool === 'computer') return !['list_tools', 'describe_tool', 'get_guide', 'control_profile',...OFFICE_TOOLS].includes(String(params?.action || '').trim());
    return tool === 'app_browser';
  }
  const finished = (tool, session, params, success=true, details, callId='') => {
    if (!LIVE_TOOLS.has(tool)) {
      const calls=auxiliaryCalls.get(session);
      if (!calls?.ids.delete(callId || tool))return;
      if(!success)calls.failed=true;
      if (!calls.ids.size) {
        auxiliaryCalls.delete(session);
        if (!working || (working.ended && working.session===session))
          halo?.activity?.(calls.failed?'blocked':'thinking');
      }
      return;
    }
    const read=pendingReads.get(session);
    if (read && read.tool===tool && read.epoch===pauseEpoch && read.callId===callId && desktopRead(tool,params)) {
      pendingReads.delete(session);
      if (success && !localPause && !control) {
        const seen=observations.get(session) || new Map();
        if (tool==='computer') {
          const key=pair(details?.observed);
          if (key && (!read.key || read.key===key) && (!pair(params.arguments) || pair(params.arguments)===key)) seen.set(key,details.observed);
        } else for (const step of details?.results || []) {
          if ((step.op==='ui'||step.op==='screenshot') && step.ok && pair(step.observed)) seen.set(pair(step.observed),{title:step.window});
        }
        observations.set(session,seen);
      }
    }
    if (!working || working.tool !== tool || !usesScreen(tool, params)) return;
    if (session != null && working.session !== session) return;
    if (working.callId && callId && working.callId!==callId) return;
    if(working.ended!=null)return;
    let review='';
    if (DESKTOP_TOOLS.has(tool)) {
      review=pendingReview(params,details) || (!success?'操作已停止，请先核对':'');
      if(!review&&working.epoch===pauseEpoch&&requiresRead(session)&&!desktopRead(tool,params)&&
          tool==='computer'&&!LOOKING.has(params.action)&&hasRead(tool,params,session))verifiedTurns.add(session);
      halo?.activity?.(review?'blocked':'thinking');
    }
    if(tool==='app_browser'){
      // Only a receipt for this call may bind a newly opened tab. Parallel
      // pages follow the first successful page in request order.
      const page=Array.isArray(details?.pages)?details.pages.find(p=>p?.ok&&p.tabId):null;
      const id=page?.tabId||details?.tabId||details?.activeTabId;
      const tabId=typeof id==='string'&&id?id:working.target.tabId;
      working={...working,ended:now(),target:{kind:'browser',tabId}};
      browseRevision++;views.clear();changed();
      // Keep the same browser surface across thinking and tool gaps until
      // another tool takes the screen, takeover, agent_end or a reset.
      return;
    }
    working = {...working, ended: now(), ...(review?{step:review}:{})};
    if(review)changed();
    const mine = working;
    setTimeout(() => {
      if (working === mine) { working = null; changed(); }
    }, 4000).unref?.();
  };
  const turnEnded = (session = '') => {
    releaseSession(session);
    if(verifiedTurns.delete(session))pendingRefresh.delete(sessionId(session));
    observations.delete(session);
    pendingReads.delete(session);
    if (working?.session === session) { activeRelay=null; working = null; views.clear(); changed(); }
  };
  const reset = () => {
    generation++;
    views.clear();
    activeRelay=null;
    working = control = null;
    unattended=false;staleAt=0;requireRefreshAll=false;verifiedTurns.clear();
    pendingRefresh.clear(); observations.clear(); pendingReads.clear();
    halo?.manual?.(false);
    clearHalo();
    changed();
    worker.stop();
  };
  return {status, frame, control: setControl, input, gate, finished, turnEnded, reset, beginRelay};
}

export function beginWindowRelay(session,callId){
  return globalThis[SLOT]?.beginRelay?.(session,callId);
}

const identity = client => {
  const device = client?.connect?.device?.id, info = client?.connect?.client || {};
  return {who: String(device || client?.connId || 'local'), name: String(info.displayName || info.id || '手机').slice(0, 60)};
};

export function registerLiveScreen(api, {root, pointer, browserShot, allowed, slot = globalThis, interrupt, interruptBrowser, worker, halo = agentHalo, silentMs, prewarmHalo = false} = {}) {
  // 插件会在同一进程里注册多次，接管状态只能有一份。
  const live = slot[SLOT] ||= createLiveScreen({worker: worker || startWorker({root}), pointer, browserShot, allowed, interrupt, interruptBrowser, halo, silentMs});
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
    const reason = await live.gate(String(event?.toolName || ''), event?.params, String(ctx?.sessionKey || event?.sessionKey || ''),event?.toolCallId || ctx?.toolCallId);
    return reason ? {block: true, blockReason: reason} : undefined;
  }, {priority: -90000});
  api.on?.('after_tool_call', (event, ctx) => {
    live.finished(String(event?.toolName || ''), ctx?.sessionKey ?? event?.sessionKey ?? '', event?.params, !event?.error && !event?.result?.isError,event?.result?.details,event?.toolCallId || ctx?.toolCallId);
  });
  api.on?.('agent_end', (event, ctx) => { live.turnEnded(String(ctx?.sessionKey || event?.sessionKey || '')); });
  api.on?.('gateway_stop', () => { live.reset(); if (prewarmHalo) halo?.close?.(); });
  return live;
}
