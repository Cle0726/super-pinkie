import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {gameFixture} from './helpers/learning-game-fixture.mjs';
import {PRETCO_B_FORMAT, LINE_RULES} from '../services/mode-architecture/learning-game-content.mjs';
import {isExplainRules} from '../services/mode-architecture/learning-explain-voice.mjs';
import {GRADE_RULES, validSection, gradeObjective, computeRemainingMs} from '../services/mode-architecture/learning-game-exam.mjs';

const ch = i => ({stem: `Q${i} ___ ?`, options: [`w${i}a`, `w${i}b`, `RIGHT${i}`, `w${i}d`], answer: 2});
function item(kind, i) {
  if (kind.startsWith('listen-') && kind !== 'listen-dictation') return {...ch(i), tts: `W: line ${i}? M: answer ${i}.`};
  if (['choice', 'passage-choice', 'translate-choice'].includes(kind)) return ch(i);
  if (kind === 'term-match') return {stem: `术语${i}`, answer: 'C'};
  if (['translate-passage', 'writing'].includes(kind)) return {stem: `TASK ${kind}`, reference: `REFERENCE ${kind}`, rubric: `RUBRIC ${kind}`};
  return {stem: `S${i} ____`, base: kind === 'word-form' ? 'go' : undefined, answer: [`ans${i}`]};
}
const sectionFor = sec => ({parts: sec.parts.map(p => ({id: p.id, material: `MATERIAL ${p.id}`, items: Array.from({length: p.count}, (_, i) => item(p.kind, i))}))});
function model({gradeScore = 10} = {}) {
  return async (rules, payload) => {
    if (payload?.section) return {value: sectionFor(payload.section)};
    if (rules === GRADE_RULES) return {value: {score: Math.min(gradeScore, payload.max), reason: '要点齐全'}};
    if (isExplainRules(rules)) return {value: {text: `标准答案是${payload.standard}。`}};
    if (rules === LINE_RULES) return {value: {text: '这次稳稳的！'}};
    return {unavailable: true};
  };
}
async function readyPaper(game) {
  const g = game.modules.exam.generate({requestId: 'gen1'});
  await game.modules.exam.jobs.get(g.paperId);
  return g.paperId;
}

test('整卷按 PRETCO-B 题型生成；exam.start 的 JSON 里搜不到答案和评分细则', async t => {
  const {game} = gameFixture(t);
  game.requestModel = model();
  const paperId = await readyPaper(game);
  const list = game.modules.exam.papers({});
  assert.equal(list.format.total, 100);
  assert.ok(list.papers.some(p => p.paperId === paperId && p.status === 'ready'));
  const s = game.modules.exam.start({paperId, requestId: 'st1'});
  const json = JSON.stringify(s);
  for (const bad of ['REFERENCE', 'RUBRIC', '"answer"', '"reference"', '"rubric"', 'ans0']) assert.ok(!json.includes(bad), `泄题：${bad}`);
  const count = s.paper.sections.reduce((n, sec) => n + sec.items.length, 0);
  assert.equal(count, 66);
  assert.ok(s.paper.sections[0].items[0].tts.text.length > 0, '听力题带 tts');
  const full = JSON.parse(fs.readFileSync(path.join(game.root, 'papers', `${paperId}.json`), 'utf8'));
  assert.ok(JSON.stringify(full).includes('RIGHT'), '答案只在服务端卷子文件');
});

test('关掉再开：同一份卷子接着考，答案和结束时间都恢复', async t => {
  const {game} = gameFixture(t);
  game.requestModel = model();
  const paperId = await readyPaper(game);
  const s1 = game.modules.exam.start({paperId, requestId: 'a'});
  game.modules.exam.save({attemptId: s1.attemptId, answers: {'vocab-A-1': 2}});
  const s2 = game.modules.exam.start({paperId, requestId: 'b'});
  assert.equal(s2.attemptId, s1.attemptId);
  assert.equal(s2.endsAt, s1.endsAt);
  assert.equal(s2.answers['vocab-A-1'], 2);
  assert.equal(s2.resumed, true);
});

