// 手机同步到电脑的大学课表：只读查询和写入接口，供每日早晚报与电脑端碧琪避开上课时间。
//
//   pinkie.timetable.get  {}
//   pinkie.timetable.set  {timetable: {...} | null}
import {readJson, writeJson} from './phone-store.mjs';

export const TIMETABLE_TOOL = 'school_timetable';
const MAX_BYTES = 512 * 1024;
const DAY_MS = 86_400_000;
const plain = message => Object.assign(new Error(message), {plain: true});

export function parseDate(text) {
  const match = /(\d{4})\D(\d{1,2})\D(\d{1,2})/.exec(String(text || ''));
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return Math.floor(ms / DAY_MS);
}

export function dayText(number) {
  const d = new Date(number * DAY_MS);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 1 is Monday, 7 is Sunday. */
export function weekday(number) {
  return (((number + 3) % 7) + 7) % 7 + 1;
}

export function parseMinutes(text) {
  const match = /^\s*(\d{1,2})[:：](\d{2})/.exec(String(text || ''));
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

export function formatClock(mins) {
  const pad = n => String(n).padStart(2, '0');
  return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
}

function localDay(ms) {
  const d = new Date(ms);
  return {
    day: Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS),
    minutes: d.getHours() * 60 + d.getMinutes(),
  };
}

function weekStart(day, firstDay) {
  return day - (firstDay === 7 ? weekday(day) % 7 : weekday(day) - 1);
}

export function weekOf(table, day) {
  const first = parseDate(table?.semesterStart);
  if (first === null) return null;
  const fd = table.firstDay === 7 ? 7 : 1;
  return Math.floor((weekStart(day, fd) - weekStart(first, fd)) / 7) + 1;
}

export function slotsOn(table, day) {
  const seasons = Array.isArray(table?.seasons) ? table.seasons : [];
  const matched = seasons.find(s => {
    const from = parseDate(s?.from), to = parseDate(s?.to);
    return from !== null && to !== null && from <= day && day <= to;
  });
  return Array.isArray(matched?.slots) ? matched.slots : (Array.isArray(table?.slots) ? table.slots : []);
}

function buildLesson(table, course, day, change = null) {
  const slots = slotsOn(table, day);
  const from = change?.from ?? course.from ?? null;
  const to = change?.to ?? course.to ?? null;
  const own = change?.from == null;
  const startMin = parseMinutes((own ? course.start : null) ?? slots.find(s => s.number === from)?.start);
  const endMin = parseMinutes((own ? course.end : null) ?? slots.find(s => s.number === to)?.end);
  return {
    id: `${course.id}@${change?.date || dayText(day)}`,
    name: String(course.name || ''),
    teacher: String(course.teacher || ''),
    room: String(change?.room ?? course.room ?? ''),
    date: dayText(day),
    planned: change?.date || dayText(day),
    start: startMin === null ? '' : formatClock(startMin),
    end: endMin === null ? '' : formatClock(endMin),
    startMin,
    endMin,
    from,
    to,
  };
}

export function lessonsOn(table, day) {
  if (!table || !Array.isArray(table.courses) || !table.courses.length) return [];
  const week = weekOf(table, day);
  if (week === null) return [];
  const text = dayText(day);
  const changes = Array.isArray(table.changes) ? table.changes : [];
  const totalWeeks = Number.isInteger(table.totalWeeks) && table.totalWeeks > 0 ? table.totalWeeks : 20;
  const inTerm = week >= 1 && week <= totalWeeks;
  const changed = new Set(changes.filter(c => c?.date === text).map(c => c.course));
  const wd = weekday(day);
  const planned = inTerm
    ? table.courses.filter(c => c && c.day === wd && (!Array.isArray(c.weeks) || !c.weeks.length || c.weeks.includes(week)) && !changed.has(c.id))
      .map(c => buildLesson(table, c, day))
    : [];
  const moved = changes.filter(c => c?.newDate === text)
    .map(ch => { const c = table.courses.find(item => item?.id === ch.course); return c ? buildLesson(table, c, day, ch) : null; })
    .filter(Boolean);
  return [...planned, ...moved].sort((a, b) => ((a.startMin ?? 1e9) - (b.startMin ?? 1e9)) || a.id.localeCompare(b.id));
}

export function nextLesson(table, nowMs) {
  const {day, minutes} = localDay(nowMs);
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    const found = lessonsOn(table, day + ahead).find(l => {
      const bound = l.endMin ?? l.startMin;
      return ahead > 0 || (bound !== null && bound > minutes);
    });
    if (found) return found;
  }
  return null;
}

function cleanSlot(s) {
  if (!s || typeof s !== 'object' || !Number.isInteger(s.number)) return null;
  return {number: s.number, start: String(s.start || ''), end: String(s.end || '')};
}

