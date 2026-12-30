// 待办：说一句话或发张通知截图就记下作业、考试、缴费，到点提醒到手机，记错能撤销。
//
//   pinkie.todos.list    {done?: true}                                未完成的按时间排；done 时另带最近做完的
//   pinkie.todos.add     {title, due?, note?, remind?}                due：2027-03-01 或 2027-03-01 18:00（电脑本地时间）
//   pinkie.todos.change  {id, action: done|reopen|edit|remove, …}     每次改动都回 receipt
//   pinkie.todos.undo    {receipt}                                    之后又改过的不覆盖
//
// 提醒走「告诉你一声」卡片：经服务器的那条只说有事，内容由手机直接向这台电脑取。
import crypto from 'node:crypto';
import {readJson, writeJson} from './phone-store.mjs';

export const TODO_TOOL = 'phone_todo';
const TICK_MS = 60_000, MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const MAX_OPEN = 300, KEEP_DONE = 100, KEEP_RECEIPTS = 30, MAX_REMIND = 3, STALE_MS = 7 * DAY;
const plain = message => Object.assign(new Error(message), {plain: true});
const text = (value, max) => String(value ?? '').replace(/\p{Cc}/gu, ' ').trim().slice(0, max);
const pad = value => String(value).padStart(2, '0');

export function parseWhen(value) {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(String(value ?? '').trim());
  if (!match) throw plain('时间要写成 2027-03-01 或 2027-03-01 18:00。');
  const [year, month, day, hour, minute] = match.slice(1).map(Number), timed = match[4] !== undefined;
  const at = new Date(year, month - 1, day, timed ? hour : 23, timed ? minute : 59);
  if (at.getMonth() !== month - 1 || at.getDate() !== day || timed && (hour > 23 || minute > 59)) throw plain('没有这个日期或时间。');
  return {at: at.getTime(), timed};
}