test('判卷：客观题代码判、主观题模型按细则判；巴别兽掉血；答错生成怪；金印每周最多 2 次', async t => {
  const {game} = gameFixture(t);
  game.requestModel = model({gradeScore: 10});
  const paperId = await readyPaper(game);
  const runOnce = async tag => {
    const s = game.modules.exam.start({paperId, requestId: `s-${tag}`});
    const answers = {};
    for (const sec of s.paper.sections) for (const it of sec.items) answers[it.id] = it.options ? 2 : it.kind === 'term-match' ? 'C' : ['translate-passage', 'writing'].includes(it.kind) ? 'My long answer text goes here with many words.' : it.id.endsWith('-1') ? 'wrong' : `ans${Number(it.id.split('-').pop()) - 1}`;
    game.modules.exam.save({attemptId: s.attemptId, answers});
    game.modules.exam.submit({attemptId: s.attemptId, requestId: `sub-${tag}`});
    await game.modules.exam.grading.get(s.attemptId);
    return game.modules.exam.result({attemptId: s.attemptId});
  };
  const r1 = await runOnce(1);
  assert.equal(r1.status, 'done');
  assert.ok(r1.score > 70 && r1.score < 100, `score ${r1.score}`);
  assert.equal(r1.notes['translation-B-1'].source, 'model');
  assert.match(r1.notes['translation-B-1'].standard, /REFERENCE/);
  assert.ok(r1.explained.length >= 1);
  assert.ok(r1.explained.every(item => item.standard && item.text.startsWith('标准答案是') && item.text.includes(item.standard)));
  assert.ok(r1.bossAfter.hpPercent < r1.bossBefore.hpPercent);
  assert.ok(r1.monstersSpawned.length >= 1);
  assert.ok(r1.awards.some(a => a.kind === 'seals'));
  assert.ok(r1.awards.some(a => a.kind === 'form' && a.itemId === 'dragon-rider'), '预估 ≥ 稳过线 → 巴别兽破防');
  const r2 = await runOnce(2);
  const r3 = await runOnce(3);
  assert.ok(r2.awards.some(a => a.kind === 'seals'));
  assert.ok(!r3.awards.some(a => a.kind === 'seals'), '同一北京周第 3 次交卷不给金印');
  assert.ok(r3.awards.some(a => a.kind === 'stars'));
  assert.equal(game.modules.exam.bossState(game.read()).phase, 'broken');
});

test('空白作文 0 分（不调用模型）；跑题由细则限制', async t => {
  const {game} = gameFixture(t);
  game.requestModel = model({gradeScore: 15});
  const paperId = await readyPaper(game);
  const s = game.modules.exam.start({paperId, requestId: 'e1'});
  game.modules.exam.submit({attemptId: s.attemptId, requestId: 'e2'});
  await game.modules.exam.grading.get(s.attemptId);
  const r = game.modules.exam.result({attemptId: s.attemptId});
  assert.equal(r.notes['writing-A-1'].score, 0);
  assert.equal(r.score, 0);
});

test('校验：题量不对的部分被拒；客观题判分规则', () => {
  const sec = PRETCO_B_FORMAT.sections[1];
  const good = sectionFor(sec);
  assert.ok(validSection(sec, good));
  const bad = structuredClone(good); bad.parts[0].items.pop();
  assert.equal(validSection(sec, bad), null);
  assert.equal(gradeObjective('word-form', {answer: ['went']}, ' Went '), true);
  assert.equal(gradeObjective('choice', {options: ['a', 'b', 'c', 'd'], answer: 1}, 1), true);
  assert.equal(gradeObjective('term-match', {answer: 'C'}, 'c'), true);
});

test('真实分数：考前不能填；考后 ≥60 解锁毕业碧琪，只能填一次', async t => {
  const {game, setClock} = gameFixture(t);
  assert.throws(() => game.modules.exam.realScore({score: 75, requestId: 'r0'}), /考完以后/);
  setClock(Date.parse('2026-12-14T02:00:00Z'));
  const r = game.modules.exam.realScore({score: 75, requestId: 'r1'});
  assert.equal(r.passed, true);
  assert.ok(r.awards.some(a => a.itemId === 'graduate'));
  assert.equal(game.modules.exam.bossState(game.read()).phase, 'done');
  assert.throws(() => game.modules.exam.realScore({score: 80, requestId: 'r2'}), /填过/);
});