function sanitize(raw) {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.courses)) throw plain('课表数据格式不对。');
  if (Buffer.byteLength(JSON.stringify(raw), 'utf8') > MAX_BYTES) throw plain('课表数据太大，无法保存。');
  const totalWeeks = Number.isInteger(raw.totalWeeks) ? Math.min(Math.max(raw.totalWeeks, 1), 60) : 20;
  const firstDay = raw.firstDay === 7 ? 7 : 1;
  const remindBefore = Number.isInteger(raw.remindBefore) ? Math.min(Math.max(raw.remindBefore, 0), 180) : 20;
  const slots = Array.isArray(raw.slots) ? raw.slots.map(cleanSlot).filter(Boolean) : [];
  const seasons = Array.isArray(raw.seasons) ? raw.seasons.filter(s => s && typeof s === 'object').map(s => ({
    from: String(s.from || ''), to: String(s.to || ''), slots: Array.isArray(s.slots) ? s.slots.map(cleanSlot).filter(Boolean) : [],
  })) : [];
  const courses = raw.courses.filter(c => c && typeof c === 'object' && String(c.name || '').trim() && Number.isInteger(c.day) && c.day >= 1 && c.day <= 7).map(c => ({
    id: String(c.id || `${c.name}|${c.day}`),
    name: String(c.name).trim(),
    teacher: String(c.teacher || ''),
    room: String(c.room || ''),
    day: c.day,
    ...(Number.isInteger(c.from) ? {from: c.from} : {}),
    ...(Number.isInteger(c.to) ? {to: c.to} : {}),
    ...(typeof c.start === 'string' ? {start: c.start} : {}),
    ...(typeof c.end === 'string' ? {end: c.end} : {}),
    weeks: Array.isArray(c.weeks) ? c.weeks.filter(w => Number.isInteger(w) && w >= 1 && w <= 60) : [],
    mine: c.mine === true,
  }));
  const changes = Array.isArray(raw.changes) ? raw.changes.filter(ch => ch && typeof ch === 'object' && ch.course && ch.date).map(ch => ({
    course: String(ch.course),
    date: String(ch.date),
    ...(typeof ch.newDate === 'string' ? {newDate: ch.newDate} : {newDate: null}),
    ...(Number.isInteger(ch.from) ? {from: ch.from} : {}),
    ...(Number.isInteger(ch.to) ? {to: ch.to} : {}),
    ...(typeof ch.room === 'string' ? {room: ch.room} : {}),
  })) : [];
  return {
    school: String(raw.school || ''),
    semesterStart: typeof raw.semesterStart === 'string' ? raw.semesterStart : null,
    totalWeeks, firstDay, slots, seasons, courses, changes, remindBefore,
  };
}

export function createTimetable({file, now = Date.now}) {
  const read = () => {
    const raw = readJson(file, null);
    return raw && typeof raw === 'object' ? {timetable: raw.timetable || null, updatedAt: Number(raw.updatedAt || 0)} : {timetable: null, updatedAt: 0};
  };
  const set = (params = {}) => {
    const payload = params && typeof params === 'object' && 'timetable' in params ? params.timetable : params;
    const timetable = sanitize(payload);
    const updatedAt = now();
    writeJson(file, {timetable, updatedAt});
    return {ok: true, updatedAt, courseCount: timetable ? timetable.courses.length : 0};
  };
  const get = () => {
    const {timetable, updatedAt} = read();
    const {day} = localDay(now());
    return {
      timetable, updatedAt,
      week: timetable ? weekOf(timetable, day) : null,
      today: timetable ? lessonsOn(timetable, day) : [],
      tomorrow: timetable ? lessonsOn(timetable, day + 1) : [],
      next: timetable ? nextLesson(timetable, now()) : null,
    };
  };
  const forDate = dateStr => {
    const day = parseDate(dateStr);
    if (day === null) throw plain('日期格式不对，请用 YYYY-MM-DD。');
    const {timetable} = read();
    return {date: dayText(day), week: timetable ? weekOf(timetable, day) : null, lessons: timetable ? lessonsOn(timetable, day) : []};
  };
  const forWeek = () => {
    const {timetable} = read();
    const {day} = localDay(now());
    if (!timetable) return {week: null, days: []};
    const start = weekStart(day, timetable.firstDay === 7 ? 7 : 1);
    return {week: weekOf(timetable, day), days: Array.from({length: 7}, (_, i) => ({date: dayText(start + i), lessons: lessonsOn(timetable, start + i)}))};
  };
  const briefingInfo = (slot, ms = now()) => {
    const {timetable} = read();
    if (!timetable || !timetable.courses.length) return null;
    const {day} = localDay(ms);
    const target = slot === 'evening' ? day + 1 : day;
    return {label: slot === 'evening' ? '明天' : '今天', date: dayText(target), week: weekOf(timetable, target), lessons: lessonsOn(timetable, target)};
  };
  return {get, set, forDate, forWeek, briefingInfo};
}

export function createTimetableTool(timetable) {
  return {
    name: TIMETABLE_TOOL, label: '大学课表',
    description: '查看从手机同步过来的大学课表（今天、明天、指定日期、本周或下一节课的时间和教室），安排日程或提醒时用来避开上课时间。',
    parameters: {type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: {type: 'string', enum: ['today', 'tomorrow', 'next', 'date', 'week']},
      date: {type: 'string', description: 'action 为 date 时的日期，如 2027-03-01'},
    }},
    async execute(_id, params = {}) {
      try {
        const cur = timetable.get();
        if (!cur.timetable) return {content: [{type: 'text', text: '手机还没有同步课表过来。'}], details: {empty: true}, isError: false};
        const out = params.action === 'today' ? {week: cur.week, lessons: cur.today}
          : params.action === 'tomorrow' ? {week: cur.week, lessons: cur.tomorrow}
          : params.action === 'next' ? {week: cur.week, next: cur.next}
          : params.action === 'week' ? timetable.forWeek()
          : params.action === 'date' ? timetable.forDate(params.date)
          : {week: cur.week, today: cur.today, next: cur.next};
        return {content: [{type: 'text', text: JSON.stringify(out)}], details: {action: params.action, result: out}, isError: false};
      } catch (error) {
        return {content: [{type: 'text', text: error?.plain ? error.message : '查课表失败，请重试。'}], details: {error: true}, isError: true};
      }
    },
  };
}
