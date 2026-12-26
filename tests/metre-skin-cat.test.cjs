// 批 4 · Metre 皮肤、像素黑猫、空状态引导语（PLAN 2.10、2.11、6.1、6.3；ACCEPTANCE A4-*）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const INJ = 'ui/injections/';
async function nativeCat(t, vectors = false) {
  const {nativeCatFrames} = await import('./helpers/metre-cat-frames.mjs');
  return nativeCatFrames(t,{drawVectors:vectors});
}
async function catPage(t) {
  const {nativeCatController} = await import('./helpers/metre-native-cat.mjs');
  return nativeCatController(t);
}

function sandbox(extra = {}) {
  const listeners = {};
  const timers = [];
  const attrs = {'data-laolao-mode': 'metre'};
  const documentElement = {
    getAttribute: (name) => attrs[name] ?? null, hasAttribute: (name) => name in attrs,
    setAttribute: (name, value) => { attrs[name] = String(value); }, dataset: {},
  };
  const store = new Map();
  const window = {
    addEventListener: (name, fn) => (listeners[name] ??= []).push(fn), dispatchEvent() {},
    matchMedia: () => ({matches: false}), innerHeight: 800,
  };
  const document = {
    documentElement, hidden: false, readyState: 'complete',
    addEventListener: (name, fn) => (listeners['doc:' + name] ??= []).push(fn),
    querySelector: () => null, querySelectorAll: () => [], createElement: () => ({}),
  };
  const ctx = {
    window, document, console, Date, Math, JSON, Map, Set, Promise, URL, Event: class {}, CustomEvent: class {},
    localStorage: {getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k)},
    location: {href: 'http://x/chat?session=agent:metre:main'},
    setTimeout: (fn, ms) => { timers.push({fn, ms}); return timers.length; }, clearTimeout() {},
    setInterval: () => 0, requestAnimationFrame: () => 0, ...extra,
  };
  window.localStorage = ctx.localStorage;
  ctx.globalThis = ctx;
  return {ctx, window, document, attrs, timers, listeners, store};
}
function load(files, env = sandbox()) {
  vm.createContext(env.ctx);
  for (const file of files) vm.runInContext(read(INJ + file), env.ctx, {filename: file});
  return env;
}

// ---------- A4-4 黑猫是用户点头的那一版 ----------
test('A4-4: the compiled frames and every draw operation match the approved preview; the menu head is drawn from them', async t => {
  const {data:cat,vectors} = await nativeCat(t,true);
  const {draw,...approved} = require(path.join(ROOT,'briefs/metre-mode-1113/ref/metre-cat.js'));
  assert.deepEqual(cat,approved,'全部帧数据逐字一致，旧预览文件独立作验收原件');
  const expected = [];
  for (const dark of [false,true]) for (const def of [...Object.values(approved.STATES),...Object.values(approved.ACTS)]) for (const frame of def.frames) {
    const rects = [];
    const ctx = {fillStyle:'',fillRect(...args) {rects.push([this.fillStyle,...args]);}};
    draw(ctx,frame,2,{dark,x:3,y:4});
    expected.push(rects);
  }
  assert.equal(vectors.length,140,'70 帧 × 日夜');
  assert.deepEqual(vectors,expected,'逐帧每一格颜色、坐标与描边均相同');
  assert.equal(Object.keys(cat.STATES).length, 16);
  const svg = read('ui/assets/laolao-mode-metre.svg');
  const pixels = cat.HEAD.join('').replace(/\./g, '').length;
  assert.equal((svg.match(/<rect /g) || []).length, pixels, '菜单猫头的每个像素都来自 HEAD');
  for (const color of new Set(cat.HEAD.join('').replace(/\./g, ''))) assert.ok(svg.includes(cat.PALETTE[color]));
  const head = read(INJ + 'laolao-head.fragment.html');
  assert.doesNotMatch(head,/laolao-metre-cat-frames\.js/,'帧数据由已验证的原生入口提供');
  assert.doesNotMatch(head,/laolao-metre-cat\.js\?/,'真实原生控制器独占同一个全局契约');
  for (const file of ['laolao-mode-switcher.js', 'laolao-classic-shell.js']) {
    assert.match(read(INJ + file), /asset\("\/laolao-mode-metre\.svg"\)/, file);
  }
  // 启动 / 切换闪屏在 Metre 时用像素 M（11-15），不用猫头，也不用碧琪的图
  assert.match(read(INJ + 'laolao-splash.js'), /__pinkieMetreBrand\?\.mark/);
});

// ---------- A4-5 16 个状态都能被对应的事件触发 ----------
test('A4-5: every one of the 16 states is reached by its event', async t => {
  const page = await catPage(t);
  const SLEEP_AFTER_MS = await page.evaluate(() => __pinkieMetreCat.SLEEP_AFTER_MS);
  const now = 10_000_000;
  const work = (tool, toolName = '') => ({kind: 'plain', live: {active: true, state: 'working', tool, toolName}});
  const cases = {
    idle: [{kind: 'idle', live: {}}, now, now - 1000],
    sleep: [{kind: 'idle', live: {}}, now, now - SLEEP_AFTER_MS - 1],
    think: [{kind: 'plain', live: {active: true, state: 'thinking'}}],
    read: [work('', 'read')],
    write: [work('write', 'write')],
    create: [work('create', 'write')],
    exec: [work('', 'exec')],
    search: [work('', 'web_search')],
    image: [work('view', 'read')],
    dispatch: [work('dispatch', 'pinkie_session_start')],
    waiting: [{kind: 'wait', live: {active: true, state: 'working', tool: 'wait'}}],
    review: [{kind: 'review', live: {active: true}}],
    ask: [{kind: 'ask', live: {active: true, state: 'asking'}}],
    done: [{kind: 'done', live: {}, ended: {outcome: 'done'}}],
    error: [{kind: 'stopped', live: {}, ended: {outcome: 'error'}}],
    stopped: [{kind: 'stopped', live: {}, ended: {outcome: 'stopped'}}],
  };
  const actual = await page.evaluate(({cases,now}) => {
    const {stateFor} = window.__pinkieMetreCat;
    return {
      states:Object.keys(window.LaolaoMetreCat.STATES),
      reached:Object.fromEntries(Object.entries(cases).map(([state,[detail,at=now,idleSince=now]]) => [state,stateFor(detail,at,idleSince)])),
      error:stateFor({kind:'plain',live:{active:true,state:'thinking',toolError:now-500}},now),
      offline:stateFor({kind:'offline',live:{active:true}},now),
    };
  },{cases,now});
  assert.deepEqual(Object.keys(cases).sort(),actual.states.sort());
  for (const state of Object.keys(cases)) assert.equal(actual.reached[state],state,state);
  assert.equal(actual.error,'error');
  assert.equal(actual.offline,'stopped');
});

