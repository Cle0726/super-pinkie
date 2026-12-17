// 考场暂停、暂离同步落盘、隔夜恢复、防休眠误交卷与放弃草稿的端到端行为测试（前端 DOM + 后端 GameExam）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function makeExamDomHarness({initialPapers, startResp, saveHook, submitHook, bossState} = {}) {
  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this._text = '';
      this.children = [];
      this.parentNode = null;
      this.dataset = {};
      this.attrs = {};
      this.style = {};
      this.listeners = new Map();
      this.disabled = false;
      this.hidden = false;
      this.value = '';
      this.tabIndex = 0;
    }
    get textContent() { return this._text || this.children.map(c => c.textContent).join(''); }
    set textContent(v) { this._text = String(v ?? ''); this.children = []; }
    get innerHTML() { return this._text; }
    set innerHTML(v) { this._text = String(v ?? ''); }
    contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
    get isConnected() { let p = this; while (p) { if (p === doc.body || p === deskRoot) return true; p = p.parentNode; } return false; }
    get lastChild() { return this.children[this.children.length - 1] || null; }
    get classList() {
      const self = this;
      return {
        add(...cs) { const s = new Set(self.className.split(/\s+/).filter(Boolean)); cs.forEach(c => s.add(c)); self.className = [...s].join(' '); },
        remove(...cs) { const s = new Set(self.className.split(/\s+/).filter(Boolean)); cs.forEach(c => s.delete(c)); self.className = [...s].join(' '); },
        contains(c) { return self.className.split(/\s+/).includes(c); },
        toggle(c, on) { const has = this.contains(c); const next = on === undefined ? !has : Boolean(on); if (next) this.add(c); else this.remove(c); return next; },
      };
    }
    append(...nodes) { for (const n of nodes) { if (n == null) continue; if (typeof n === 'string') this._text += n; else { n.parentNode = this; this.children.push(n); } } }
    replaceChildren(...nodes) { this.children.forEach(c => { c.parentNode = null; }); this.children = []; this._text = ''; this.append(...nodes); }
    remove() { if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); this.parentNode = null; } }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; if (k.startsWith('data-')) delete this.dataset[k.slice(5)]; }
    hasAttribute(k) { return k in this.attrs; }
    addEventListener(ev, fn) { if (!this.listeners.has(ev)) this.listeners.set(ev, []); this.listeners.get(ev).push(fn); }
    removeEventListener(ev, fn) { const arr = this.listeners.get(ev) || []; const i = arr.indexOf(fn); if (i >= 0) arr.splice(i, 1); }
    dispatchEvent(ev) { for (const fn of [...(this.listeners.get(ev.type) || [])]) fn(ev); }
    click() { if (this.disabled) return; this.dispatchEvent({type: 'click', currentTarget: this, target: this, preventDefault() {}, stopPropagation() {}}); }
    focus() { doc.activeElement = this; }
    scrollIntoView() {}
    querySelectorAll(sel) {
      const out = [];
      const matchOne = (node, part) => (part.startsWith('.') ? part.slice(1).split('.').every(c => node.classList.contains(c)) : part === node.tagName.toLowerCase());
      const matchChain = (node, chain) => {
        const segs = chain.trim().split(/\s+/);
        if (!matchOne(node, segs[segs.length - 1])) return false;
        let idx = segs.length - 2, p = node.parentNode;
        while (idx >= 0 && p) { if (matchOne(p, segs[idx])) idx--; p = p.parentNode; }
        return idx < 0;
      };
      const chains = sel.split(',');
      const walk = n => { for (const c of n.children) { if (chains.some(ch => matchChain(c, ch))) out.push(c); walk(c); } };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const deskRoot = new El('div');
  const host = new El('div');
  deskRoot.append(host);
  const doc = {
    body: deskRoot,
    documentElement: new El('html'),
    hidden: false,
    activeElement: null,
    listeners: new Map(),
    getElementById(id) { return id === 'pinkie-study-desk' ? deskRoot : null; },
    createElement(tag) { return new El(tag); },
    createTextNode(t) { const n = new El('#text'); n._text = String(t); return n; },
    addEventListener(ev, fn) { if (!this.listeners.has(ev)) this.listeners.set(ev, []); this.listeners.get(ev).push(fn); },
    removeEventListener(ev, fn) { const a = this.listeners.get(ev) || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
  };

  let fakeNow = Date.parse('2026-12-01T04:00:00Z');
  const intervals = [];
  const storage = new Map();
  const rpcLog = [];
  let registeredView = null;

  const sandbox = {
    console, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise,
    encodeURIComponent, decodeURIComponent,
    Date: class FakeDate extends Date {
      constructor(...a) { super(...(a.length ? a : [fakeNow])); }
      static now() { return fakeNow; }
    },
    setInterval(fn, ms) { const rec = {fn, ms, cleared: false}; intervals.push(rec); return rec; },
    clearInterval(rec) { if (rec) rec.cleared = true; },
    setTimeout(fn) { return {fn}; },
    clearTimeout() {},
    requestAnimationFrame(fn) { fn(); },
    CustomEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
    document: doc,
    speechSynthesis: {getVoices: () => [], cancel() {}},
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.window.removeEventListener = () => {};
  sandbox.window.__pinkieStudyDesk = {
    registerView(name, spec) { registeredView = {name, spec}; },
    go() {},
    pane: () => ({state: {}}),
  };
  sandbox.window.__pinkieGame = {
    manifest: async () => ({}),
    forms: async () => ({}),
    state: async () => ({}),
    hud() {},
    art: () => '',
    toast() {},
    async call(method, params) {
      rpcLog.push({method, params: JSON.parse(JSON.stringify(params || {}))});
      if (method === 'boss.state') return bossState || {name: '巴别兽', phase: 'normal', hpPercent: 50, gap: 10, daysLeft: 12};
      if (method === 'exam.papers') return initialPapers();
      if (method === 'exam.start') return startResp();
      if (method === 'exam.save') {
        if (saveHook) await saveHook(params);
        return {savedAt: fakeNow, remainingMs: params.remainingMs, paused: params.paused, overtime: params.overtime};
      }
      if (method === 'exam.abandon') return {abandoned: true, attemptId: params.attemptId};
      if (method === 'exam.submit' && submitHook) await submitHook(params);
      if (method === 'exam.submit') return {attemptId: params.attemptId, status: 'grading'};
      return {};
    },
  };

  // 按应用的真实入口顺序加载；漏登记或依赖次序出错也会在这里失败。
  const head = fs.readFileSync(new URL('../ui/injections/laolao-head.fragment.html', import.meta.url), 'utf8');
  const files = [...head.matchAll(/src="\/(laolao-game-exam(?:-[a-z-]+)?\.js)\?v=@hash"/g)];
  for (const [, file] of files) {
    const code = fs.readFileSync(new URL('../ui/injections/' + file, import.meta.url), 'utf8');
    vm.runInNewContext(code, sandbox, {filename: file});
  }

  return {
    deskRoot,
    host,
    rpcLog,
    intervals,
    storage,
    api: sandbox.window.__pinkieGameExam,
    now: () => fakeNow,
    advance: ms => { fakeNow += ms; },
    async mount() {
      const rt = await registeredView.spec.mount(host, {});
      return {rt, page: sandbox.window.__pinkieGameExam._page};
    },
  };
}

const SAMPLE_PAPER = {
  kind: 'real',
  sections: [{
    id: 'vocab',
    title: 'Part II',
    timeMin: 15,
    instructions: '',
    parts: [{id: 'A', kind: 'choice', note: ''}],
    items: [{id: 'vocab-A-1', kind: 'choice', part: 'A', points: 1, no: 1, prompt: 'Q1', options: ['a', 'b', 'c', 'd']}],
  }],
};

test('考场前端：进入 00:00 未交卷记录绝不自动结算，支持加时、休眠自动暂停、先落盘再离场、放弃草稿', async () => {
  let saveBarrier = null;
  let nextStart = null;
  const h = makeExamDomHarness({
    initialPapers: () => ({
      papers: [],
      real: [{
        paperId: 'real-2025-06', kind: 'real', year: 2025, month: 6, title: '2025年6月真题',
        audio: true, items: 1, attempts: 1, open: true, openAttemptId: 'att-1',
        openDone: 1, openRemainingMs: 0, openSavedAt: h.now() - 86400000,
      }],
      format: {sections: []},
    }),
    startResp: () => nextStart,
    saveHook: async () => {
      if (saveBarrier) { const b = saveBarrier; saveBarrier = null; await b; }
    },
  });

  const {page} = await h.mount();

  // 1) 重进已归零的未交卷记录：不得自动交卷，必须弹出时间到选择框
  nextStart = {
    attemptId: 'att-expired', paper: SAMPLE_PAPER, endsAt: h.now(), remainingMs: 0,
    durationMs: 120 * 60000, paused: false, overtime: false, answers: {'vocab-A-1': 1},
    meta: {cur: 0}, savedAt: h.now() - 1000, resumed: true, title: '2025年6月真题',
  };
  h.rpcLog.length = 0;
  await page.begin({paperId: 'real-2025-06', title: '2025年6月真题'});
  assert.equal(h.rpcLog.some(x => x.method === 'exam.submit'), false, '进入 00:00 未交卷记录绝不能自动交卷');
  const timeUpModal = h.deskRoot.querySelector('.pke-timeup');
  assert.ok(timeUpModal, '应弹出「上次倒计时已到 00:00」选择弹窗');

  // 2) 点击「加时 15 分钟」：正确加到 15:00 且不会被前面并发的 flush(0) 覆盖回去
  const extBtn = timeUpModal.querySelectorAll('button').find(b => b.textContent === '加时 15 分钟');
  assert.ok(extBtn);
  extBtn.click();
  await new Promise(r => setTimeout(r, 20));
  const extSave = h.rpcLog.filter(x => x.method === 'exam.save').at(-1);
  assert.equal(extSave.params.remainingMs, 15 * 60000);
  assert.equal(extSave.params.paused, false);
  assert.equal(h.deskRoot.querySelector('.pke-timer b').textContent, '15:00');

  // 3) 模拟电脑合盖休眠 3 小时：自动暂停并保留 15:00，不吞时间、不自动交卷
  const tickRec = h.intervals.filter(x => !x.cleared && x.ms === 1000).at(-1);
  h.advance(3 * 3600000);
  tickRec.fn();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(h.rpcLog.some(x => x.method === 'exam.submit'), false, '休眠后绝不能自动交卷');
  assert.ok(h.deskRoot.querySelector('.pke-pause-ov'), '休眠回来应弹出暂停遮罩');
  assert.equal(h.deskRoot.querySelector('.pke-timer b').textContent, '15:00');
  const sleepSave = h.rpcLog.filter(x => x.method === 'exam.save').at(-1);
  assert.equal(sleepSave.params.paused, true);
  assert.equal(sleepSave.params.remainingMs, 15 * 60000);

  // 4) 点「离开考场」且保存慢时：必须等 exam.save 完成后再刷新大厅（exam.papers）
  let releaseSave;
  saveBarrier = new Promise(r => { releaseSave = r; });
  h.rpcLog.length = 0;
  const leaveBtn = h.deskRoot.querySelector('.pke-pause-ov').querySelectorAll('button').find(b => b.textContent === '离开考场');
  leaveBtn.click();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(h.rpcLog.some(x => x.method === 'exam.papers'), false, '保存未完成前不能提前刷新大厅');
  releaseSave();
  await new Promise(r => setTimeout(r, 20));
  const saveIdx = h.rpcLog.findIndex(x => x.method === 'exam.save');
  const papersIdx = h.rpcLog.findIndex(x => x.method === 'exam.papers');
  assert.ok(saveIdx >= 0 && papersIdx > saveIdx, '应先落盘再回到大厅刷新');

  // 5) 大厅「未交卷」横幅点「放弃」→ 确认放弃：调用 exam.abandon 且不触发 exam.submit
  const dropBtn = h.host.querySelector('.pke-resume .pke-danger');
  assert.ok(dropBtn);
  h.rpcLog.length = 0;
  dropBtn.click();
  const confirmDrop = h.deskRoot.querySelector('.pke-lobby-modal .pkg-btn');
  confirmDrop.click();
  await new Promise(r => setTimeout(r, 20));
  assert.ok(h.rpcLog.some(x => x.method === 'exam.abandon' && x.params.attemptId === 'att-1'));
  assert.equal(h.rpcLog.some(x => x.method === 'exam.submit'), false);
});

test('写作题原卷排版：识别 Directions / 中文要点 / 参考词汇 / 英文表格（含双栏与分组标题）且不丢文字，CSS 保留换行', () => {
  const h = makeExamDomHarness({initialPapers: () => ({papers: [], real: [], format: {sections: []}}), startResp: () => ({})});
  const sampleForm = [
    'Directions: This part is to test your ability to do practical writing. You are required to fill in a Lost and Found Form according to the following information given in Chinese.',
    '',
    '说明：假设你是李明，于2025年12月10日在某酒店大堂丢失一个钱包。根据以下内容填写表格。',
    '内容如下：',
    '入住的房间：502',
    '联系电话号码：12345**3488',
    '1. 黑色钱包，内有两张信用卡',
    '',
    'Words for reference：',
    '钱包 wallet    大堂 lobby',
    '',
    'Lost and Found Form',
    'The type of item(s) you lost: wallet',
    'Room number: (1) ____    Date of loss: 12/10/2025',
    'Contact and shipping information',
    'First name: (2) ____',
    'Enter details about where your item was last seen: ____',
  ].join('\n');

  const blocks = h.api.parseWritingPrompt(sampleForm);
  assert.deepEqual(Array.from(blocks, b => b.type), ['directions', 'brief', 'words', 'form']);
  assert.equal(blocks[3].title, 'Lost and Found Form');

  const dom = h.api.renderWritingPrompt(sampleForm);
  assert.ok(dom.querySelector('.pke-wr-dir'), '应有 Directions 区块');
  assert.ok(dom.querySelector('.pke-wr-brief'), '应有中文说明区块');
  assert.equal(dom.querySelectorAll('.pke-wr-word').length, 2, '参考词汇应拆分成独立词条');
  assert.equal(dom.querySelector('.pke-wr-form__title').textContent, 'Lost and Found Form');
  assert.equal(dom.querySelectorAll('.pke-wr-subhead').length, 1, '表单内分组标题应单独渲染');
  assert.equal(dom.querySelectorAll('.pke-wr-row.is-two').length, 1, '双栏行应渲染成两列');
  assert.equal(dom.querySelectorAll('.pke-wr-blank').length, 3, '编号空位与开放填写空位应全部渲染');
  assert.ok(dom.querySelector('.pke-wr-field.is-area'), '长句描述题应渲染成上下堆叠的书写区');
  assert.ok(dom.querySelector('.pke-wr-bullet'), '编号要点应渲染成悬挂缩进列表项');
  for (const needle of ['李明', '502', '12345**3488', '钱包 wallet', '大堂 lobby', 'Lost and Found Form', '(1)', '(2)', 'Contact and shipping information']) {
    assert.ok(dom.textContent.includes(needle), `不得丢失文字：${needle}`);
  }

  // 非表格类短文写作（如便条/邀请信）：不误判为英文表格，正常分段与要点展示
  const sampleNote = '说明：给同学写一张便条。\n1. 说明目的；\n2. 约定周五下午三点。';
  assert.deepEqual(Array.from(h.api.parseWritingPrompt(sampleNote), b => b.type), ['brief']);

  // CSS 回归：全局考题题干与成绩报告参考答案必须保留换行，不能黏成一团
  const css = fs.readFileSync(new URL('../ui/injections/laolao-game-exam.css', import.meta.url), 'utf8');
  assert.match(css, /\.pke-item__q\{[^}]*white-space:pre-wrap/);
  assert.match(css, /\.pke-note p[^{]*\{[^}]*white-space:pre-wrap/);

  // 交互式表格填空：为 (1)、(2) 与底部长段生成对应输入框/多行框，支持序列化与无损回显
  const changes = [];
  const form = h.api.createWritingForm(sampleForm, {interactive: true, onChange: v => changes.push(v)});
  assert.equal(form.hasForm, true);
  assert.equal(form.slots.length, 3, '(1)、(2) 两个短输入框 + 底部 1 个多行书写框');
  assert.equal(form.slots[0].num, '1');
  assert.equal(form.slots[1].num, '2');
  assert.equal(form.slots[2].multiline, true);
  assert.equal(form.node.querySelectorAll('.pke-wr-inp').length, 2, '表格内应渲染 2 个行内输入框');
  assert.equal(form.node.querySelectorAll('.pke-wr-ta').length, 1, '表格内应渲染 1 个段落书写框');
  form.slots[0].ctrl.value = '502';
  form.slots[0].ctrl.dispatchEvent({type: 'input'});
  form.slots[1].ctrl.value = 'Ming';
  form.slots[1].ctrl.dispatchEvent({type: 'input'});
  form.slots[2].ctrl.value = 'I lost my black wallet in the hotel lobby.';
  form.slots[2].ctrl.dispatchEvent({type: 'input'});
  const saved = form.getValue();
  assert.ok(changes.at(-1) === saved);
  assert.match(saved, /\(1\) Room number: 502/);
  assert.match(saved, /\(2\) First name: Ming/);
  assert.match(saved, /I lost my black wallet in the hotel lobby\./);

  // 无损恢复（重进考场 / 只读整卷回看）
  const restored = h.api.createWritingForm(sampleForm, {interactive: true, value: saved});
  assert.equal(restored.getValue(), saved, '重新进入考场应逐空完整恢复');
  const ro = h.api.createWritingForm(sampleForm, {interactive: true, readOnly: true, value: saved});
  assert.equal(ro.getValue(), saved, '整卷预览只读模式应逐空回显作答');

  // 兼容旧版单大框手写答案：不丢文字，兜底放入正文书写框
  const legacy = h.api.createWritingForm(sampleForm, {interactive: true, value: 'Legacy free-form essay text'});
  assert.equal(legacy.slots[2].get(), 'Legacy free-form essay text');
});

const offline = () => { throw new Error('连接断开'); };
const settleRpc = () => new Promise(resolve => setImmediate(resolve));

async function openInterrupted({saveHook, submitHook, left = 10000, local, answers = {'vocab-A-1': 1}} = {}) {
  const draftKey = 'pinkie.exam.draft.interrupted';
  const h = makeExamDomHarness({
    saveHook, submitHook,
    initialPapers: () => ({papers: [], real: [], format: {sections: []}}),
    startResp: () => ({
      attemptId: 'interrupted', paper: SAMPLE_PAPER, remainingMs: left, answers,
      meta: {cur: 0, flags: [], audioTime: 2}, savedAt: 200, resumed: true,
    }),
  });
  if (local) h.storage.set(draftKey, JSON.stringify(local));
  const {page} = await h.mount();
  await page.begin({paperId: 'interrupted'});
  await settleRpc();
  const click = text => {
    const button = h.deskRoot.querySelectorAll('button').find(b => b.textContent === text);
    assert.ok(button, '找不到按钮：' + text);
    button.click();
  };
  h.rpcLog.length = 0;
  return {h, click, draftKey};
}

test('交卷前存档中断：不交旧答案；用户重试保存成功后只交一次', async () => {
  let broken = true;
  const {h, click, draftKey} = await openInterrupted({saveHook() { if (broken) offline(); }});
  click('交卷');
  h.deskRoot.querySelector('.pke-modal .pkg-btn').click();
  await settleRpc();
  assert.ok(h.rpcLog.some(x => x.method === 'exam.save'));
  assert.equal(h.rpcLog.filter(x => x.method === 'exam.submit').length, 0);
  assert.ok(h.storage.has(draftKey));
  assert.ok(h.deskRoot.querySelector('.pke-hall'));
  broken = false;
  click('交卷');
  h.deskRoot.querySelector('.pke-modal .pkg-btn').click();
  await settleRpc();
  assert.equal(h.rpcLog.filter(x => x.method === 'exam.submit').length, 1);
  assert.equal(h.storage.has(draftKey), false);
});

test('归零后明确点立即交卷但提交失败，必须保留答卷且不进入成绩页', async () => {
  const {h, click, draftKey} = await openInterrupted({left: 0, submitHook: offline});
  click('立即交卷');
  await settleRpc();
  assert.equal(h.rpcLog.filter(x => x.method === 'exam.submit').length, 1);
  assert.equal(h.rpcLog.filter(x => x.method === 'exam.result').length, 0);
  assert.ok(h.storage.has(draftKey));
  assert.ok(h.deskRoot.querySelector('.pke-timeup'));
});

test('暂离保存被拒：不回大厅，保留本地草稿并允许重试', async () => {
  const {h, click, draftKey} = await openInterrupted({saveHook: offline});
  click('暂离');
  click('保存并暂停离开');
  await settleRpc();
  assert.ok(h.deskRoot.querySelector('.pke-hall'));
  assert.ok(h.storage.has(draftKey));
  assert.equal(h.rpcLog.filter(x => x.method === 'exam.papers').length, 0);
  assert.equal(h.deskRoot.querySelector('.pke-modal .pkg-btn').disabled, false);
});

test('恢复用最新的完整快照：旧机草稿不回填服务端已清空的答案，反向也一样', async () => {
  for (const useLocal of [false, true]) {
    const old = {'vocab-A-1': 0};
    const {h, click} = await openInterrupted({
      answers: useLocal ? old : {},
      local: {at: useLocal ? 300 : 100, answers: useLocal ? {} : old, flags: ['vocab-A-1'], audioTime: 15},
    });
    click('暂停');
    await settleRpc();
    const payload = h.rpcLog.find(x => x.method === 'exam.save')?.params;
    assert.deepEqual(payload.answers, {});
    assert.deepEqual(payload.meta.flags, useLocal ? ['vocab-A-1'] : []);
    assert.equal(payload.meta.audioTime, useLocal ? 15 : 2);
  }
});

test('真实成绩：空白不提交，显式零分可提交，已记录后不再给出填写入口', async () => {
  const bossState = {daysLeft: 0, phase: 'final'};
  const h = makeExamDomHarness({initialPapers: () => ({papers: []}), bossState});
  await h.mount();
  const row = h.host.querySelector('.pke-real__row');
  const button = row.querySelector('button');
  const submitted = () => h.rpcLog.filter(x => x.method === 'boss.realScore').map(x => x.params.score);
  button.click();
  assert.deepEqual(submitted(), []);
  row.querySelector('input').value = '0';
  button.click();
  assert.deepEqual(submitted(), [0]);
  bossState.phase = 'done';
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.host.querySelector('.pke-real__row'), null);
  assert.match(h.host.querySelector('.pke-real').textContent, /已记录/);
});
