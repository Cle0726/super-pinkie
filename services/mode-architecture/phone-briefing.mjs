// 每日早晚报：按设定的早晚时间，把待确认卡片、正在盯的动态和今天/昨晚的进展发到主对话，并提醒手机。
//
//   pinkie.briefing.status  {}
//   pinkie.briefing.set     {enabled?, morning?, evening?, session?}
//   pinkie.briefing.run     {slot: 'morning' | 'evening'}
//
// 默认关闭，避免打扰；打开后每天每个时段只发一次。电脑睡眠错过时，2 小时内醒来会补发一次。
import {readJson, writeJson} from './phone-store.mjs';

export const BRIEFING_TOOL = 'daily_briefing';
const TICK_MS = 60_000, CATCH_UP_MIN = 120, DEFAULT_SESSION = 'agent:main:main';
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DEFAULTS = Object.freeze({enabled: false, morning: '08:30', evening: '21:30', session: DEFAULT_SESSION, sent: {}});
const plain = message => Object.assign(new Error(message), {plain: true});

export const isBriefingRun = event => String(event?.runId || '').startsWith('pinkie-briefing:');

function parseClock(value, label) {
  if (value === '' || value === null) return '';
  const text = String(value).trim();
  if (!TIME.test(text)) throw plain(`${label}时间格式不对，请用 08:30 这样的 24 小时制。`);
  return text;
}

function localClock(ms) {
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, '0');
  return {date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, minutes: d.getHours() * 60 + d.getMinutes()};
}