test('出卷后盲做复核：对不上的选择题改写一次；改不好就把盲做的答案也算对（只在服务端，不泄题）', async t => {
  const {SOLVE_RULES} = await import('../services/mode-architecture/learning-game-content.mjs');
  const {FIX_ITEM_RULES} = await import('../services/mode-architecture/learning-game-exam.mjs');
  const {game} = gameFixture(t);
  const base = model();
  game.requestModel = async (rules, payload) => {
    if (rules === SOLVE_RULES) {
      if (payload.stem.includes('Q1 ___')) return {value: {answer: 0, unique: false}}; // 第 2 题：歧义，改写后变好
      if (payload.stem.includes('Q3 ___')) return {value: {answer: 1, unique: true}};  // 第 4 题：改写也救不回
      if (payload.stem.includes('FIXED')) return {value: {answer: 2, unique: true}};
      return {value: {answer: 2, unique: true}};
    }
    if (rules === FIX_ITEM_RULES) return payload.stem.includes('Q1 ___') ? {value: {stem: 'FIXED one ___ ?', options: ['p', 'q', 'RIGHT-FIX', 's'], answer: 2}} : {unavailable: true};
    return base(rules, payload);
  };
  const paperId = await readyPaper(game);
  const full = JSON.parse(fs.readFileSync(path.join(game.root, 'papers', `${paperId}.json`), 'utf8'));
  const vocabA = full.sections.find(s => s.id === 'vocab').parts.find(p => p.id === 'A').items;
  assert.equal(vocabA[1].stem, 'FIXED one ___ ?');
  assert.deepEqual(vocabA[3].alt, [1]);
  assert.ok(full.verify.checked >= 34 && full.verify.fixed >= 1 && full.verify.ambiguous >= 1, JSON.stringify(full.verify));
  assert.equal(gradeObjective('choice', vocabA[3], 1), true, '盲做的答案也算对');
  assert.equal(gradeObjective('choice', vocabA[3], 2), true);
  assert.equal(gradeObjective('choice', vocabA[3], 0), false);
  const s = game.modules.exam.start({paperId, requestId: 'v1'});
  assert.ok(!JSON.stringify(s).includes('"alt"'), 'alt 不进公开卷');
});

test('守关答完才按标准答案讲解', async t => {
  const {game} = gameFixture(t);
  let seen;
  // 只记讲解那一次的入参：答错会生怪，怪出生后的后台起名 / 出变体也会调到这个模型。
  game.requestModel = async (rules, payload) => { if (!isExplainRules(rules)) return {unavailable: true}; seen = payload; return {value: {text: '标准答案是 Here you are。'}}; };
  game.mutate(state => { game.modules.world.ensure(state).guards.g1 = {items: [{stem: 'Could you pass the report?', options: ['Yes', 'Here you are.'], answer: 1, why: '请求帮忙'}], answers: {}}; });
  await assert.rejects(() => game.modules.world.guardExplain({attemptId: 'g1', itemId: 'g1'}), /先做完/);
  game.modules.world.guardAnswer({attemptId: 'g1', itemId: 'g1', answer: 0});
  const told = await game.modules.world.guardExplain({attemptId: 'g1', itemId: 'g1', yours: 'Yes'});
  assert.equal(told.source, 'model');
  assert.equal(seen.standard, 'Here you are.');
  assert.deepEqual(seen.options, ['Yes', 'Here you are.']);
  assert.equal(seen.correct, false);
  assert.equal(seen.yours, 'Yes');
  const cached = await game.modules.world.guardExplain({attemptId: 'g1', itemId: 'g1'});
  assert.equal(cached.text, told.text);
});

test('守关同题讲解只发一次请求，失败时返回可读提示', async t => {
  const {game} = gameFixture(t);
  game.mutate(state => { game.modules.world.ensure(state).guards.g1 = {items: [{stem: 'She depends __ her team.', options: ['on', 'in'], answer: 0, why: '固定搭配'}], answers: {}}; });
  game.modules.world.guardAnswer({attemptId: 'g1', itemId: 'g1', answer: 1});
  let calls = 0, release;
  game.requestModel = () => { calls++; return new Promise(resolve => { release = resolve; }); };
  const p = game.modules.world.guardExplain({attemptId: 'g1', itemId: 'g1', yours: 'in'});
  const q = game.modules.world.guardExplain({attemptId: 'g1', itemId: 'g1', yours: 'in'});
  assert.equal(calls, 1); release({value: {text: '这题是固定搭配 depend on，意思是依靠。'}});
  assert.equal((await p).text, (await q).text);
  game.mutate(s => { delete s.guards.g1.answers.g1.lecture; });
  game.requestModel = async () => { throw Error('笔记整理模型请求失败（429）'); };
  assert.match((await game.modules.world.guardExplain({attemptId: 'g1', itemId: 'g1'})).error, /限流或额度不足/);
});