// ---------- A4-6 不可见不重绘、减少动效只画第一帧 ----------
test('A4-6: reduced motion shows only the first frame; idle blinks once then holds; hidden pages stop the timer', async t => {
  const page = await catPage(t);
  const actual = await page.evaluate(() => {
    const {frameIndex} = window.__pinkieMetreCat;
    const {STATES} = window.LaolaoMetreCat;
    const checks = Object.entries(STATES).map(([name,def]) => ({
      name,fps:def.fps,frames:Array.from({length:40},(_,tick)=>frameIndex(name,def,tick,true,null)),
    }));
    const idle = STATES.idle;
    const before = frameIndex('idle',idle,50,false,null);
    const blink = new Set(Array.from({length:8},(_,i)=>frameIndex('idle',idle,10+i,false,10))).size;
    const after = frameIndex('idle',idle,74,false,10);
    const {draws} = catProbe;
    document.documentElement.setAttribute('data-pinkie-reduce-motion','');
    window.dispatchEvent(new Event('pinkie:motion-change'));
    catProbe.fire();
    const reducedPending = catProbe.pending?.delay ?? null;
    document.documentElement.removeAttribute('data-pinkie-reduce-motion');
    window.dispatchEvent(new Event('pinkie:motion-change'));
    catProbe.fire();
    catProbe.hidden=true;
    document.dispatchEvent(new Event('visibilitychange'));
    const hiddenPending = catProbe.pending?.delay ?? null;
    const hiddenDraws = catProbe.draws;
    window.dispatchEvent(new Event('pinkie:night'));
    window.dispatchEvent(new Event('pinkie:motion-change'));
    return {checks,before,blink,after,draws,reducedPending,hiddenPending,hiddenDraws,afterHiddenDraws:catProbe.draws,
      afterHiddenPending:catProbe.pending?.delay ?? null,rafDraws:catProbe.rafDraws,otherContexts:catProbe.otherContexts};
  });
  for (const {name,fps,frames} of actual.checks) {
    assert.ok(frames.every(i=>i===0),name);assert.ok(fps<=8,name+' 最高 8 帧每秒');
  }
  assert.equal(actual.before,0,'没在眨眼时停在第一帧');
  assert.ok(actual.blink>1,'眨眼那一段在动');
  assert.equal(actual.after,0,'眨完回到第一帧');
  assert.equal(actual.reducedPending,null,'减少动效不留播放定时器');
  assert.equal(actual.hiddenPending,null,'页面不可见时取消计时器');
  assert.equal(actual.afterHiddenPending,null,'不可见的换色、换动效不安排重画');
  assert.equal(actual.hiddenDraws,actual.afterHiddenDraws,'不可见时不绘画');
  assert.equal(actual.rafDraws,0,'像素猫不用 rAF 空转');
  assert.deepEqual(actual.otherContexts,[],'像素猫只用 2D，不用 WebGL');
});

// ---------- A4-1 / A4-2 皮肤只在 Metre 下生效、不带粉色 ----------
test('A4-1/A4-2: every skin rule is scoped to Metre (or to Metre-only classes), with no pink and no glass', async t => {
  const css = read(INJ + 'laolao-metre-skin.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}@]+)\{[^{}]*\}/g)].map((m) => m[1].trim()).filter((sel) => sel && !/^(?:from|to|\d+%)/.test(sel));
  for (const rule of rules) {
    // 只按顶层逗号切（:is(...) 里的逗号不算）
    const parts = []; let depth = 0, cur = '';
    for (const ch of rule) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur); cur = ''; } else cur += ch; }
    parts.push(cur);
    for (const sel of parts.map((s) => s.trim()).filter(Boolean)) {
      const scoped = /^html\[data-laolao-mode="metre"\]/.test(sel) || /^\.pk-metre-/.test(sel)
        || /^html:not\(\[data-laolao-mode="metre"\]\) \.pk-metre-/.test(sel)
        || /^html\[data-pinkie-reduce-motion\] \.pk-metre-/.test(sel);
      assert.ok(scoped, `没限定在 Metre 下的规则：${sel}`);
    }
  }
  // 类名里的 pinkie（.pinkie-baton 这类）不算粉色：先去掉再查颜色。
  assert.doesNotMatch(css.replace(/pinkie/gi, ''), /#e94f91|#ff7aa2|#d64f79|#b72d6b|233,\s*79,\s*145|pink/i);
  assert.match(css, /backdrop-filter: none !important/);
  // 11-23：颜色合并成日间、深色各一段，这里核对的是现在真正生效的那一组（「谱纸」：暖白底、墨色字、钴蓝笔）；
  // PLAN 2.10 最早那组（#FAF9F5 底、#C96442 陶土强调）早被后面的版本盖掉了，合并时随之删掉。
  for (const token of ['#F7F6F3', '#1B1A18', '#77736B', '#E4E2DC', '#2F4BB0', '#151514', '#ECEAE4', '#93A5EE']) assert.ok(css.includes(token), token);
  const {metrePage} = await import('./helpers/metre-page.mjs');
  const page = await metrePage(t, () => typeof window.LaolaoMetreCat?.draw === 'function');
  const guards = await page.evaluate(() => {
    const root = document.documentElement;
    const classes = ['pk-metre-cat', 'pk-metre-perch', 'pk-metre-mem', 'pk-metre-pop', 'pk-metre-switch'];
    const nodes = classes.map(name => {
      const node = document.createElement('span');
      node.className = name;
      document.body.append(node);
      return node;
    });
    const snapshot = () => nodes.map(node => getComputedStyle(node).display);
    root.setAttribute('data-laolao-mode', 'metre');
    const shown = snapshot();
    root.setAttribute('data-laolao-mode', 'chat');
    const hidden = snapshot();
    nodes.forEach(node => node.remove());
    return {shown, hidden};
  });
  assert.ok(guards.shown.every(display => display !== 'none'), 'native cat controls can appear in Metre');
  assert.deepEqual(guards.hidden, Array(5).fill('none'), 'native cat controls remain hidden outside Metre');
  const head = read(INJ + 'laolao-head.fragment.html');
  assert.ok(!head.includes('laolao-night.css') && !head.includes('laolao-metre-skin.css'), 'native skin loads without duplicate legacy styles');
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-night.css','laolao-metre-skin.css');
});

test('A4-1: the ambient canvas stops drawing in Metre (not just hidden); Metre status words carry no 碧琪', () => {
  assert.match(read(INJ + 'laolao-companion.js'), /getAttribute\("data-laolao-mode"\) !== "metre"/);
  const env = sandbox();
  env.window.__pinkieToolKind = {ING: {create: '正在创建', memory: '正在翻项目记忆'}};
  load(['laolao-run-status.js'], env);
  const {describe} = env.window.__pinkieRunStatus;
  const base = {now: 1000, conn: {online: true}};
  const say = (live, more = {}) => describe({...base, metre: true, live: {active: true, startedAt: 1, ...live}, ...more});
  for (const view of [say({state: 'thinking'}), say({state: 'writing'}), say({state: 'working', tool: 'create'}),
    say({state: 'working', toolName: 'read'}), say({state: 'working', toolName: 'exec'}), say({state: 'working', tool: 'memory'})]) {
    assert.equal(view.visible, true);
    assert.doesNotMatch(view.text, /碧琪|啦|！/);
  }
  assert.equal(say({state: 'working', toolName: 'read'}).text, '正在读取');
  assert.equal(say({state: 'thinking'}).text, '思考中');
  // 空闲时 Metre 的条常驻（只有猫），老模式照旧不出现
  assert.equal(describe({...base, metre: true, live: {}}).visible, true);
  assert.equal(describe({...base, metre: true, live: {}}).kind, 'idle');
  assert.equal(describe({...base, live: {}}).visible, false);
  assert.equal(describe({...base, live: {active: true, startedAt: 1, state: 'thinking'}}).visible, false, '老模式的「在想」仍由过程卡说');
  assert.match(describe({...base, live: {active: true, startedAt: 1, state: 'thinking'}}).text, /碧琪/);
});