function slotMinutes(clock) {
  const match = TIME.exec(String(clock || ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function createBriefing({file, send, notify = async () => {}, snapshot = () => ({}), isBusy = () => false, now = Date.now}) {
  let started = false, timer = null, running = false;
  const read = () => {
    const raw = readJson(file, {});
    const sent = raw?.sent && typeof raw.sent === 'object' ? {morning: String(raw.sent.morning || ''), evening: String(raw.sent.evening || '')} : {morning: '', evening: ''};
    return {
      enabled: raw?.enabled === true,
      morning: typeof raw?.morning === 'string' ? raw.morning : DEFAULTS.morning,
      evening: typeof raw?.evening === 'string' ? raw.evening : DEFAULTS.evening,
      session: String(raw?.session || '').trim() || DEFAULT_SESSION,
      sent,
    };
  };
  const write = state => writeJson(file, state);
  const status = () => read();

  function set(params = {}) {
    const cur = read();
    const next = {
      ...cur,
      ...(params.enabled !== undefined ? {enabled: (() => { if (typeof params.enabled !== 'boolean') throw plain('enabled 要写 true 或 false'); return params.enabled; })()} : {}),
      ...(params.morning !== undefined ? {morning: parseClock(params.morning, '早报')} : {}),
      ...(params.evening !== undefined ? {evening: parseClock(params.evening, '晚报')} : {}),
      ...(params.session !== undefined ? {session: String(params.session || '').trim() || DEFAULT_SESSION} : {}),
    };
    if (next.enabled && !next.morning && !next.evening) throw plain('早报和晚报至少留一个时间。');
    write(next);
    syncTimer(next.enabled);
    return next;
  }

  function buildPrompt(slot, state) {
    const info = snapshot(state.session, slot) || {};
    const waiting = Array.isArray(info.waitingCards) ? info.waitingCards : [];
    const watches = Array.isArray(info.watches) ? info.watches : [];
    const classes = info.classes && typeof info.classes === 'object' ? info.classes : null;
    const label = slot === 'evening' ? '晚报' : '早报';
    const lines = [
      `【每日${label}】现在是用户设定的${label}时间，请给他写一份简短、好扫读的${label}（几条要点即可，不写客套话）。`,
      waiting.length ? `当前等你确认/回答的卡片（${waiting.length} 条）：${waiting.slice(0, 8).map(c => `「${c.title || c.body?.slice(0, 20) || '待处理'}」`).join('、')}` : '当前没有待处理的确认卡或提问卡。',
      watches.length ? `正在后台盯着的事情（${watches.length} 项）：${watches.slice(0, 8).map(w => `${w.name}（已触发 ${w.wakes || 0} 次）`).join('、')}` : '当前没有在后台盯着的项目。',
    ];
    if (classes) {
      const list = Array.isArray(classes.lessons) ? classes.lessons : [];
      lines.push(list.length
        ? `${classes.label}的课（${list.length} 节）：${list.slice(0, 10).map(l => `${l.start || '时间待定'} ${l.name}${l.room ? `（${l.room}）` : ''}`).join('、')}`
        : `${classes.label}没有课。`);
    }
    const todos = Array.isArray(info.todos) ? info.todos : [];
    if (todos.length) lines.push(`待办（${todos.length} 件）：${todos.slice(0, 10).map(row => `${row.title}（${row.when}${row.overdue ? '，已过截止' : ''}）`).join('、')}`);
    const classNote = classes?.lessons?.length ? (slot === 'evening' ? '（顺带提醒明天的课和第一节教室）' : '（顺带带上今天的课和第一节教室）') : '';
    lines.push(slot === 'evening'
      ? `请汇总：1) 今天做完和推进了什么；2) 还有哪些需要用户拍板或明天接着做${classNote}。`
      : `请汇总：1) 昨晚到今早有没有新动态或待确认项；2) 今天最值得先处理的事${classNote}。`);
    return lines.join('\n');
  }

  async function deliver(slot, {manual = false} = {}) {
    if (slot !== 'morning' && slot !== 'evening') throw plain('slot 要写 morning 或 evening');
    const state = read();
    const {date} = localClock(now());
    const key = manual ? `pinkie-briefing:${date}:${slot}:manual:${now()}` : `pinkie-briefing:${date}:${slot}`;
    await send({session: state.session, key, message: buildPrompt(slot, state)});
    if (!manual) {
      const fresh = read();
      fresh.sent[slot] = date;
      write(fresh);
    }
    // 提醒经中转发出，不带具体内容。连接服务只收 done / approval / failed 三种，早晚报按「做完了」发。
    Promise.resolve(notify({kind: 'done', title: slot === 'evening' ? '晚报到了' : '早报到了', session: state.session})).catch(() => {});
    return {ok: true, slot, date, session: state.session};
  }

  async function tick() {
    if (running) return [];
    running = true;
    const fired = [];
    try {
      const state = read();
      if (!state.enabled) return fired;
      const {date, minutes} = localClock(now());
      for (const slot of ['morning', 'evening']) {
        const target = slotMinutes(state[slot]);
        if (target === null || state.sent[slot] === date) continue;
        const delta = minutes - target;
        if (delta < 0 || delta > CATCH_UP_MIN) continue;
        if (isBusy(state.session)) continue;
        await deliver(slot);
        fired.push(slot);
      }
      return fired;
    } finally { running = false; }
  }

  function syncTimer(enabled) {
    if (!started || !enabled) {
      clearInterval(timer);
      timer = null;
    } else if (!timer) {
      timer = setInterval(() => { tick().catch(() => {}); }, TICK_MS);
      timer.unref?.();
    }
  }
  function start() { started = true; syncTimer(read().enabled); }
  function stop() { started = false; clearInterval(timer); timer = null; }
  return {status, set, run: params => deliver(String(params?.slot || ''), {manual: true}), tick, start, stop};
}

export function createBriefingTool(briefing, session) {
  return {
    name: BRIEFING_TOOL, label: '每日早晚报',
    description: '设置或查看每日早晚报。用户说「每天早上 8 点半给我发早报」「关掉晚报」「现在给我一份早报」时用。action:status 查看，set 修改（enabled、morning、evening 用 24 小时制如 "08:30"，传 "" 关掉该时段），run 立刻发一份（slot:"morning"|"evening"）。',
    parameters: {type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: {type: 'string', enum: ['status', 'set', 'run']},
      enabled: {type: 'boolean'},
      morning: {type: 'string', description: '早报时间如 08:30，空字符串表示关闭早报'},
      evening: {type: 'string', description: '晚报时间如 21:30，空字符串表示关闭晚报'},
      slot: {type: 'string', enum: ['morning', 'evening']},
    }},
    async execute(_id, params = {}) {
      try {
        const out = params.action === 'set' ? briefing.set({...params, ...(session ? {session} : {})})
          : params.action === 'run' ? await briefing.run({slot: params.slot || 'morning'})
          : briefing.status();
        return {content: [{type: 'text', text: JSON.stringify(out)}], details: {action: params.action, result: out}, isError: false};
      } catch (error) {
        return {content: [{type: 'text', text: error?.plain ? error.message : '早晚报设置没有成功，请稍后再试。'}], details: {error: true}, isError: true};
      }
    },
  };
}