export function showWhen(at, timed, now) {
  const date = new Date(at), midnight = ms => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  const days = Math.round((midnight(at) - midnight(now)) / DAY);
  const day = {'-1': '昨天', 0: '今天', 1: '明天', 2: '后天'}[days] || `${date.getMonth() + 1}月${date.getDate()}日`;
  return timed ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}` : day;
}

// 没说什么时候提醒时：有钟点的提前一天和提前两小时；只有日期的前一晚八点和当天早上九点。已经过去的不排。
function defaultReminders(due, timed, now) {
  const day = new Date(due), clock = (offset, hour) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset, hour).getTime();
  const planned = (timed ? [due - DAY, due - 2 * HOUR] : [clock(-1, 20), clock(0, 9)]).filter(at => at > now);
  // 马上就到的事：两个点都过了，也要在截止前响一次。
  if (!planned.length && due - now > 10 * MINUTE) planned.push(now + Math.floor((due - now) / 2));
  return planned;
}

export function createTodos({file, remind = () => {}, now = Date.now}) {
  let started = false, timer = null;
  const read = () => {
    const raw = readJson(file, {});
    return {items: Array.isArray(raw?.items) ? raw.items : [], receipts: Array.isArray(raw?.receipts) ? raw.receipts : []};
  };
  const write = ({items, receipts}) => {
    const open = items.filter(item => !item.doneAt), done = items.filter(item => item.doneAt).sort((a, b) => b.doneAt - a.doneAt);
    writeJson(file, {items: [...open, ...done.slice(0, KEEP_DONE)], receipts: receipts.slice(-KEEP_RECEIPTS)});
    syncTimer(open);
  };
  const show = item => ({id: item.id, title: item.title, note: item.note, due: item.due, timed: item.timed, remind: item.remind.map(row => row.at), doneAt: item.doneAt,
    when: item.due ? showWhen(item.due, item.timed, now()) : '', overdue: !item.doneAt && Boolean(item.due) && item.due < now()});

  function schedule(params, due, timed) {
    if (params.remind === undefined) return due ? defaultReminders(due, timed, now()) : [];
    if (!Array.isArray(params.remind) || params.remind.length > MAX_REMIND) throw plain(`最多提醒 ${MAX_REMIND} 次。`);
    const planned = params.remind.map(value => parseWhen(value)).map(({at, timed: exact}) => { if (!exact) throw plain('提醒要写清几点，例如 2027-03-01 09:00。'); return at; });
    if (planned.some(at => at <= now())) throw plain('提醒时间已经过了，请换一个。');
    return [...new Set(planned)].sort((a, b) => a - b);
  }
  const reminders = planned => planned.map(at => ({at, sent: false}));

  // before 为空是新增，after 为空是删除。rev 用来判断撤销时这条有没有又被改过。
  function commit(state, before, after, action) {
    const receipt = {id: crypto.randomUUID(), item: (after || before).id, before, rev: after?.rev ?? '', at: now()};
    const items = state.items.filter(item => item.id !== receipt.item);
    write({items: after ? [...items, after] : items, receipts: [...state.receipts, receipt]});
    return {item: show(after || before), action, receipt: receipt.id};
  }
  const stamp = item => ({...item, rev: crypto.randomUUID()});

  function add(params = {}, session = '') {
    const title = text(params.title, 80);
    if (!title) throw plain('要写清是什么事。');
    const {at: due, timed} = params.due ? parseWhen(params.due) : {at: 0, timed: false};
    if (due && due <= now()) throw plain('截止时间已经过了，请先核对年份和日期。');
    const state = read(), same = state.items.find(item => !item.doneAt && item.title === title && item.due === due);
    if (same) return {item: show(same), action: 'exists', receipt: ''};
    if (state.items.filter(item => !item.doneAt).length >= MAX_OPEN) throw plain('待办太多了，先清掉一些。');
    return commit(state, null, stamp({id: crypto.randomUUID(), title, note: text(params.note, 500), due, timed, remind: reminders(schedule(params, due, timed)), doneAt: 0, createdAt: now(), session}), 'add');
  }

  function change(params = {}) {
    const state = read(), before = state.items.find(item => item.id === String(params.id || ''));
    if (!before) throw plain('没有找到这条待办，请先刷新。');
    switch (params.action) {
      case 'done': return before.doneAt ? {item: show(before), action: 'done', receipt: ''} : commit(state, before, stamp({...before, doneAt: now()}), 'done');
      case 'reopen': return before.doneAt ? commit(state, before, stamp({...before, doneAt: 0}), 'reopen') : {item: show(before), action: 'reopen', receipt: ''};
      case 'remove': return commit(state, before, null, 'remove');
      case 'edit': {
        const title = params.title === undefined ? before.title : text(params.title, 80);
        if (!title) throw plain('要写清是什么事。');
        const moved = params.due !== undefined;
        const {at: due, timed} = !moved ? {at: before.due, timed: before.timed} : params.due ? parseWhen(params.due) : {at: 0, timed: false};
        if (moved && due && due <= now()) throw plain('截止时间已经过了，请先核对年份和日期。');
        const remindRows = moved || params.remind !== undefined ? reminders(schedule(params, due, timed)) : before.remind;
        return commit(state, before, stamp({...before, title, note: params.note === undefined ? before.note : text(params.note, 500), due, timed, remind: remindRows}), 'edit');
      }
      default: throw plain('action 不对');
    }
  }

  function undo(params = {}) {
    const state = read(), receipt = state.receipts.find(row => row.id === String(params.receipt || ''));
    if (!receipt) throw plain('这一步已经撤销过，或者太久了。');
    const current = state.items.find(item => item.id === receipt.item);
    if ((current?.rev ?? '') !== receipt.rev) throw plain('这条后来又改过，没有撤销。');
    const items = state.items.filter(item => item.id !== receipt.item);
    write({items: receipt.before ? [...items, receipt.before] : items, receipts: state.receipts.filter(row => row !== receipt)});
    return {item: receipt.before ? show(receipt.before) : null, action: 'undo'};
  }

  function list(params = {}) {
    const {items} = read(), order = (a, b) => (a.due || Infinity) - (b.due || Infinity) || a.createdAt - b.createdAt;
    return {items: items.filter(item => !item.doneAt).sort(order).map(show),
      ...(params.done === true ? {done: items.filter(item => item.doneAt).sort((a, b) => b.doneAt - a.doneAt).slice(0, 30).map(show)} : {})};
  }

  // 到点的合成一张卡。电脑睡过头时醒来补一次；没发出去就留着，下一分钟再试。
  function tick() {
    const state = read(), at = now();
    const ringing = state.items.filter(item => !item.doneAt && item.remind.some(row => !row.sent && row.at <= at));
    if (!ringing.length) return [];
    const fresh = ringing.filter(item => !item.due || at - item.due < STALE_MS).sort((a, b) => (a.due || Infinity) - (b.due || Infinity));
    if (fresh.length) {
      const line = item => `${item.title}${item.due ? `：${showWhen(item.due, item.timed, at)}${item.due < at ? '已经截止' : '截止'}` : ''}${item.note ? `（${item.note}）` : ''}`;
      remind({title: fresh.length === 1 ? fresh[0].title.slice(0, 60) : `${fresh.length} 件事快到时间了`, body: fresh.map(line).join('\n'), session: fresh[0].session});
    }
    const ids = new Set(ringing.map(item => item.id));
    write({...state, items: state.items.map(item => ids.has(item.id) ? {...item, remind: item.remind.map(row => row.at <= at ? {...row, sent: true} : row)} : item)});
    return fresh.map(item => item.id);
  }

  // 早报带今天和已经过期的，晚报带到明天为止的。
  function briefingInfo(slot, ms = now()) {
    const day = new Date(ms), end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + (slot === 'evening' ? 2 : 1)).getTime();
    return list().items.filter(item => item.due && item.due < end).map(({title, when, overdue}) => ({title, when, overdue}));
  }

  function syncTimer(items) {
    if (!started || !items.some(item => item && !item.doneAt && Array.isArray(item.remind) && item.remind.some(row => row && !row.sent))) {
      clearInterval(timer);
      timer = null;
    } else if (!timer) {
      timer = setInterval(() => { try { tick(); } catch { /* 下一分钟再试 */ } }, TICK_MS);
      timer.unref?.();
    }
  }
  function start() { started = true; syncTimer(read().items); }
  function stop() { started = false; clearInterval(timer); timer = null; }
  return {list, add, change, undo, tick, briefingInfo, start, stop};
}

export function createTodoTool(todos, session, now = Date.now) {
  return {
    name: TODO_TOOL, label: '待办',
    description: '记下用户要做的事并按时提醒到他手机上：作业、考试、缴费、取件、报名截止。用户说「记一下」「提醒我」，或发来通知、截图要你记时用；从截图里读出的日期先和当前年份、星期核对，看不清就问，不要猜。'
      + 'add 记一条（一件事一条），list 查看，done 做完，edit 改，remove 删，undo 撤销刚才那一步。默认提前提醒，用户指定了时间才写 remind。工具报失败就如实说没记上。',
    parameters: {type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: {type: 'string', enum: ['add', 'list', 'done', 'reopen', 'edit', 'remove', 'undo']},
      id: {type: 'string', description: 'list 里的编号'},
      title: {type: 'string', description: '一句话，例如「交高数作业」'},
      due: {type: 'string', description: '截止时间 2027-03-01 18:00；只知道哪天就写 2027-03-01；没有就不写'},
      note: {type: 'string', description: '地点、要带的东西、提交方式'},
      remind: {type: 'array', maxItems: MAX_REMIND, items: {type: 'string'}, description: '指定提醒时间，例如 2027-03-01 09:00；空数组表示不提醒'},
      receipt: {type: 'string', description: 'undo 时填上一步返回的 receipt'},
    }},
    async execute(_id, params = {}) {
      try {
        const {action, ...rest} = params;
        const out = action === 'list' ? todos.list({done: true}) : action === 'add' ? todos.add(rest, session) : action === 'undo' ? todos.undo(rest) : todos.change(params);
        const clock = new Date(now());
        return {content: [{type: 'text', text: JSON.stringify({now: `${clock.getFullYear()}-${pad(clock.getMonth() + 1)}-${pad(clock.getDate())} ${pad(clock.getHours())}:${pad(clock.getMinutes())}`, ...out})}], details: {action, result: out}, isError: false};
      } catch (error) {
        return {content: [{type: 'text', text: error?.plain ? error.message : '待办没有保存成功，请重试。'}], details: {error: true}, isError: true};
      }
    },
  };
}