// ---------- A4-9 Baton / Virtuoso ----------
test('A4-9: the switch shows only Baton｜Virtuoso; Chinese only in the tooltip and the i; toast is English', async () => {
  const {nativeSessionToolsCode}=await import('./helpers/native-session-tools-fixture.mjs');
  const source=await nativeSessionToolsCode();
  const start=source.indexOf('aria-label`,`Baton / Virtuoso`');
  const end=source.indexOf('aria-haspopup`,`menu`',start);
  assert.ok(start>=0&&end>start,'native Baton render boundary');
  const block=source.slice(start,end);
  assert.match(source,/label:`Baton`,tip:`指挥棒/);
  assert.match(source,/label:`Virtuoso`,tip:`独奏/);
  assert.match(block,/dataset\.pinkieTooltip=[\w$]+\.tip/);
  assert.match(block,/pinkie-baton__info/);
  assert.match(block,/\.toast\([\w$]+\([\w$]+,`dispatch`,([\w$]+)\.value\)\?[\w$]+\(\)\?`\$\{\1\.label\} · next turn`:\1\.label:[\w$]+\)/);
  assert.doesNotMatch(block,/这一轮已经在回了/);
});

// ---------- A4-10 引导语题库和换句 ----------
const data = JSON.parse(read('briefs/metre-mode-1113/ref/metre-prompts.json'));
const homeOracles={data};
for(const day of ['1117','1117b','1117c']) {const file=`briefs/metre-mode-1113/ref/metre-prompts-${day}-user.txt`;homeOracles[file]=read(file);}
homeOracles[INJ+'laolao-metre-skin.css']=read(INJ+'laolao-metre-skin.css');
function homeCase(name, run) {
  test(name,{timeout:60000},async t=>{
    const {nativeHomeAssertions}=await import('./helpers/native-metre-home.mjs');
    await nativeHomeAssertions(t,run,homeOracles);
  });
}
async function homePage(t,options) {
  const {nativeHomePage}=await import('./helpers/native-metre-home.mjs');
  return nativeHomePage(t,options);
}

test('A4-10: native prompt bank matches the approved Product JSON sentence for sentence', async t => {
  const {metrePage} = await import('./helpers/metre-page.mjs');
  const page = await metrePage(t, () => Boolean(window.LaolaoMetrePrompts?.categories?.length));
  const actual = await page.evaluate(() => window.LaolaoMetrePrompts);
  assert.deepEqual(actual, data);
  assert.equal(actual.categories.length, 54);
});

homeCase('A4-10: the bank is the JSON sentence for sentence; every original line the user sent (11-13 and 11-17) is in it', () => {
  const {bank, home} = homeEnv();
  assert.deepEqual(JSON.parse(JSON.stringify(bank)), data);
  const all = home.allPrompts(bank);
  const kinds = [...new Set(all.map((item) => item.category))];
  assert.equal(kinds.length, 54);
  for (const id of ['heuristic', 'koan', 'powerful', 'reflective', 'socratic', 'orchestral', 'latenight', 'razor', 'warmth', 'cosmic', 'lowtide', 'ultimate']) assert.ok(kinds.includes(id), id);
  for (const c of data.categories) assert.ok(c.zh && c.en, `${c.id} 有中英文名`);
  const plain = (s) => s.replace(/\[\[|\]\]/g, '');
  const user = new Set(data.categories.flatMap((c) => c.user).map(plain));
  const lines = (day) => read(`briefs/metre-mode-1113/ref/metre-prompts-${day}-user.txt`).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('@'));
  const sent = ['1117', '1117b'].flatMap(lines);
  assert.equal(sent.length, 400);
  // 11-17 第四批进来时撤掉了原来的长句：首页显示超过 51 字的不在题库里，其余原句都在。
  const shown = (s) => plain(s).replace(/[（(][A-Za-z][^）)]*[）)]/g, '').length;
  for (const sentence of sent) assert.equal(user.has(sentence), shown(sentence) <= 51, sentence);
  for (const c of data.categories) for (const s of [...c.user, ...c.fable]) assert.ok(shown(s) <= 51, s);
  // 第四批（1117c）200 句原样在题库里，每句都标了关键词。
  const batch4 = lines('1117c');
  assert.equal(batch4.length, 200);
  const marked = new Set(data.categories.flatMap((c) => c.user));
  for (const sentence of batch4) { assert.match(sentence, /\[\[[^\]]+\]\]/, sentence); assert.ok(marked.has(sentence), sentence); }
  assert.equal(user.size, 510);
});

homeCase('A4-10: every kind in the bank can come up, with a few boosted by time of day', () => {
  const {home, bank} = homeEnv();
  const ids = bank.categories.map((c) => c.id);
  for (const hour of [2, 8, 15, 20]) {
    const w = home.weightsFor(hour, ids);
    assert.deepEqual(Object.keys(w).sort(), [...ids].sort(), `${hour} 点所有类都有权重`);
  }
  assert.equal(home.weightsFor(2, ids).latenight, 3);
  assert.equal(home.weightsFor(8, ids).ignition, 3);
  assert.equal(home.weightsFor(20, ids).warmth, 3);
  assert.equal(home.weightsFor(15, ids).razor, 1);
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const start = new Date(2026, 10, 17, 21, 0, 0).getTime();
  const history = {};
  const seen = new Set();
  for (let i = 0; i < 600; i++) {
    const item = home.pickPrompt({data: bank, now: start + i * 45_000, history, random});
    history[item.key] = start + i * 45_000; seen.add(item.category);
  }
  assert.equal(seen.size, ids.length, '轮得到每一类');
});

homeCase('A4-10: interval by hour is 25 / 45 / 90 seconds; categories weighted by time of day', () => {
  const {home} = homeEnv();
  const expect = {0: 90, 3: 90, 8: 90, 9: 25, 11: 25, 12: 45, 13: 45, 14: 25, 17: 25, 18: 45, 22: 45, 23: 90};
  for (const [hour, seconds] of Object.entries(expect)) assert.equal(home.intervalFor(Number(hour)), seconds * 1000, `${hour} 点`);
  assert.equal(home.weightsFor(8).heuristic, 3); assert.equal(home.weightsFor(8).powerful, 3);
  assert.equal(home.weightsFor(15).socratic, 3);
  assert.equal(home.weightsFor(20).reflective, 3);
  assert.equal(home.weightsFor(2).koan, 3);
});

homeCase('A4-10: no sentence repeats within 24 hours; the 下午好 line only shows 12–18 and drops the name when none is set', () => {
  const {home, bank} = homeEnv();
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const start = new Date(2026, 10, 14, 15, 0, 0).getTime();
  const history = {};
  const seen = new Set();
  for (let i = 0; i < 110; i++) {
    const item = home.pickPrompt({data: bank, now: start + i * 25_000, history, random});
    assert.ok(!seen.has(item.key), `24 小时内重复：${item.key}`);
    seen.add(item.key); history[item.key] = start + i * 25_000;
  }
  const greeted = data.categories.flatMap((c) => [...c.user, ...c.fable]).find((s) => s.startsWith('下午好，C.le.'));
  assert.equal(home.personalize(greeted, '', 10), null, '上午不出');
  assert.match(home.personalize(greeted, '', 15), /^此时此刻/);
  assert.match(home.personalize(greeted, 'C.le.', 15), /^下午好，C\.le\.。此时此刻/);
});

test('A4-10: hovering or a hidden page never schedules the next sentence', async t=>{
  const page=await homePage(t);
  const state=await page.evaluate(()=>{
    const home=__pinkieMetreHome, probe=homeProbe, box=document.querySelector('.pk-metre-prompt');
    const delays=()=>[...probe.timers.values()].map(v=>v.delay);
    const start=delays();
    box.dispatchEvent(new Event('mouseenter')); home.show(); const hover=delays();
    box.dispatchEvent(new Event('mouseleave')); const leave=delays();
    probe.hidden=true; document.dispatchEvent(new Event('visibilitychange')); const hidden=delays();
    home.show();const showHidden=delays();
    probe.hidden=false;document.dispatchEvent(new Event('visibilitychange'));const visible=delays();
    return {start,hover,leave,hidden,showHidden,visible};
  });
  assert.deepEqual(state,{start:[25000],hover:[],leave:[25000],hidden:[],showHidden:[],visible:[25000]});
});