test('暂离暂停 + 隔夜重进：倒计时冻结在离开瞬间，不会因超时直接结算', async t => {
  const {game, setClock} = gameFixture(t);
  game.requestModel = model();
  const T0 = Date.parse('2026-11-30T02:00:00Z');
  setClock(T0);
  const paperId = await readyPaper(game);
  const s1 = game.modules.exam.start({paperId, requestId: 'p1'});
  assert.equal(s1.remainingMs, 120 * 60000);
  // 做了 10 分钟后暂离并暂停
  setClock(T0 + 10 * 60000);
  const saved = game.modules.exam.save({
    attemptId: s1.attemptId,
    answers: {'vocab-A-1': 2},
    meta: {cur: 1, flags: ['vocab-A-1'], audioTime: 123.4},
    remainingMs: 110 * 60000,
    paused: true,
  });
  assert.equal(saved.paused, true);
  assert.equal(saved.remainingMs, 110 * 60000);
  // 25 小时后回来点「接着考」
  const T1 = T0 + 25 * 3600000;
  setClock(T1);
  const list = game.modules.exam.papers({});
  const pInfo = list.papers.find(p => p.paperId === paperId);
  assert.equal(pInfo.open, true);
  assert.equal(pInfo.openDone, 1);
  assert.equal(pInfo.openAttemptId, s1.attemptId);
  assert.equal(pInfo.openRemainingMs, 110 * 60000);
  assert.equal(pInfo.openPaused, true);
  const s2 = game.modules.exam.start({paperId, requestId: 'p2'});
  assert.equal(s2.attemptId, s1.attemptId);
  assert.equal(s2.resumed, true);
  assert.equal(s2.remainingMs, 110 * 60000, '隔夜回来仍保留暂停时的 110 分钟');
  assert.equal(s2.endsAt, T1 + 110 * 60000, '新的 endsAt 基于重进时刻顺延，不再 <= now');
  assert.equal(s2.answers['vocab-A-1'], 2);
  assert.equal(s2.meta.cur, 1);
  assert.equal(s2.meta.audioTime, 123.4);
});

test('异常强退隔夜 vs 短暂刷新：超过 60 秒冻结剩余时间，60 秒内正常扣减', async t => {
  const {game, setClock} = gameFixture(t);
  game.requestModel = model();
  const T0 = Date.parse('2026-11-30T02:00:00Z');
  setClock(T0);
  const paperId = await readyPaper(game);
  const s1 = game.modules.exam.start({paperId, requestId: 'c1'});
  setClock(T0 + 5 * 60000);
  game.modules.exam.save({attemptId: s1.attemptId, answers: {'vocab-A-1': 1}, remainingMs: 115 * 60000, paused: false});
  // 20 秒内刷新页面：扣减 20 秒
  setClock(T0 + 5 * 60000 + 20000);
  const quick = game.modules.exam.start({paperId, requestId: 'c2'});
  assert.equal(quick.remainingMs, 115 * 60000 - 20000);
  // 未点暂停直接关机 10 小时：不再吞光剩余时间
  setClock(T0 + 10 * 3600000);
  const afterNight = game.modules.exam.start({paperId, requestId: 'c3'});
  assert.equal(afterNight.remainingMs, 115 * 60000 - 20000);
});

