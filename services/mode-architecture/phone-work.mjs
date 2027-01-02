// 用户不在电脑前时碧琪照样能干活：确认卡、盯着变化、电脑不自动睡眠。
import path from 'node:path';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import {ASK_USER_TOOL, normalizeAskParams} from './ask.mjs';
import {createBriefing, createBriefingTool, BRIEFING_TOOL, isBriefingRun} from './phone-briefing.mjs';
import {createTimetable, createTimetableTool, TIMETABLE_TOOL} from './phone-timetable.mjs';
import {createCards, createCardTool, CARD_TOOL} from './phone-cards.mjs';
import {connectPhoneTasks} from './phone-meter.mjs';
import {createPhoneMemory, hasLiteProfile, litePhoneContext} from './phone-memory.mjs';
import {createTodos, createTodoTool, TODO_TOOL} from './phone-todos.mjs';
import {createRooms, createRoomTool, isMainChat, isRoomRun, ROOM_TOOL} from './phone-rooms.mjs';
import {listPhonePlaybooks} from './phone-playbooks.mjs';
import {createWatches, createWatchTool, WATCH_TOOL} from './watch-changes.mjs';
import {createRunLedger} from './run-ledger.mjs';
import {writeJson} from './phone-store.mjs';
import {startWorker} from './live-screen.mjs';
import {isInternalExecutionSession} from './mode-constants.mjs';

const SLOT = Symbol.for('pinkie.phoneWork');
const RESUME_AFTER_MS = 20_000, AWAKE_EVERY_MS = 60_000, AWAKE_FOR_MS = 180_000;