// ---------- A4-11 彩蛋 ----------
homeCase('A4-11: eggs come only from real data — festival, term, season, greeting, recent memory; none invented', () => {
  const {home} = homeEnv();
  const now = new Date(2026, 9, 1, 10, 0, 0).getTime();
  const national = home.eggCandidates({today: {festivals: [{name: '国庆节', kind: 'big'}], holiday: '国庆节', term: '', season: 'autumn'}, now});
  assert.ok(national.some((egg) => egg.type === 'festival' && /国庆节/.test(egg.text)));
  assert.ok(national.some((egg) => egg.type === 'season' && /秋天/.test(egg.text)));
  assert.ok(national.some((egg) => egg.type === 'greeting' && /上午好/.test(egg.text)));
  assert.ok(!national.some((egg) => egg.type === 'memory'), '没有记忆就不出记忆彩蛋');
  const term = home.eggCandidates({today: {festivals: [], term: '立冬', season: 'winter'}, now});
  assert.ok(term.some((egg) => egg.type === 'term' && /立冬/.test(egg.text)));
  assert.ok(!term.some((egg) => egg.type === 'season'), '有节气就不再说季节');
  const recent = home.eggCandidates({today: {festivals: [], recent: {category: 'open', text: '表单校验', folderName: 'site'}}, now});
  assert.ok(recent.some((egg) => egg.type === 'memory' && /site/.test(egg.text) && /表单校验/.test(egg.text)));
  assert.equal(home.eggCandidates({today: null, now}).length, 1, '没有今天的数据只剩时段问候');
  // 同一天同一类最多一次
  assert.ok(!home.eggCandidates({today: null, now, eggsToday: {greeting: true}}).length);
  // 没名字时不留空称呼
  assert.doesNotMatch(home.eggCandidates({today: null, now}).map((e) => e.text).join(''), /\{name\}|，。|，，/);
  assert.match(home.eggCandidates({today: null, now, name: 'C.le.'})[0].text, /C\.le\./);
  // 时段六组
  assert.deepEqual([6, 10, 14, 18, 21, 2].map(home.bucketOf), ['early', 'morning', 'afternoon', 'dusk', 'night', 'late']);
});

homeCase('A4-11: eggs never exceed three in ten; no network request for weather', () => {
  const {home} = homeEnv();
  let seed = 3;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  let shown = 0, eggs = 0;
  for (let i = 0; i < 2000; i++) {
    if (home.shouldEgg({shownToday: shown, eggsCount: eggs, candidates: [{type: 'x'}], random})) eggs++;
    shown++;
    assert.ok(eggs / shown <= home.EGG_SHARE + 1e-9);
  }
  assert.ok(eggs > 100, '有候选时确实会出');
  assert.equal(home.shouldEgg({shownToday: 0, eggsCount: 0, candidates: [], random: () => 0}), false);

});

test('A4-11: native home does not request weather or a network resource', async t=>{
  const page=await homePage(t);
  const calls=await page.evaluate(async()=>{
    const calls=[],fetch0=window.fetch,xhr0=XMLHttpRequest.prototype.open;
    window.fetch=(...args)=>{calls.push(String(args[0]));return Promise.reject(new Error('unexpected fetch'));};
    XMLHttpRequest.prototype.open=function(...args){calls.push(String(args[1]));throw Error('unexpected XHR');};
    try {await __pinkieMetreHome.refreshToday();for(let i=0;i<10;i++)__pinkieMetreHome.show();return calls;}
    finally {window.fetch=fetch0;XMLHttpRequest.prototype.open=xhr0;}
  });
  assert.deepEqual(calls,[]);
});