test('兼容旧版未交卷历史记录（无 remainingMs 字段）：按最后活动时刻恢复剩余时间而非直接超时', async t => {
  const {game, setClock} = gameFixture(t);
  game.requestModel = model();
  const T0 = Date.parse('2026-11-19T03:20:13Z');
  setClock(T0);
  const paperId = await readyPaper(game);
  game.mutate(state => {
    const ex = game.modules.exam.ensure(state);
    ex.attempts['att-legacy'] = {
      attemptId: 'att-legacy',
      paperId,
      exam: 'pretco-b',
      startedAt: T0,
      endsAt: T0 + 120 * 60000,
      savedAt: T0 + 5000,
      answers: {'vocab-A-1': 2},
    };
  });
  const T1 = Date.parse('2026-12-01T03:30:00Z');
  setClock(T1);
  assert.equal(computeRemainingMs(game.read().exam.attempts['att-legacy'], T1, 120 * 60000), 120 * 60000 - 5000);
  const resumed = game.modules.exam.start({paperId, requestId: 'leg1'});
  assert.equal(resumed.attemptId, 'att-legacy');
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.remainingMs, 120 * 60000 - 5000);
  assert.ok(resumed.endsAt > T1, '恢复后 endsAt 必须晚于当前时间');
});

test('加时 / 不限时保存 + exam.abandon 放弃未交卷草稿（已交卷记录拒绝放弃）', async t => {
  const {game, setClock} = gameFixture(t);
  game.requestModel = model();
  const T0 = Date.parse('2026-12-01T03:00:00Z');
  setClock(T0);
  const paperId = await readyPaper(game);
  const s1 = game.modules.exam.start({paperId, requestId: 'a1'});
  // 加时 15 分钟 & 切不限时
  const ext = game.modules.exam.save({attemptId: s1.attemptId, remainingMs: 0, extendMs: 15 * 60000, paused: false});
  assert.equal(ext.remainingMs, 15 * 60000);
  const ov = game.modules.exam.save({attemptId: s1.attemptId, overtime: true});
  assert.equal(ov.overtime, true);
  // 放弃未交卷草稿：彻底移除且不污染成绩
  const ab = game.modules.exam.abandon({attemptId: s1.attemptId});
  assert.equal(ab.abandoned, true);
  assert.equal(game.modules.exam.papers({}).papers.find(p => p.paperId === paperId).open, false);
  assert.equal(game.read().exam.scores.length, 0);
  // 重复放弃幂等
  assert.deepEqual(game.modules.exam.abandon({attemptId: s1.attemptId}), {abandoned: false, missing: true});
  // 已交卷的记录不允许放弃（反例保护）
  const s2 = game.modules.exam.start({paperId, requestId: 'a2'});
  game.modules.exam.submit({attemptId: s2.attemptId, requestId: 'a2-sub'});
  await game.modules.exam.grading.get(s2.attemptId);
  assert.throws(() => game.modules.exam.abandon({attemptId: s2.attemptId}), /已经交卷/);
  assert.ok(game.read().exam.attempts[s2.attemptId]);
});

test('前端考场源码回归：时间到不静默自动交卷、暂离等待落盘、注册了暂停与放弃流程', () => {
  const src = fs.readFileSync(new URL('../ui/injections/laolao-game-exam-hall.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /left <= 0 && !closed\)\s*\{\s*clearInterval\(tickTimer\);\s*doSubmit\(true\)/, '禁止倒计时一到直接静默交卷');
  assert.match(src, /if \(remainingMs <= 0 && !timeUpPrompted\) askTimeUp\(\{onEntry: false\}\)/);
  assert.match(src, /if \(!overtime && remainingMs <= 0\) askTimeUp\(\{onEntry: true\}\)/);
  assert.match(src, /if \(!await flush\(\{force: true, pausedFlag: true\}\) \|\| dirty\) \{[^]*?return;\s*\}\s*teardown\(\);\s*onLeave\?\.\(\)/);
  assert.match(src, /G\(\)\.call\('exam\.abandon', \{attemptId\}\)/);
});

test('真实成绩拒绝空值和隐式零，不占用唯一一次填写机会；显式零分仍可提交', t => {
  const {game} = gameFixture(t, {at: Date.parse('2026-12-14T02:00:00Z')});
  const exam = game.modules.exam;
  for (const score of [undefined, null, '', '  ', false, [], 101, -1]) {
    assert.throws(() => exam.realScore({score, requestId: 'invalid'}), /分数要在/);
  }
  assert.equal(exam.realScore({score: '0', requestId: 'zero'}).score, 0);
  assert.throws(() => exam.realScore({score: 80, requestId: 'retry'}), /填过/);
});