// 手机连接开着或正盯着东西时，电脑不自动睡眠；屏幕照常关。
// Mac 用系统自带的 caffeinate；Windows 的请求要由 App 发，这里只留一个会过期的记号，网关没了就自动失效。
export function createStayAwake({file, wanted, platform = process.platform, spawnImpl = spawn, now = Date.now}) {
  let timer = null, child = null, marked = false;
  function sync() {
    const on = wanted();
    if (platform === 'win32') {
      try {
        if (on) { writeJson(file, {until: now() + AWAKE_FOR_MS}); marked = true; }
        else if (marked) { fs.rmSync(file, {force: true}); marked = false; }
      } catch { /* 写不了就按系统原来的设置睡眠 */ }
    } else if (platform === 'darwin') {
      if (on && !child) { const made = child = spawnImpl('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], {stdio: 'ignore'}); const gone = () => { if (child === made) child = null; }; made.on('exit', gone); made.on('error', gone); }
      if (!on && child) { child.kill(); child = null; }
    }
  }
  return {
    sync,
    start() { if (timer) return; sync(); timer = setInterval(sync, AWAKE_EVERY_MS); timer.unref?.(); },
    stop() { clearInterval(timer); timer = null; child?.kill(); child = null; if (marked) { fs.rmSync(file, {force: true}); marked = false; } },
  };
}

// 内核和插件自己弹的授权（不经碧琪写卡片）也排进手机的卡片里，点了就直接回给内核。
const APPROVAL = 'approval:';
// 内核只让发起的那个连接或管理员看见、处理一张授权；不带 admin 时列表永远是空的。手机那边的权限由下面两个接口的 scope 把关。
const ADMIN = {admin: true};
export function withApprovals(cards, rpc, fileManager) {
  const fileCards = () => (fileManager?.pendingFileCards() || []).map(c => ({
    id: 'file:' + c.id, kind: 'confirm', title: c.actionName, body: c.targetTitle, details: [],
    editable: false, action: c.action === 'transfer' ? '确认' : '选择', session: c.target, at: c.createdAt, state: 'waiting'
  }));
  const waiting = async () => {
    const rows = await rpc('plugin.approval.list', {}, ADMIN).catch(() => []);
    return (Array.isArray(rows) ? rows : []).filter(row => row?.id && row.request?.title).map(row => ({id: APPROVAL + row.id, kind: 'confirm', title: String(row.request.title).slice(0, 60),
      body: String(row.request.description || row.request.title).slice(0, 20_000), details: [], editable: false, action: '允许', session: String(row.request.sessionKey || ''), at: row.createdAtMs || 0, state: 'waiting'}));
  };
  return {
    list: async () => { const {cards: own} = cards.list(); return {cards: [...fileCards(), ...await waiting(), ...own]}; },
    decide: async params => {
      const id = String(params?.id || '');
      if (id.startsWith('file:')) {
        const item = fileCards().find(c => c.id === id);
        if (!item || !['approve','reject'].includes(params.decision) || params.body && params.body !== item.body)
          throw Object.assign(new Error('文件确认已失效或内容改变，请重新核对。'), {plain:true});
        const approve = params.decision === 'approve';
        const {card} = await fileManager.confirm(item.session, id.slice(5), approve ? 'run' : 'dismiss');
        if (card.state !== (approve ? 'done' : 'dismissed')) throw Object.assign(new Error('这张卡已处理或过期。'), {plain:true});
        return {card: {...item,state:params.decision}};
      }
      if (!id.startsWith(APPROVAL)) return cards.decide(params);
      if (!['approve', 'reject'].includes(params.decision)) throw Object.assign(new Error('decision 不对'), {plain: true});
      await rpc('plugin.approval.resolve', {id: id.slice(APPROVAL.length), decision: params.decision === 'approve' ? 'allow-once' : 'deny'}, ADMIN);
      return {card: {id, state: params.decision}};
    },
  };
}

export function registerPhoneWork(api, {phone, stateDir, sharedDir, memoryOwner, driverRoot, access, trusted = () => false, isBusy = () => false, platform = process.platform, slot = globalThis, worker} = {}) {
  connectPhoneTasks(sharedDir, stateDir, memoryOwner);
  // 插件会在同一进程里注册多次，计时器和卡片只能有一份。
  const work = slot[SLOT] ||= (() => {
    const send = ({session, key, message}) => access.rpc('chat.send', {sessionKey: session, message, deliver: false, idempotencyKey: key});
    let eyes = null;
    const cards = createCards({file: path.join(stateDir, 'pinkie-cards.json'), send, notify: event => phone.notify(event)});
    const watches = createWatches({file: path.join(stateDir, 'pinkie-watches.json'), send, isBusy,
      // 单独一个子进程：碧琪正在连做多步时，看一眼不能排队，更不能超时把它那串动作停掉。
      probe: async target => {
        if (!worker && !driverRoot) throw Object.assign(new Error('这台电脑缺少画面组件，盯不了窗口；可以盯系统通知。'), {plain: true});
        return (eyes ||= worker || startWorker({root: driverRoot, idleMs: 120_000})).run({op: 'probe', ...target});
      }});
    const awake = createStayAwake({file: path.join(sharedDir, 'stay-awake.json'), platform, wanted: () => phone.status().enabled || watches.active > 0});
    const ledger = createRunLedger({file: path.join(stateDir, 'pinkie-runs.json'), send, entry: key => access.entry(key), log: text => api.logger?.info?.(`[resume] ${text}`)});
    const timetable = createTimetable({file: path.join(stateDir, 'pinkie-timetable.json')});
    const remindTodo = ({title, body, session}) => cards.create({kind: 'notice', title, body}, session || 'agent:main:main');
    const todos = createTodos({file: path.join(stateDir, 'pinkie-todos.json'), remind: remindTodo});
    const rooms = createRooms({file: path.join(stateDir, 'pinkie-rooms.json'), rpc: (...args) => access.rpc(...args),
      waiting: async () => (await withApprovals(cards, (...args) => access.rpc(...args), access.fileManager).list()).cards.filter(card => card.state === 'waiting' && card.kind !== 'notice').map(card => card.session)});
    const phoneMemory = createPhoneMemory({file: path.join(stateDir, 'pinkie-phone-memory.json'), owner: memoryOwner});
    const briefing = createBriefing({file: path.join(stateDir, 'pinkie-briefing.json'), send, notify: event => phone.notify(event), isBusy,
      snapshot: (session, slot) => ({waitingCards: cards.list().cards.filter(card => card.state === 'waiting'), watches: watches.list(session), classes: timetable.briefingInfo(slot), todos: todos.briefingInfo(slot)})});
    return {cards, watches, awake, ledger, briefing, timetable, todos, remindTodo, rooms, phoneMemory, stop() { watches.stop(); awake.stop(); briefing.stop(); todos.stop(); eyes?.stop(); eyes = null; }};
  })();
  const fileManager = access?.fileManager;
  const {cards, watches, awake, ledger, briefing, timetable, todos, rooms, phoneMemory} = work, shown = withApprovals(cards, (...args) => access.rpc(...args), fileManager);
  if (fileManager) fileManager.notifyFileCard = session => {
    try { Promise.resolve(phone.notify({kind:'approval', title:'有文件需要确认', session})).catch(()=>{}); } catch {}
  };
  for (const [name, scope, run] of [['list', 'operator.read', shown.list], ['decide', 'operator.approvals', shown.decide]]) {
    api.registerGatewayMethod(`pinkie.cards.${name}`, async ({params, respond}) => {
      try { respond(true, await run(params || {})); }
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '没有送到，请再点一次。'}); }
    }, {scope});
  }
  for (const [name, scope, run] of [['status', 'operator.read', briefing.status], ['set', 'operator.approvals', briefing.set], ['run', 'operator.approvals', briefing.run]]) {
    api.registerGatewayMethod(`pinkie.briefing.${name}`, async ({params, respond}) => {
      try { respond(true, await run(params || {})); }
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '早晚报没有处理成功，请重试。'}); }
    }, {scope});
  }
  for (const [name, scope, run] of [['get', 'operator.read', timetable.get], ['set', 'operator.approvals', timetable.set]]) {
    api.registerGatewayMethod(`pinkie.timetable.${name}`, async ({params, respond}) => {
      try { respond(true, await run(params || {})); }
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '课表没有处理成功，请重试。'}); }
    }, {scope});
  }
  const linkEnabled = () => {
    try { return phone.status().enabled === true; }
    catch { return false; } // A restarting service must not break legacy memory.list.
  };
  const lite = hasLiteProfile(api.config);
  if (lite) api.on?.('before_prompt_build', (event,ctx) => litePhoneContext(phoneMemory,event,ctx));
  // The hook is installed at registration. A later disconnect, partial update
  // or rollback must not offer a route without cards, briefings and timetable.
  const canOpenLite = () => lite && typeof phoneMemory.sharedPreferences === 'function' &&
    hasLiteProfile(api.config) && linkEnabled();
  for (const [name, scope, run] of [['list', 'operator.read', todos.list], ['add', 'operator.approvals', params => todos.add(params)], ['change', 'operator.approvals', todos.change], ['undo', 'operator.approvals', todos.undo]]) {
    api.registerGatewayMethod(`pinkie.todos.${name}`, async ({params, respond}) => {
      try { respond(true, await run(params || {})); }
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '待办没有保存成功，请重试。'}); }
    }, {scope});
  }
  for (const [name, scope, run] of [['list', 'operator.read', rooms.list], ['create', 'operator.approvals', rooms.create], ['change', 'operator.approvals', rooms.change]]) {
    api.registerGatewayMethod(`pinkie.rooms.${name}`, async ({params, respond}) => {
      try { respond(true, await run(params || {})); }
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '子聊天没有处理成功，请重试。'}); }
    }, {scope});
  }
  for (const [name, scope, run] of [
    ['list', 'operator.read', params => {
      const result = phoneMemory.list(params);
      // Old computers and installations without the preference bridge must
      // keep the stable existing session. Feature detection never edits it.
      if (params.summaryOnly === true && canOpenLite())
        return {...result, liteSession:'agent:phone:pinkie-phone'};
      return result;
    }],
    ['remember', 'operator.approvals', params => phoneMemory.remember({...params, source: 'phone-ui'})],
    ['forget', 'operator.approvals', params => phoneMemory.forget(params)],
    ['clear', 'operator.approvals', params => phoneMemory.clear(params)],
  ]) {
    api.registerGatewayMethod(`pinkie.phone.memory.${name}`, async ({params, respond}) => {
      try { respond(true, await run(params || {})); }
      catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '手机记忆没有处理成功，请重试。'}); }
    }, {scope});
  }
  api.registerGatewayMethod('pinkie.phone.playbooks.list', async ({respond}) => {
    try { respond(true, listPhonePlaybooks({platform})); }
    catch (error) { respond(false, undefined, {code: 'INVALID_REQUEST', message: error?.plain ? error.message : '操作流程暂时读不到，请重试。'}); }
  }, {scope: 'operator.read'});
  const own = ctx => { const key = String(ctx?.sessionKey || ''); return key && !key.startsWith('agent:metre:') && !isInternalExecutionSession(key) ? key : ''; };
  const userSession = ctx => { const key = String(ctx?.sessionKey || ''); return key && !isInternalExecutionSession(key) ? key : ''; };
  api.registerTool?.(ctx => (own(ctx) && linkEnabled() ? createCardTool(cards, own(ctx), trusted) : null), {name: CARD_TOOL});
  api.registerTool?.(ctx => (own(ctx) && linkEnabled() ? createBriefingTool(briefing, own(ctx)) : null), {name: BRIEFING_TOOL});
  api.registerTool?.(ctx => (own(ctx) && linkEnabled() ? createTimetableTool(timetable) : null), {name: TIMETABLE_TOOL});
  api.registerTool?.(ctx => (own(ctx) && linkEnabled() ? createTodoTool(todos, own(ctx)) : null), {name: TODO_TOOL});
  // 只有主对话能派活，子聊天之间不互相派，免得绕圈。
  api.registerTool?.(ctx => (isMainChat(own(ctx)) && linkEnabled() ? createRoomTool(rooms) : null), {name: ROOM_TOOL});
  api.on?.('before_prompt_build', async (_event, ctx) => {
    if (!isMainChat(own(ctx)) || !linkEnabled() || ['memory', 'heartbeat', 'cron'].includes(ctx?.trigger)) return;
    try { const names = await rooms.context(); return names ? {prependContext: names} : undefined; } catch { /* 名单读不到就照常回答 */ }
  });
  api.registerTool?.(ctx => (userSession(ctx) && platform === 'win32' ? createWatchTool(watches, userSession(ctx)) : null), {name: WATCH_TOOL});
  const mine = ctx => { const key = String(ctx?.sessionKey || ''); return key && !isInternalExecutionSession(key) && !/:(?:cron|heartbeat):/.test(key) ? key : ''; };
  // before_agent_run 收到的是拼了 prependContext / appendContext 的模型 prompt；
  // 先在 before_prompt_build 记下干净的用户原话，免得续跑把工作台/清单/长期记忆回灌进用户消息。
  const rawPrompts = new Map();
  api.on?.('before_prompt_build', (event, ctx) => {
    const key = mine(ctx);
    if (!key || ['memory', 'heartbeat', 'cron'].includes(ctx?.trigger)) return;
    if (typeof event?.prompt === 'string') rawPrompts.set(key, event.prompt);
  }, {priority: 90000});
  api.on?.('before_agent_run', (event, ctx) => {
    const key = mine(ctx);
    if (!key) return;
    const rawPrompt = rawPrompts.get(key);
    rawPrompts.delete(key);
    const runId = event?.runId || ctx?.runId;
    const automated = isWatchRun({runId}) || isBriefingRun({runId}) || isRoomRun({runId}) || /^pinkie-session-wake-/.test(String(runId || '')) || ['memory', 'heartbeat', 'cron'].includes(ctx?.trigger);
    if (!automated) ledger.began(key, rawPrompt ?? event?.prompt);
    rooms.began(key, runId);
  }, {priority: -90000});
  api.on?.('agent_end', (event, ctx) => { const key = mine(ctx); if (key) { rawPrompts.delete(key); ledger.ended(key); rooms.ended(key, event, event?.runId || ctx?.runId); } });
  api.on?.('after_tool_call', (event, ctx) => {
    const key = String(ctx?.sessionKey || event?.sessionKey || '');
    if (!key || (event?.toolName || event?.name) !== ASK_USER_TOOL || event.error || event.isError || event.result?.isError || isInternalExecutionSession(key) || !phone.status().enabled) return;
    try { cards.ask(normalizeAskParams(event.params), key, String(event.toolCallId || ctx?.toolCallId || '')); } catch { /* 电脑上的提问卡照常在 */ }
  });
  // 盯变化、早晚报、子任务汇报、定时任务叫醒的一轮不算用户回答。
  api.on?.('before_agent_run', (event, ctx) => {
    const key = mine(ctx);
    const runId = event?.runId || ctx?.runId;
    if (key && !isWatchRun({runId}) && !isBriefingRun({runId}) && !isRoomRun({runId}) && !/^pinkie-session-wake-/.test(String(runId || '')) && !['memory', 'heartbeat', 'cron'].includes(ctx?.trigger)) cards.settle(key);
  });
  api.on?.('gateway_start', () => {
    watches.start(); awake.start(); briefing.start(); todos.start();
    if (!work.booted) { work.booted = true; if (ledger.boot()) setTimeout(() => { ledger.resume().catch(() => {}); }, RESUME_AFTER_MS).unref?.(); }
  });
  api.on?.('gateway_stop', () => work.stop());
  return work;
}
// 盯着东西或早晚报时一次次醒来不算「任务做完了」，要不要打扰由对应模块决定。
export const isWatchRun = event => String(event?.runId || '').startsWith('pinkie-watch:') || isBriefingRun(event);