// ---------- A4-12 动画只动 opacity / transform ----------
homeCase('A4-12: prompt animation only moves opacity / transform; keywords stand out; reduced motion has none', () => {
  const css = read('ui/injections/laolao-metre-skin.css');
  for (const [, name, body] of css.matchAll(/@keyframes ([\w-]+)\s*\{([\s\S]*?)\n\}/g)) {
    const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
    // 11-23：多放行 translate（弹层上浮：它们的 transform 被 !important 锁着）和 clip-path（关键词那排点一颗颗亮）；都不触发重排
    assert.ok(props.length && props.every((p) => ['opacity', 'transform', 'translate', 'clip-path'].includes(p)), `${name}: ${props}`);
  }
  assert.match(css, /\.pk-metre-kw \{[^}]*color: var\(--metre-accent/);
  assert.match(css, /html\[data-pinkie-reduce-motion\] \.pk-metre-prompt__text \.pk-metre-ch \{ animation: none !important; opacity: 1 !important; \}/);
  const {home} = homeEnv();
  const tokens = home.tokens('先把[[哪块基石]]落位');
  assert.deepEqual(tokens.filter((t) => t.kw).map((t) => t.ch).join(''), '哪块基石');
  assert.equal(home.charDelay(10), 18);
  assert.ok(home.charDelay(200) * 200 <= 1200, '最长 1.2 秒');
  assert.equal(home.stripMarks('先把[[哪块基石]]落位'), '先把哪块基石落位');
});

// ---------- 第三版：入口是一个按钮；总控台骨架只占位、不发请求 ----------
test('Metre entry is a text-only button; the board skeleton has all slots, placeholders only, and no timers or requests', async () => {
  const switcher = read(INJ + 'laolao-mode-switcher.js');
  assert.match(switcher, /id: "metre"[\s\S]{0,900}plain: true/, 'Metre 的入口不放头像');
  assert.match(switcher, /if \(mode\.plain\) \{[\s\S]{0,200}button\.replaceChildren\(label, arrow\)/);
  const head = read(INJ + 'laolao-head.fragment.html');
  assert.doesNotMatch(head, /laolao-metre-board(?:-data)?\.(?:css|js)/);
  const {metreBoardSources,metreBoardCss}=await import('./helpers/native-metre-board.mjs');
  const {host:board}=await metreBoardSources();
  for (const slot of ['plan','sessions','pending','timeline','changes','runtime','memory','raw']) assert.match(board,new RegExp('\\{id:`'+slot+'`'),slot);
  assert.match(board,/dataset\.metreSlot=`overview`/);
  // The old source's 待接入 marker was its placeholder comment; verify the
  // actual displayed placeholder and skeleton state in the packaged owner.
  assert.match(board,/\bpk-metre-board__body is-placeholder\b[\s\S]{0,150}正在读取/);
  assert.doesNotMatch(board,/setInterval|requestAnimationFrame|gwRequest|fetch\(/,'骨架不轮询、不发请求');
  const css=await metreBoardCss();
  assert.match(css,/html:not\(\[data-laolao-mode=["']?metre["']?\]\)\s+\.pk-metre-board/);
  assert.doesNotMatch(css.replace(/pinkie/gi,''),/#e94f91|#ff7aa2|pink|backdrop-filter/i);
  const skin = read(INJ + 'laolao-metre-skin.css');
  assert.match(skin, /aside\.sidebar::after \{ content: none !important/, '侧栏那条亮线去掉了');
});

test('Metre 背景与背景层叠规则由原生内核加载', async () => {
  for (const file of ['laolao-head.fragment.html', 'regions.json']) {
    assert.doesNotMatch(read(INJ + file), /laolao-metre-backdrop\.(js|css)/);
  }
  // Inspect precisely the packaged backdrop owner, preserving the adjoining
  // skin's unrelated rules. The native palette and layers must still be plain.
  const {metreNativeRules} = await import('./helpers/metre-native-style-subsets.mjs');
  const rules = await metreNativeRules();
  const start = rules.findIndex(r => r.selector === 'html:not([data-laolao-mode="metre"]) .pk-metre-backdrop');
  const end = rules.findIndex((r,i) => i>start && r.selector?.includes('[data-pk-metre-backdrop]') &&
    r.selector.endsWith(':is(aside.sidebar, .sidebar-shell, .shell-nav, .topbar, .dashboard-header)') &&
    /background:\s*var\(--metre-bg\)/.test(r.text));
  assert.ok(start>=0 && end>start,'原生背景层叠样式的边界');
  const owner=rules.slice(start,end+1);
  const css=owner.map(r=>r.text).join('\n');
  assert.doesNotMatch(css.replace(/pinkie/gi, ''), /gradient|box-shadow|filter|#e94f91|pink/i, '不发光、不用渐变、不用碧琪的色');
  assert.equal(owner[0].decl.display,'none','非 Metre 不画背景');
  const day=owner.find(r=>r.selector==='.pk-metre-backdrop')?.decl;
  assert.deepEqual([day?.position,day?.['z-index'],day?.['pointer-events'],day?.['image-rendering']],['fixed','-1','none','pixelated']);
  const palette=r=>Object.fromEntries(Object.entries(r).filter(([k])=>k.startsWith('--bd-')));
  assert.deepEqual(palette(day),{'--bd-off':'#e7e5df','--bd-line':'#dddad3','--bd-note':'#9c988f','--bd-past':'#d2cfc7','--bd-ink':'#4a4741','--bd-accent':'#2f4bb0'});
  const night=owner.find(r=>r.selector?.includes('[data-pinkie-night] .pk-metre-backdrop'))?.decl;
  assert.deepEqual(palette(night),{'--bd-off':'#22221f','--bd-line':'#2d2c29','--bd-note':'#5e5b54','--bd-past':'#363531','--bd-ink':'#a9a59b','--bd-accent':'#8496e6'});
  assert.ok(owner.some(r=>r.decl?.['--pk-metre-backdrop-solid-bg']==='var(--metre-bg)'),'侧栏和控件保留谱纸实底');
  assert.ok(owner.some(r=>r.selector?.includes('.chat-thread') && r.decl?.['--metre-bg']==='transparent' && r.decl?.['background-image']==='none'),'对话区表面让出点阵');
});

// ---------- 11-15 第六版：切换进 Metre 的「预备拍」过场、首页速度记号、看板亮在点阵上 ----------
test('Metre v6: count-in transition is wired into the switcher, declines under reduced motion, never leaves a resident loop', async t => {
  const head = read(INJ + 'laolao-head.fragment.html');
  assert.doesNotMatch(head, /laolao-metre-transition\.js/);
  const switcher = read(INJ + 'laolao-mode-switcher.js');
  assert.match(switcher, /if \(mode\.plain\) \{[\s\S]{0,700}PinkieMetreTransition\?\.play/, 'Metre 走自己的过场');
  const {transitionPage,assertNativeReducedTransition,assertNativeEntryTransition}=await import('./helpers/metre-transition.mjs');
  const page=await transitionPage(t);
  await assertNativeReducedTransition(t,page);
  await assertNativeEntryTransition(t,page);
});

test('Metre v6 home: tempo mark above the prompt, board art drawn on the backdrop, cobalt accent', async t => {
  const page=await homePage(t);
  assert.equal(await page.locator('.pk-metre-prompt__head .pk-metre-tempo').count(),1);
  assert.equal(await page.locator('.pk-metre-tempo__mark').textContent(),'♩ = 72');
  const {metreBoardSources}=await import('./helpers/native-metre-board.mjs');
  assert.match((await metreBoardSources()).host,/pk-metre-quick__art/,'看板卡片的图在看板自己里画（背景不再画）');
  const skin = read(INJ + 'laolao-metre-skin.css');
  const v6 = skin.slice(skin.indexOf('第六版「总谱」'));
  assert.match(v6, /--metre-accent: #2F4BB0;/);
  assert.match(v6, /\.pk-metre-quick__card:hover \{[\s\S]{0,200}background: transparent !important;/, '看板卡片没有卡片底');
});


test('Metre cat reacts to backdrop taps and nods on the beat', async t => {
  // 猫：多一档毛的冷光，几段自己的小动作帧，都是 16×16、最高 8 帧每秒
  const {data:cat} = await nativeCat(t);
  assert.ok(cat.PALETTE.R, '毛的冷光一档');
  assert.ok(cat.STATES.idle.frames[0].join('').includes('R'));
  for (const name of ['nod', 'groom', 'swish', 'perk']) {
    const def = cat.ACTS[name];
    assert.ok(def && def.fps <= 8, name);
    for (const f of def.frames) assert.ok(f.length === 16 && f.every((r) => r.length === 16), name);
  }
  assert.equal(Math.round(cat.ACTS.nod.frames.length / cat.ACTS.nod.fps * 1000), Math.round(60000 / 72), '点头一拍 = ♩=72');
  const page = await catPage(t);
  const observed = await page.evaluate(() => {
    window.dispatchEvent(new Event('pinkie:metre-tap'));
    const scheduled=catProbe.pending?.delay;
    catProbe.fire();
    const canvas=document.querySelector('.pk-metre-perch canvas'), actual=[...canvas.getContext('2d').getImageData(0,0,32,32).data];
    const expected=document.createElement('canvas');expected.width=32;expected.height=32;
    const ctx=expected.getContext('2d'), def=LaolaoMetreCat.ACTS.perk;
    LaolaoMetreCat.draw(ctx,def.frames[Math.floor(def.fps/8)],2,{dark:false});
    return {scheduled,actual,expected:[...ctx.getImageData(0,0,32,32).data]};
  });
  assert.equal(observed.scheduled,0,'背景被点时立即竖耳朵');
  assert.deepEqual(observed.actual,observed.expected,'点背景后得到批准的 perk 帧');
});

test('Metre guide sentence is read-only: clicking it does not put it into the composer', async t=>{
  const page=await homePage(t);
  await page.locator('.agent-chat__composer-combobox textarea').fill('existing draft');
  const line=page.locator('.pk-metre-prompt__text');
  assert.notEqual(await line.getAttribute('role'),'button');
  await line.click();
  assert.equal(await page.locator('.agent-chat__composer-combobox textarea').inputValue(),'existing draft');
});

homeCase('Metre guide sentences: every one has a highlighted keyword, and the English glosses in brackets are not shown', () => {
  const {home, bank} = homeEnv();
  for (const c of bank.categories) for (const s of [...c.user, ...c.fable]) assert.match(s, /\[\[[^\]]+\]\]/, `没有关键词：${s}`);
  assert.equal(home.dropGlosses('被一个阻塞式的等待（Blocking I/O）卡住'), '被一个阻塞式的等待卡住');
  assert.equal(home.dropGlosses('‘拱顶石（Keystone）’'), '‘拱顶石’');
  let seed = 3;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const start = new Date(2026, 10, 17, 15, 0, 0).getTime();
  const history = {};
  for (let i = 0; i < 600; i++) {
    const item = home.pickPrompt({data: bank, now: start + i * 25_000, history, random});
    history[item.key] = start + i * 25_000;
    assert.doesNotMatch(item.text, /（[^（）]*[A-Za-z][^（）]*）/, item.text);
    assert.match(item.text, /\[\[[^\]]+\]\]/, item.text);
  }
});

homeCase('Metre home eggs (greeting, festival, holiday, term, season, memory) carry a highlighted keyword too', () => {
  const {home} = homeEnv();
  const eggs = [];
  for (let hour = 0; hour < 24; hour++) for (const minute of [0, 1]) {
    const now = new Date(2026, 10, 17, hour, minute).getTime();
    eggs.push(...home.eggCandidates({today: {festivals: [{name: '国庆节', kind: 'big'}], term: '立冬', season: 'winter', recent: {category: hour % 2 ? 'open' : 'done', text: '表单[[校验]]', folderName: 'site'}}, now, name: 'C.le.'}));
    eggs.push(...home.eggCandidates({today: {festivals: [], holiday: '国庆节', season: 'autumn'}, now}));
  }
  assert.deepEqual([...new Set(eggs.map((egg) => egg.type))].sort(), ['festival', 'greeting', 'memory', 'season', 'term']);
  for (const egg of eggs) assert.match(egg.text, /\[\[[^\[\]]+\]\]/, egg.text);
  assert.ok(eggs.some((egg) => egg.text.includes('「[[表单校验]]」')));
});

homeCase('Metre on a festival day: the festival egg opens the day and comes up more than any other egg, never twice in a row', () => {
  const {home} = homeEnv();
  let seed = 5;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const today = {festivals: [{name: '国庆节', kind: 'big'}], holiday: '国庆节', season: 'autumn', recent: {category: 'open', text: '表单校验'}};
  const day = {shown: 0, count: 0, types: {}, last: ''};
  const seen = [];
  const start = new Date(2026, 9, 1, 9, 0).getTime();
  for (let i = 0; i < 600; i++) {
    const now = start + i * 60_000;
    const candidates = home.eggCandidates({today, now, eggsToday: day.types, lastType: day.last});
    if (home.shouldEgg({shownToday: day.shown, eggsCount: day.count, candidates, random})) {
      const egg = home.pickEgg(candidates, random, {first: day.shown === 0});
      seen.push(egg.type); day.types[egg.type] = true; day.count += 1; day.last = egg.type;
    } else { seen.push('prompt'); day.last = ''; }
    day.shown += 1;
  }
  assert.equal(seen[0], 'festival', '第一句是节日彩蛋');
  const count = (type) => seen.filter((t) => t === type).length;
  for (const type of ['greeting', 'season', 'memory']) assert.ok(count('festival') > count(type), `${type} ${count(type)} 不该多过节日 ${count('festival')}`);
  assert.ok(count('festival') > 5, `节日彩蛋一天出了 ${count('festival')} 次`);
  for (let i = 1; i < seen.length; i++) assert.ok(!(seen[i] === 'festival' && seen[i - 1] === 'festival'), `第 ${i} 句连着出节日`);
  assert.ok(seen.filter((t) => t !== 'prompt').length / seen.length <= home.EGG_SHARE + 0.01, '彩蛋总数仍不超过三成');
  const plain = {shown: 0};
  const normal = home.eggCandidates({today: {festivals: [], season: 'autumn'}, now: start});
  assert.notEqual(home.shouldEgg({shownToday: plain.shown, eggsCount: 0, candidates: normal, random: () => 0.99}), true, '平常日子第一句不强制出彩蛋');
});

test('idle CPU: the cat wakes only when a frame changes and slows its idle acts when nobody is at the keys', async t => {
  const page=await catPage(t);
  const observed=await page.evaluate(() => {
    const p=catProbe;
    p.time += 601000;
    p.fire(false);
    const sleep={state:__pinkieMetreCat.state,delay:p.pending?.delay};
    const time=p.time;
    p.fire();
    return {sleep,elapsed:p.time-time,delay:p.pending?.delay};
  });
  // 1 fps sleep must not tick eight times a second.
  assert.deepEqual(observed,{sleep:{state:'sleep',delay:1000},elapsed:1000,delay:1000});
  const idle=await catPage(t);
  const gap=await idle.evaluate(()=>{
    const p=catProbe;
    p.time+=61000;
    p.fire(false);
    const start=p.time,target=start+33000; // 20s + fixed .65 × 20s
    // Advance only the actual callback's chosen delays. Both intervening
    // blinks must finish without shifting the next idle-act deadline.
    for(let i=0;i<100 && p.time<target;i++)p.fire();
    const canvas=document.querySelector('.pk-metre-perch canvas'), actual=[...canvas.getContext('2d').getImageData(0,0,32,32).data];
    const expected=document.createElement('canvas');expected.width=32;expected.height=32;
    const ctx=expected.getContext('2d'), def=LaolaoMetreCat.ACTS.nod;
    const index=Math.floor((p.time%(60000/72))/(60000/72)*def.frames.length);
    LaolaoMetreCat.draw(ctx,def.frames[index],2,{dark:false});
    return {elapsed:p.time-start,actual,expected:[...ctx.getImageData(0,0,32,32).data]};
  });
  assert.equal(gap.elapsed,33000,'无人时两次小动作隔 20~40s，固定随机量 .65 得 33s');
  assert.deepEqual(gap.actual,gap.expected,'33s 后实际再开始点头');
  await idle.context().browser().close();
  for (const event of ['pointerdown','pointermove','keydown','wheel']) {
    const active=await catPage(t);
    const after=await active.evaluate(type=>{
      const p=catProbe;
      p.time+=61000;
      p.fire(false);
      const start=p.time;
      // The first unwatched nod finishes, as does the following blink.
      // A scheduled wait >5 s proves the cat is between idle acts.
      for(let i=0;i<100 && (p.pending?.delay||0)<=5000;i++) p.fire();
      const before=p.pending?.delay;
      window.dispatchEvent(new Event(type));
      const kick=p.pending?.delay;
      p.fire();
      return {start,before,kick,next:p.pending?.delay};
    },event);
    assert.ok(after.before>5000,event+' 无人在键盘时拉长等待');
    assert.equal(after.kick,0,event+' 回来时立即重新排拍');
    assert.ok(after.next<=3950,event+' 回到 2~5s 小动作间隔');
    await active.context().browser().close();
  }
});

// ---------- 11-23 在现有设计上打磨：颜色只留一套、总谱字体统一、首页画带让开输入框、全页一个拍子 ----------
test('Metre 11-23 polish: one day and one night colour block, the score board speaks one type voice, the home band clears the composer, one shared beat', async t => {
  const skin = read(INJ + 'laolao-metre-skin.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const roots = [...skin.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /--metre-bg\s*:/.test(m[2])).map((m) => m[1].trim());
  assert.equal(roots.length, 2, '只有日间、深色两段在定 --metre-bg');
  assert.match(roots[1], /\[data-pinkie-night\],\s*html\[data-laolao-mode="metre"\]:not\(#_m1\):not\(#_m2\)\[data-theme="dark"\]$/);
  const {metreBoardCss,metreBoardSources}=await import('./helpers/native-metre-board.mjs');
  const board=await metreBoardCss();
  assert.doesNotMatch(board,/#4F7A5E|#86AF95|#E5EEE7|#1F2A23/i,'做完不再用灰绿');
  assert.match(board,/--metre-v2:\s*#6F8466[;}]/i,'做完是偏绿的灰（11-24，和其他的暖灰拉开）');
  assert.match(board,/\.pk-metre-board__card-head h3\s*\{[^}]*var\(--metre-serif/,'区块标题是衬线');
  assert.match(board,/\.pk-metre-board__en\s*\{[^}]*var\(--metre-mono[^}]*text-transform:\s*uppercase/,'英文小标是等宽大写注记');
  assert.match(board,/@media\s*\(hover:\s*hover\)\s*\{[^}]*\}[^}]*\.pk-mb-score__row:not\(:hover\):not\(:focus-within\) \.pk-mb-score__acts\s*\{\s*opacity:\s*0[;}]/,'每行的按钮悬停才出现，触屏照旧');
  assert.doesNotMatch(board,/\.pk-mb-score__part strong\s*\{[^}]*ellipsis/,'声部标题不截断');
  assert.match(board,/\.pk-mb-score__line\.is-empty\s*\{\s*position:\s*absolute[;}]/,'没有说明文字的行不留空白，按钮浮在右边');
  assert.match((await metreBoardSources()).panel,/`pk-mb-score__line`\+\([\w$]+\.length\?``:` is-empty`\)/);
  const cat=await catPage(t);
  const frames=await cat.evaluate(()=>{
    const p=catProbe;
    const expected=document.createElement('canvas');expected.width=32;expected.height=32;
    const ctx=expected.getContext('2d'), def=LaolaoMetreCat.ACTS.nod;
    const sampled=[];
    for(let i=0;i<6;i++) {
      p.fire();
      const c=document.querySelector('.pk-metre-perch canvas');
      const index=Math.floor((p.time%(60000/72))/(60000/72)*def.frames.length);
      ctx.clearRect(0,0,32,32);
      LaolaoMetreCat.draw(ctx,def.frames[index],2,{dark:false});
      sampled.push({actual:[...c.getContext('2d').getImageData(0,0,32,32).data],expected:[...ctx.getImageData(0,0,32,32).data]});
    }
    return sampled;
  });
  for(const {actual,expected} of frames) assert.deepEqual(actual,expected,'猫点头跟同一个钟');
  const {assertNativeBrandBeat} = await import('./helpers/metre-brand.mjs');
  await assertNativeBrandBeat(t);
});

// ---------- 11-23 动画：灯换状态的过渡、空闲呼吸、总谱滑入滑出和刷新过渡、弹层淡入、关键词那排点 ----------
test('Metre board slides and refreshes', async t => {
  const skin = read(INJ + 'laolao-metre-skin.css');
  for (const name of ['pk-metre-board-in', 'pk-metre-board-out', 'pk-metre-new', 'pk-metre-grow', 'pk-metre-slide', 'pk-metre-pop-in', 'pk-metre-dots']) assert.match(skin, new RegExp(`@keyframes ${name} \\{`), name);
  assert.match(skin, /\[data-metre-pop\] \{[^}]*animation: pk-metre-pop-in 208ms/, '弹层 ¼ 拍淡入');
  assert.match(skin, /\.pk-metre-prompt__text\.is-enter \.pk-metre-kw::after \{ animation: pk-metre-dots 520ms linear var\(--metre-reveal, 0ms\) backwards; \}/);
  assert.match(skin, /html\[data-pinkie-reduce-motion\] \.pk-metre-board, html\[data-pinkie-reduce-motion\] \.pk-metre-board :is\(\.is-new, \.is-moving\) \{ animation: none !important; \}/);
  assert.match(skin, /\[data-pinkie-reduce-motion\] :is\(\[data-metre-pop\], [^)]*\), [^{]*\[data-pinkie-reduce-motion\] \.pk-metre-kw::after \{ animation: none !important; \}/);
  assert.match(skin, /@media \(prefers-reduced-motion: reduce\) \{\n  \.pk-metre-board, \.pk-metre-board :is\(\.is-new, \.is-moving\) \{ animation: none !important; \}/);
  const {metreBoardSources}=await import('./helpers/native-metre-board.mjs');
  const {host:board,panel:data}=await metreBoardSources();
  assert.match(board,/\.classList\.add\(`is-leaving`\)[\s\S]{0,100}[\w$]+\(\)\|\|[\w$]+\.hidden\|\|![\w$]+\(\)\?[\w$]+\(\):[\w$]+=[\w$]+\.setTimeout\(/,'减少动效或不可见时立即隐藏');
  assert.match(board,/addEventListener\(`animationend`[\s\S]{0,220}`pk-metre-board-out`[\s\S]{0,120}\.includes\([\w$]+\.animationName\)&&[\w$]+\(\)/,'滑出后隐藏');
  const fallback=/([\w$]+)=210[,;]/.exec(board);
  assert.ok(fallback,'210ms fallback');
  assert.match(board,new RegExp('setTimeout\\([\\w$]+,'+fallback[1].replaceAll('$','\\$')+'\\)'),'丢失事件也要收尾');
  assert.match(board,/get isOpen\(\)\{return!!\([\w$]+&&![\w$]+\.hidden&&![\w$]+\.classList\.contains\(`is-leaving`\)\)\}/);
  assert.match(data,/\.style\.setProperty\(`--mb-s`/,'声部条从上一次的位置长过去');
  assert.match(data,/\.classList\.add\(`is-moving`\),[\w$]+\.style\.setProperty\(`--mb-dx`/,'「现在」那条线移过去');
  assert.match(data,/!([\w$]+)&&([\w$]+)&&!\2\.has\([\w$]+\)\?`is-new`:``/,'新的小节淡入');
  const page=await homePage(t);
  const reveal=await page.evaluate(()=>({actual:document.querySelector('.pk-metre-prompt__text').style.getPropertyValue('--metre-reveal'),expected:(()=>{const home=__pinkieMetreHome,n=home.tokens(home.current.text).length;return Math.round(n*home.charDelay(n)+320)+'ms';})()}));
  assert.equal(reveal.actual,reveal.expected);
});

// ---------- 11-23 整页进场 / 换页（用户：「整页的进场和换页动画，像 Son Daven」） ----------
test('Metre 11-24 page moments: the count-in lifts the baton and lands the score on the downbeat; a session switch turns the page; home lights and the melodic prompt are called directly; a low band keeps only a staff; reduced motion has none', async t => {
  const {assertNativeEntryTransition}=await import('./helpers/metre-transition.mjs');
  await assertNativeEntryTransition(t);
  assert.doesNotMatch(read(INJ + 'laolao-head.fragment.html'), /laolao-metre-stagefx\.js/);
  const skin = read(INJ + 'laolao-metre-skin.css');
  assert.doesNotMatch(skin, /pk-metre-bars|pk-metre-sweep/, '竖条显出和指挥线让给翻谱');
  assert.match(skin, /\[data-metre-band-low\] canvas\.pk-metre-backdrop \{ visibility: hidden; \}/);
  assert.match(skin, /\[data-metre-enter="home"\] \.agent-chat__input \{ animation: pk-metre-rise 417ms [^;]* 417ms backwards; \}/, '输入框第二个八分音符浮起');
  assert.match(skin, /@media \(prefers-reduced-motion: reduce\) \{\n  [^\n]*\[data-metre-enter\] :is\(\.pk-metre-prompt__head, \.agent-chat__input, \.agent-chat__composer-controls\) \{ animation: none !important; \}/);
});

test('Metre 11-24 native home event handoffs use the shared observer and no private animation loop', async t => {
  const homeFixture=await homePage(t);
  const effects=await homeFixture.evaluate(()=>{
    const home=__pinkieMetreHome, root=document.documentElement;
    const calls=[], direct=[];
    const descriptor=Object.getOwnPropertyDescriptor(window,'PinkieMetreStage');
    const stage=window.PinkieMetreStage;
    // Instrument the actual public stage boundary, not the home implementation.
    // Keep stage effects out of the scheduling probe (stage itself uses RAF).
    Object.defineProperty(window,'PinkieMetreStage',{...descriptor,value:{...stage,turn:()=>calls.push('turn'),lights:()=>calls.push('lights'),melody:()=>calls.push('melody'),finishLine:()=>{}}});
    const raf=window.requestAnimationFrame, interval=window.setInterval, observer=window.MutationObserver;
    window.requestAnimationFrame=(...args)=>{direct.push('raf');return raf.apply(window,args);};
    window.setInterval=(...args)=>{direct.push('interval');return interval.apply(window,args);};
    window.MutationObserver=class extends observer{constructor(...args){direct.push('observer');super(...args);}};
    try {
      root.removeAttribute('data-pinkie-reduce-motion');
      window.dispatchEvent(new Event('pinkie:metre-sweep'));
      const sweep=root.getAttribute('data-metre-enter');
      window.dispatchEvent(new Event('pinkie:session-selected'));
      const transition=document.createElement('div');transition.className='pk-metre-transition';document.body.append(transition);
      window.dispatchEvent(new Event('pinkie:session-selected'));transition.remove();
      root.setAttribute('data-pinkie-reduce-motion','1');window.dispatchEvent(new Event('pinkie:session-selected'));
      root.removeAttribute('data-pinkie-reduce-motion');root.setAttribute('data-laolao-mode','chat');window.dispatchEvent(new Event('pinkie:session-selected'));
      root.setAttribute('data-laolao-mode','metre');
      // Finish a prior entrance before changing the guide sentence.
      window.dispatchEvent(new Event('pinkie:metre-board-open'));home.show();
      const eventCalls=calls.slice();
      // The dispatches above also wake other independently installed owners.
      // Measure the home owner's own synchronous API calls in isolation.
      direct.length=0;calls.length=0;home.enter(false);home.onSwitch();home.show();
      const apiCalls=calls.slice(),apiScheduling=direct.slice();
      direct.length=0;
      const before=Pinkie.domWatch.stats();home.detach();home.attach();const after=Pinkie.domWatch.stats();
      return {sweep,calls:eventCalls,apiCalls,direct:apiScheduling,attachScheduling:direct,sharedObservers:after.createdObservers-before.createdObservers,sharedTimers:after.timerCount-before.timerCount,obsolete:document.querySelector('.pk-metre-sweep')!==null};
    } finally {Object.defineProperty(window,'PinkieMetreStage',descriptor);window.requestAnimationFrame=raf;window.setInterval=interval;window.MutationObserver=observer;}
  });
  assert.deepEqual(effects,{sweep:'home',calls:['lights','turn','melody'],apiCalls:['lights','turn','melody'],direct:[],attachScheduling:['observer'],sharedObservers:1,sharedTimers:0,obsolete:false});
});


test('Metre 11-24 keys and backstage: one key language with every state in day and night, and a backstage band fed only by existing events and methods', async t => {
  const head = read(INJ + 'laolao-head.fragment.html');
  assert.doesNotMatch(head, /<link[^>]+laolao-metre-keys\.css/);
  assert.doesNotMatch(head, /<script[^>]+laolao-metre-backstage\.js/);
  const {metreKeysRules} = await import('./helpers/metre-native-style-subsets.mjs');
  const rules = await metreKeysRules();
  const selectors = rules.map(rule => rule.selector || '');
  for (const state of [':hover:not(:disabled)', ':active:not(:disabled)', ':focus-visible', ':is(:disabled, [aria-disabled="true"])', '[aria-busy="true"]']) assert.ok(selectors.some(sel => sel.includes(state)), '按键状态：' + state);
  const beat = rules.filter(rule => rule.decl?.['animation-name'] === 'pk-mk-beat');
  assert.ok(beat.length > 0, '运行中的拍子线按 ♩=72');
  for (const {decl} of beat) {
    const duration = decl['animation-duration'];
    assert.equal(duration.endsWith('ms') ? Number.parseFloat(duration) : 1000 * Number.parseFloat(duration), 833);
    assert.match(decl['animation-timing-function'], /^steps\(1(?:, end)?\)$/);
    assert.equal(decl['animation-iteration-count'], 'infinite');
  }
  assert.ok(rules.some(rule => rule.at.some(at => at === '@media (prefers-reduced-motion: reduce)')));
  assert.ok(selectors.some(sel => sel.includes('[data-pinkie-reduce-motion]')));
  assert.ok(rules.some(rule => rule.selector?.includes(':is([data-theme="dark"], [data-pinkie-night])') && rule.decl?.['--mk-wait']), '日夜两套');
  assert.ok(rules.every(rule => !rule.important?.length), '不加强制覆盖');
  for (const sel of selectors.filter(Boolean)) assert.ok(/html\[data-laolao-mode="metre"\]/.test(sel) || sel === '.pk-metre-backstage', '只在 Metre 下：' + sel);
  const {assertNativeBackstageContract}=await import('./helpers/metre-native-backstage.mjs');
  await assertNativeBackstageContract(t);
  assert.ok(!rules.some(rule => rule.selector?.includes('[data-metre-bs] .agent-chat__composer-shell') && rule.decl?.['margin-bottom'] === '24px'), 'the second-row reservation is removed');
  // The active pane's engine RPC, board bridge, resync chat.history and
  // both 3s/2s alignment windows are exercised by metre-backstage-sync and
  // metre-bar-e2e on the actual installed native owner.
  const seg = rules.find(rule => rule.selector?.endsWith('.pk-bs__seg > span'))?.decl;
  assert.deepEqual(seg, {'min-width':'0px','overflow-x':'hidden','overflow-y':'hidden','text-overflow':'ellipsis','line-height':'16px'}, '格子放不下时省略号，不挤出格子；行高装得下中文字头');
  assert.ok(rules.some(rule => rule.selector?.endsWith('.shell:not(.shell--nav-drawer-open) > .shell-nav-backdrop') && rule.decl?.display === 'none'), '收着的导航遮罩不占位置');
  assert.ok(rules.some(rule => rule.selector?.endsWith('[data-metre-board="overlay"] :is(.agent-chat__input, .pk-run, .pk-metre-cat--full)') && rule.decl?.visibility === 'hidden'), '浮层总谱打开时输入框让位');
  const {metreBoardSources}=await import('./helpers/native-metre-board.mjs');
  assert.match((await metreBoardSources()).host,/\.style\.bottom=`var\(--metre-bs-room, 0px\)`/);
  // 第 5 条：日夜每一格字对底 ≥ 4.5:1、色块对底 ≥ 3:1
  const lum = (hex) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((m, n) => n - m); return (hi + 0.05) / (lo + 0.05); };
  const palettes = rules.filter(rule => rule.decl?.['--bs-chip']);
  assert.equal(palettes.length, 2, '日夜两份状态色板');
  for (const {decl} of palettes) {
    const v = name => {const value = decl['--bs-' + name]; assert.match(value, /^#[0-9a-f]{6}$/i, name); return value;};
    for (const t of ['ink', 'muted', 'run-t', 'wait-t', 'fail-t']) assert.ok(ratio(v(t), v('chip')) >= 4.5, t + ' 字对底 ≥ 4.5:1');
    for (const q of ['run', 'wait', 'fail', 'ok', 'off']) assert.ok(ratio(v(q), v('chip')) >= 3, q + ' 色块对底 ≥ 3:1');
  }
  assert.ok(rules.some(rule => rule.selector?.endsWith('.pk-metre-backstage:not([hidden])') && rule.decl?.display === 'inline-flex'));
});
