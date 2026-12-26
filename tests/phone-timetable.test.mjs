import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createBriefing} from '../services/mode-architecture/phone-briefing.mjs';
import {createTimetable, createTimetableTool, lessonsOn, nextLesson, parseDate, weekOf} from '../services/mode-architecture/phone-timetable.mjs';
import {registerPhoneWork} from '../services/mode-architecture/phone-work.mjs';

const localMs = (y, m, d, h = 8, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).getTime();

const SAMPLE = {
  school: '柳州职业技术大学',
  semesterStart: '2027-03-01',
  totalWeeks: 16,
  firstDay: 1,
  slots: [
    {number: 1, start: '08:00', end: '08:45'},
    {number: 2, start: '08:55', end: '09:40'},
    {number: 3, start: '10:00', end: '10:45'},
    {number: 4, start: '10:55', end: '11:40'},
  ],
  seasons: [{
    from: '2027-05-01', to: '2027-09-30',
    slots: [{number: 1, start: '07:30', end: '08:15'}, {number: 2, start: '08:25', end: '09:10'}],
  }],
  courses: [
    {id: 'math', name: '高等数学', teacher: '张伟', room: '教三-201', day: 1, from: 1, to: 2, weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]},
    {id: 'lab', name: '物理实验', teacher: '李敏', room: '实验楼5', day: 2, start: '18:30', end: '20:55', weeks: [2]},
    {id: 'eng', name: '大学英语', teacher: '王芳', room: '外语楼302', day: 2, from: 3, to: 4, weeks: [1, 2]},
  ],
  changes: [
    {course: 'math', date: '2027-03-08', newDate: null},
    {course: 'eng', date: '2027-03-09', newDate: '2027-03-10', from: 1, to: 2, room: '教一-105'},
  ],
  remindBefore: 20,
};

function dir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-timetable-'));
  t.after(() => fs.rmSync(d, {recursive: true, force: true}));
  return d;
}

test('timetable: week math, seasons, custom times, day-off and moved classes match phone rules', () => {
  assert.equal(weekOf(SAMPLE, parseDate('2027-03-01')), 1);
  assert.equal(weekOf(SAMPLE, parseDate('2027-03-08')), 2);
  assert.equal(weekOf({...SAMPLE, semesterStart: '2027-02-28', firstDay: 7}, parseDate('2027-03-07')), 2);

  const mon1 = lessonsOn(SAMPLE, parseDate('2027-03-01'));
  assert.deepEqual(mon1.map(l => [l.name, l.start, l.end, l.room]), [['高等数学', '08:00', '09:40', '教三-201']]);

  // Day off on 2027-03-08; moved class on 2027-03-10; custom-time lab on 2027-03-09.
  assert.deepEqual(lessonsOn(SAMPLE, parseDate('2027-03-08')), []);
  assert.deepEqual(lessonsOn(SAMPLE, parseDate('2027-03-09')).map(l => [l.name, l.start, l.room]), [['物理实验', '18:30', '实验楼5']]);
  assert.deepEqual(lessonsOn(SAMPLE, parseDate('2027-03-10')).map(l => [l.name, l.start, l.room]), [['大学英语', '08:00', '教一-105']]);

  // Summer season overrides section times.
  const may = lessonsOn(SAMPLE, parseDate('2027-05-03'));
  assert.equal(may[0].start, '07:30');

  assert.equal(nextLesson(SAMPLE, localMs(2027, 3, 1, 8, 30))?.name, '高等数学');
  assert.equal(nextLesson(SAMPLE, localMs(2027, 3, 1, 10, 0))?.name, '大学英语');
});

test('timetable: persists via set/get, rejects bad payloads, and feeds morning/evening briefings', async t => {
  const file = path.join(dir(t), 'timetable.json');
  let clock = localMs(2027, 3, 1, 8, 30);
  const make = () => createTimetable({file, now: () => clock});

  const tt = make();
  assert.equal(tt.get().timetable, null);
  assert.equal(tt.briefingInfo('morning', clock), null);
  assert.throws(() => tt.set({timetable: 'bad'}), {plain: true});

  const saved = tt.set({timetable: SAMPLE});
  assert.equal(saved.ok, true);
  assert.equal(saved.courseCount, 3);
  assert.equal(make().get().today.length, 1);
  assert.equal(make().get().today[0].room, '教三-201');

  const sent = [];
  const briefing = createBriefing({
    file: path.join(dir(t), 'briefing.json'),
    now: () => clock,
    send: async item => { sent.push(item); },
    snapshot: (_session, slot) => ({waitingCards: [], watches: [], classes: tt.briefingInfo(slot, clock)}),
  });
  await briefing.run({slot: 'morning'});
  assert.match(sent[0].message, /今天的课（1 节）：08:00 高等数学（教三-201）/);
  await briefing.run({slot: 'evening'});
  assert.match(sent[1].message, /明天的课（1 节）：10:00 大学英语（外语楼302）/);

  // Tool returns today / tomorrow / next / date / week cleanly.
  const tool = createTimetableTool(tt);
  const res = await tool.execute('1', {action: 'date', date: '2027-03-10'});
  assert.equal(res.isError, false);
  assert.match(res.content[0].text, /教一-105/);
  const wk = await tool.execute('2', {action: 'week'});
  assert.equal(wk.isError, false);
  assert.equal(JSON.parse(wk.content[0].text).days.length, 7);
});

test('timetable: wired through registerPhoneWork RPCs and phone-gated tool', async t => {
  const d = dir(t), methods = new Map(), tools = new Map();
  let enabled = false;
  const api = {
    registerGatewayMethod: (name, fn, opts) => methods.set(name, {fn, ...opts}),
    registerTool: (factory, {name}) => tools.set(name, factory),
    on: () => {},
  };
  const work = registerPhoneWork(api, {
    phone: {status: () => ({enabled}), notify: async () => {}},
    stateDir: d, sharedDir: d,
    access: {rpc: async () => ({}), entry: () => null},
    slot: {},
  });
  let reply;
  const call = (name, params) => methods.get(name).fn({params, respond: (...args) => { reply = args; }});
  await call('pinkie.timetable.set', {timetable: SAMPLE});
  assert.equal(reply[0], true);
  assert.equal(reply[1].courseCount, 3);
  await call('pinkie.timetable.get', {});
  assert.equal(reply[0], true);
  assert.equal(reply[1].timetable.school, '柳州职业技术大学');

  // The real gateway rejects undeclared tools before their session gate runs.
  const manifest = new URL('../services/mode-architecture/openclaw.plugin.json', import.meta.url);
  const declared = JSON.parse(fs.readFileSync(manifest, 'utf8')).contracts.tools;
  for (const name of tools.keys()) assert.ok(declared.includes(name), 'Missing tool contract: ' + name);
  assert.equal(tools.get('school_timetable')({sessionKey: 'agent:main:main'}), null);
  enabled = true;
  assert.ok(tools.get('school_timetable')({sessionKey: 'agent:main:main'}));
  assert.equal(tools.get('school_timetable')({sessionKey: 'agent:metre:main'}), null);
  work.stop();
});
