// Actual compiled permission owner, used with an isolated native shell and
// Node-owned fake gateway replies. No private runtime logic is duplicated.
import {test,before,after,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {bootMetrePermFixture,permFixtureOrigin} from './helpers/native-perm-fixture.mjs';

const SK='agent:metre:dashboard:t1';
const SK2='agent:metre:dashboard:t2';
const RESUME_OFF='pinkie.metre.autoResume.off';
const RealDate=Date;
const at=(y,m,d,h,min,s=0)=>new RealDate(y,m-1,d,h,min,s,0).getTime();
const plain=v=>JSON.parse(JSON.stringify(v));
let browser;let contexts=[];
before(async()=>{browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');});
afterEach(async()=>{for(const context of contexts.splice(0))await context.close();});
after(async()=>{await browser?.close();});

async function boot({now=at(2026,3,5,12,0),mode='metre',sk=SK,responses={}}={}) {
  // Each scenario has independent state; release the completed preceding fixture.
  for(const previous of contexts.splice(0))await previous.close();
  const context=await browser.newContext({viewport:{width:1200,height:800}});
  contexts.push(context);
  const p=await context.newPage();
  await p.clock.install({time:new Date(now)});
  const calls=[];
  const table={
    'exec.approvals.get':()=>({hash:'h1',file:{version:1,defaults:{},agents:{}}}),
    'exec.approvals.set':p=>({hash:'h2',file:p.file}),
    'pinkie.metre.planMode.get':()=>({on:false}),
    'pinkie.plan.get':()=>({plan:null}),
    'usage.status':()=>({providers:[]}),
    'sessions.usage':()=>({sessions:[]}),
    'pinkie.project.bind':()=>({binding:{}}),
    'pinkie.model.failure':()=>({failure:null}),
    'chat.send':()=>({ok:true}),
    ...responses,
  };
  await p.exposeBinding('permFixtureRequest',async(_source,method,params)=>{
    calls.push({method,params:plain(params||{})});
    const f=table[method];if(!f)throw Error('unknown method: '+method);return await f(params||{});
  });
  await permFixtureOrigin(p,`<!doctype html><html data-laolao-mode="${mode}"><body><div class="chat-main"><openclaw-chat-pane></openclaw-chat-pane><div class="agent-chat__input"><div class="agent-chat__composer-controls"><button class="pk-eng-chip">Metre</button></div></div></div><openclaw-exec-approval><div class="exec-approval-card"><div class="exec-approval-title"></div><div class="exec-approval-sub"></div><div class="exec-approval-actions"></div></div></openclaw-exec-approval></body></html>`);
  await p.evaluate(sk=>{
    document.querySelector('openclaw-chat-pane').state={sessionKey:sk};
    window.__permPending=0;
    window.__laolaoSidebar={gwRequest:async(m,q)=>{window.__permPending++;try{return await window.permFixtureRequest(m,q);}finally{window.__permPending--;}},toast(){}};
    // Observe requested long delays and actual cancellation, without changing
    // the compiled callbacks or testing a copied timer implementation.
    const set=window.setTimeout.bind(window),clear=window.clearTimeout.bind(window);
    const timers=window.__permTimers=[];
    window.setTimeout=(fn,ms,...a)=>{const row={ms,cleared:false,id:null};const id=set((...args)=>{row.cleared=true;return typeof fn==='function'&&fn(...args)},ms,...a);row.id=id;if(ms>=20000)timers.push(row);return id;};
    window.clearTimeout=id=>{for(const t of timers)if(t.id===id)t.cleared=true;return clear(id);};
  },sk);
  await bootMetrePermFixture(p);
  await p.clock.pauseAt(new Date(now+10000));
  await p.clock.setFixedTime(now);
  const settle=async()=>{for(let i=0;i<100;i++){await new Promise(r=>setImmediate(r));if(await p.evaluate(()=>window.__permPending===0))return;}throw Error('fake gateway requests did not settle');};
  const emit=async(event,payload)=>{await p.evaluate(({event,payload})=>window.dispatchEvent(new CustomEvent('pinkie:gateway-event',{detail:{event,payload}})),{event,payload});await settle();};
  const open=async()=>{
    const info=await p.evaluate(()=>{
      const old=document.querySelector('.pk-perm-pop');
      if(old){document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));}
      document.querySelector('.pk-perm-chip--stat').click();
      document.querySelector('.pk-perm-pop--more .pk-perm-pop__item').click();
      const pop=document.querySelector('.pk-perm-pop--detail');
      const rows=Object.fromEntries([...pop.querySelectorAll('.pk-perm-pop__row')].map(r=>[r.children[0].textContent,r.children[1].textContent]));
      return {rows,plan:pop.querySelector('.pk-perm-pop__plan .pk-perm-pop__k')?.textContent||'',now:pop.querySelector('.pk-perm-bar')?.getAttribute('aria-valuenow')||'',max:pop.querySelector('.pk-perm-bar')?.getAttribute('aria-valuemax')||'',width:pop.querySelector('.pk-perm-bar i')?.style.width||'',fail:pop.querySelector('.pk-perm-pop__fail span')?.textContent||'',resume:pop.querySelector('.pk-perm-pop__resume span')?.textContent||'',buttons:[...pop.querySelectorAll('button')].map(b=>b.textContent)};
    });
    return {...info,click:label=>p.evaluate(label=>[...document.querySelectorAll('.pk-perm-pop button')].find(b=>b.textContent===label).click(),label)};
  };
  return {calls,api:{LEVELS:await p.evaluate(()=>window.PinkieMetrePerm.LEVELS)},
    map:{set:(k,v)=>p.evaluate(([k,v])=>localStorage.setItem(k,v),[k,v]),has:k=>p.evaluate(k=>localStorage.getItem(k)!==null,k),get:k=>p.evaluate(k=>localStorage.getItem(k),k)},
    setThrowGet:v=>p.evaluate(v=>{if(v)Storage.prototype.getItem=()=>{throw Error('get')};},v),
    setMode:m=>p.evaluate(m=>{document.documentElement.dataset.laolaoMode=m},m),
    respond:(m,fn)=>{table[m]=fn;},
    refresh:()=>p.evaluate(()=>window.PinkieMetrePerm.refresh()),
    levelOf:file=>p.evaluate(file=>window.PinkieMetrePerm.levelOf(file),file),
    setLevel:id=>p.evaluate(id=>window.PinkieMetrePerm.setLevel(id),id),
    snapshot:()=>p.evaluate(()=>window.PinkieMetrePerm.snapshot()),
    sent:()=>calls.filter(c=>c.method==='chat.send'),
    advance:async ms=>{await p.clock.fastForward(ms);await settle();},
    mark:()=>p.evaluate(()=>window.__permTimers.length),fresh:since=>p.evaluate(since=>window.__permTimers.slice(since).filter(t=>!t.cleared),since),
    stat:()=>p.evaluate(()=>{const chip=document.querySelector('.pk-perm-chip--stat');return {text:chip?.querySelector('.pk-eng-chip__name')?.textContent??'',tone:chip?.dataset.tone||''};}),
    open,
    error:async({key=sk,resetAt,kind='account'}={})=>{table['pinkie.model.failure']=()=>({failure:kind==null?null:{kind,resetAt}});await emit('chat',{sessionKey:key,state:'error'});},
    startRun:key=>emit('agent',{sessionKey:key??sk,stream:'lifecycle',data:{phase:'start'}}),
  };
}
const usage = (over = {}) => ({
  sessions: [{
    key: SK, model: 'hy4flash-free', modelProvider: 'workbuddy',
    usage: {input: 12000, output: 3400, totalTokens: 15400, totalCost: 0.0123, firstActivity: at(2026, 3, 5, 9, 5, 59), ...over},
  }],
});
const quota = (windows, provider = {displayName: 'Claude', provider: 'anthropic'}) => ({providers: [{...provider, windows}]});

test('放手程度：缺省是自动，代理盖过默认，对不上才是自定义', async () => {
  const env = await boot();
  const {levelOf} = env;
  assert.equal(await levelOf(null), 'auto');
  assert.equal(await levelOf({}), 'auto');
  assert.equal(await levelOf({defaults: {security: 'deny', ask: 'off'}}), 'off');
  assert.equal(await levelOf({defaults: {security: 'allowlist', ask: 'on-miss'}, agents: {metre: {}}}), 'ask');
  assert.equal(await levelOf({defaults: {security: 'deny', ask: 'off'}, agents: {metre: {security: 'full', ask: 'off'}}}), 'auto', '代理自己的档盖过默认');
  assert.equal(await levelOf({agents: {metre: {ask: 'off'}}, defaults: {security: 'deny'}}), 'off', '代理没写的那一项才回退到默认');
  assert.equal(await levelOf({agents: {metre: {security: 'allowlist', ask: null}}, defaults: {ask: 'on-miss'}}), 'ask', 'null 跟没写一样');
  assert.equal(await levelOf({agents: {metre: {security: '', ask: 'off'}}}), 'custom', '空字符串不算没写');
  assert.equal(await levelOf({agents: {metre: {security: 'full', ask: 'always'}}}), 'custom');
  assert.deepEqual(plain(env.api.LEVELS.map((l) => [l.id, l.security, l.ask])), [
    ['auto', 'full', 'off'], ['ask', 'allowlist', 'on-miss'], ['off', 'deny', 'off'],
  ]);
});

test('改档只写 Metre 的 security / ask：冲突就重读，最多三次；别的错误不重试', async () => {
  const original = {version: 1, agents: {main: {allowlist: [{id: 'a', pattern: 'git *'}]}}};
  let n = 0;
  const hashes = ['h1', 'h2', 'h3'];
  const sets = [];
  const env = await boot({responses: {
    'exec.approvals.get': () => ({hash: hashes[Math.min(n, 2)], file: original}),
    'exec.approvals.set': (p) => { sets.push(p); if (n < 2) { n += 1; throw new Error('exec approvals changed since last load'); } return {hash: 'ok'}; },
  }});
  assert.equal(await env.setLevel('ask'), 'ask');
  assert.equal(sets.length, 3, '前两次被人抢先写了，第三次用新读到的 hash');
  assert.deepEqual(sets.map((p) => p.baseHash), hashes);
  assert.equal(original.agents.metre, undefined, '写之前的那份不能被改掉');
  assert.deepEqual(plain(sets[2].file.agents.metre), {security: 'allowlist', ask: 'on-miss'});
  assert.deepEqual(plain(sets[2].file.agents.main), {allowlist: [{id: 'a', pattern: 'git *'}]});
  assert.equal((await env.snapshot()).level, 'ask');

  const noHash = await boot({responses: {'exec.approvals.get': () => ({file: {version: 1, agents: null}})}});
  const written = [];
  noHash.respond('exec.approvals.set', (p) => { written.push(p); return {}; });
  await assert.rejects(()=>noHash.setLevel('off'),/审批配置没读到/);
  assert.deepEqual(written,[],'没有 hash，不得发送审批配置写入');
  noHash.respond('exec.approvals.get',()=>({hash:'present-hash',file:{version:1,agents:null}}));
  await assert.rejects(()=>noHash.setLevel('off'),/审批配置格式异常/);
  assert.deepEqual(written,[],'有 hash 但代理映射损坏，也不得覆盖审批配置');

  let tries = 0;
  const bad = await boot();
  await bad.refresh();
  bad.respond('exec.approvals.set', async () => { tries += 1; throw new Error('磁盘满了'); });
  await assert.rejects(() => bad.setLevel('off'), /磁盘满了/);
  assert.equal(tries, 1, '不是 hash 冲突就不重试');
  assert.equal((await bad.snapshot()).level, 'auto', '没写进去，档位保持原样');
  await assert.rejects(() => bad.setLevel('custom'), /当前不能更改放手程度/);
  assert.equal(bad.calls.filter((c) => c.method === 'exec.approvals.set').length, 1, '没有这一档，一次都不写');
});

test('时间：当天只写钟点并且补零，跨过午夜、跨月、跨年才写月日，月和日不补零', async () => {
  const day = await boot({
    now: at(2026, 3, 5, 12, 0),
    responses: {
      'sessions.usage': () => usage(),
      'usage.status': () => quota([{label: '5h', usedPercent: 60, resetAt: at(2026, 3, 5, 13, 0)}]),
    },
  });
  await day.refresh();
  const rows = (await day.open()).rows;
  assert.equal(rows['开始'], '09:05', '9 点写 09，秒数不进位');
  assert.equal(rows['额度'], 'Claude 5h 还剩 40% · 13:00 重置');

  const midnight = await boot({
    now: at(2026, 3, 5, 0, 10),
    responses: {
      'sessions.usage': () => usage({firstActivity: at(2026, 3, 4, 23, 50)}),
      'usage.status': () => quota([{label: '5h', usedPercent: 60, resetAt: at(2026, 3, 5, 1, 0)}]),
    },
  });
  await midnight.refresh();
  const night = (await midnight.open()).rows;
  assert.equal(night['开始'], '3 月 4 日 23:50', '刚过午夜不能把昨晚写成今天的 23:50');
  assert.equal(night['额度'], 'Claude 5h 还剩 40% · 01:00 重置', '重置如果还在今天，仍然只写钟点');

  const next = await boot({
    now: at(2026, 3, 5, 22, 0),
    responses: {
      'sessions.usage': () => usage({firstActivity: at(2026, 3, 5, 21, 4)}),
      'usage.status': () => quota([{label: '5h', usedPercent: 60, resetAt: at(2026, 3, 6, 1, 30)}]),
    },
  });
  await next.refresh();
  const later = (await next.open()).rows;
  assert.equal(later['开始'], '21:04');
  assert.equal(later['额度'], 'Claude 5h 还剩 40% · 3 月 6 日 01:30 重置');

  const year = await boot({
    now: at(2026, 1, 1, 0, 20),
    responses: {
      'sessions.usage': () => usage({firstActivity: at(2025, 12, 31, 23, 5)}),
      'usage.status': () => quota([{label: 'Week', usedPercent: 10, resetAt: at(2026, 1, 2, 8, 0)}]),
    },
  });
  await year.refresh();
  const ny = (await year.open()).rows;
  assert.equal(ny['开始'], '12 月 31 日 23:05');
  assert.equal(ny['额度'], 'Claude Week 还剩 90% · 1 月 2 日 08:00 重置', '1 月不写成 01 月');
});

test('额度：取剩余最少的窗口，四舍五入，并列留第一个；没有数据不等于没读到', async () => {
  const now = at(2026, 3, 5, 12, 0);
  const env = await boot({now, responses: {'usage.status': () => quota([
    {label: 'bad', usedPercent: '0', resetAt: at(2026, 3, 6, 0, 0)},
    {label: '5h', usedPercent: 59.6, resetAt: at(2026, 3, 5, 13, 0)},
    {label: 'Week', usedPercent: 59.6, resetAt: at(2026, 3, 20, 8, 0)},
    {label: 'nan', usedPercent: Number.NaN},
    {label: 'Day', usedPercent: 59.4, resetAt: at(2026, 3, 6, 9, 0)},
  ], {provider: 'anthropic'})}});
  await env.refresh();
  const tight = (await env.open());
  assert.equal(tight.rows['额度'], 'anthropic 5h 还剩 40% · 13:00 重置', '59.6 剩 40，59.4 剩 41；一样少时留先出现的，字符串和 NaN 跳过');
  assert.equal(tight.fail, '');
  assert.equal((await env.stat()).text, '\u22ef');
  assert.equal((await env.stat()).tone, '');

  const over = await boot({responses: {'usage.status': () => quota([{label: '5h', usedPercent: 150}])}});
  await over.refresh();
  assert.equal((await over.stat()).text, '\u22ef');
  assert.equal((await over.stat()).tone, 'danger', '用超了按 0，不是负数');

  const half = await boot({responses: {'usage.status': () => quota([{label: '5h', usedPercent: 99.5}])}});
  await half.refresh();
  assert.equal((await half.stat()).text, '\u22ef');

  const none = await boot();
  await none.refresh();
  const empty = (await none.open());
  assert.equal((await none.stat()).text, '\u22ef');
  assert.equal(empty.rows['额度'], '这个账号没给额度数据');
  assert.equal(empty.rows['工作目录'], '没绑文件夹');
  assert.equal(empty.rows['模型'], '—');
  assert.equal(empty.fail, '', '网关正常回了空，不算没读到');

  const missed = await boot({responses: {
    'usage.status': () => { throw new Error('超时'); },
    'pinkie.plan.get': () => ({plan: {items: [{status: 'completed'}, {status: 'pending'}]}}),
    'sessions.usage': () => usage(),
  }});
  await missed.refresh();
  assert.equal((await missed.stat()).text, '\u22ef');
  const fail = (await missed.open());
  assert.match(fail.fail, /额度/);
  assert.doesNotMatch(fail.fail, /模型/);
  assert.equal(fail.rows['额度'], '没读到');
  assert.equal(fail.rows['模型'], 'workbuddy / hy4flash-free');
  assert.equal(fail.plan, '计划 1 / 2');
});

test('用量只显示当前会话（不回退其他会话）。令牌和花费按档位写', async () => {
  const other = {key: 'agent:metre:dashboard:other', model: 'wrong', modelProvider: 'nope', usage: {totalTokens: 1, totalCost: 9, firstActivity: at(2026, 3, 5, 1, 0)}};
  const env = await boot({responses: {'sessions.usage': () => ({sessions: [other, ...usage({
    totalTokens: 2_500_000, input: 1_500_000, output: 1000, totalCost: 2,
  }).sessions]})}});
  await env.refresh();
  const rows = (await env.open()).rows;
  assert.equal(rows['模型'], 'workbuddy / hy4flash-free', '第一条是别的会话，不能拿来显示');
  assert.equal(rows['本会话令牌'], '2.5M（读 1.5M · 写 1.0k）');
  assert.equal(rows['本会话花费'], '$2.00（估算）');

  const edges = await boot({responses: {'sessions.usage': () => ({sessions: [{key: 'someone-else', model: 'fallback', usage: {
    totalTokens: 999, totalCost: 0.1, firstActivity: at(2026, 3, 5, 8, 0),
  }}]})}});
  await edges.refresh();
  const back = (await edges.open()).rows;
  assert.equal(back['模型'],'—','不得显示不属于当前会话的模型');
  assert.equal(back['本会话令牌'],'—');
  assert.equal(back['本会话花费'],'—');

  const small = await boot({responses: {'sessions.usage': () => usage({totalTokens: 1000, input: 0, output: 0, totalCost: 0.099})}});
  await small.refresh();
  const tiny = (await small.open()).rows;
  assert.equal(tiny['本会话令牌'], '1.0k（读 0 · 写 0）');
  assert.equal(tiny['本会话花费'], '$0.099（估算）', '不到 1 毛留三位');

  const missing = await boot({responses: {'sessions.usage': () => ({sessions: [{key: SK, model: 'only-model', usage: {}}]})}});
  await missing.refresh();
  const blank = (await missing.open()).rows;
  assert.equal(blank['本会话令牌'], '—');
  assert.equal(blank['本会话花费'], '—', '没有花费就不加「估算」');
  assert.equal(blank['开始'], '—');
});

test('plan progress and quota tone boundaries', async () => {
  const nowText = '改  界面';
  const env = await boot({responses: {
    'pinkie.plan.get': () => ({plan: {items: [
      {status: 'completed'}, {status: 'done'}, null,
      {status: 'in_progress', text: '  ' + '甲'.repeat(30)},
      {status: 'pending'},
    ]}}),
    'usage.status': () => quota([{label: '5h', usedPercent: 60}]),
  }});
  await env.refresh();
  assert.equal((await env.stat()).text, '\u22ef');
  const open = (await env.open());
  assert.equal(open.plan, '计划 1 / 5 · ' + '甲'.repeat(28) + '…', '进行中的一句先收空白，再在 28 字截断');
  assert.equal(open.now, '1');
  assert.equal(open.max, '5');
  assert.equal(open.width, '20%');

  const short = await boot({responses: {'pinkie.plan.get': () => ({plan: {items: [
    {status: 'completed'}, {status: 'in_progress', text: nowText},
  ]}})}});
  await short.refresh();
  assert.equal((await short.stat()).text, '\u22ef');
  assert.equal((await short.open()).plan, '计划 1 / 2 · 改 界面');

  const tone = async (used) => {
    const one = await boot({responses: {'usage.status': () => quota([{label: '5h', usedPercent: used}])}});
    await one.refresh();
    return (await one.stat()).tone;
  };
  assert.equal(await tone(90), 'danger', '剩 10% 已经是危险色');
  assert.equal(await tone(89), 'warn', '剩 11% 还是提醒色');
  assert.equal(await tone(75), 'warn', '剩 25% 仍是提醒色');
  assert.equal(await tone(74), '', '剩 26% 恢复普通色');
  assert.equal(await tone(0), '');
});

test('额度重置：到点后再等 20 秒才发「接着做」；跨日写月日；提前、自己开跑、非额度都不发', async () => {
  const now = at(2026, 3, 5, 22, 0);
  const reset = at(2026, 3, 6, 1, 30);
  const env = await boot({now, responses: {'usage.status': () => quota([{label: '5h', usedPercent: 100}])}});
  await env.refresh();
  assert.equal((await env.stat()).tone, 'danger');
  const since = (await env.mark());
  await env.error({resetAt: new RealDate(reset).toISOString()});
  const timer = (await env.fresh(since));
  assert.equal(timer.length, 1);
  assert.equal(timer[0].ms, reset - now + 20_000, '恢复那一刻还不发，再留 20 秒');
  assert.deepEqual(plain((await env.snapshot()).resume), {key: SK, at: reset, off: false, armed: true});
  assert.equal((await env.stat()).text, '\u22ef');
  assert.equal((await env.stat()).tone, 'danger');
  assert.equal((await env.open()).resume, '额度用完了，3 月 6 日 01:30 恢复后自动接着做');
  await env.advance(timer[0].ms - 1);
  assert.equal(env.sent().length, 0, '差 1 毫秒也不发');
  await env.advance(1);
  assert.equal(env.sent().length, 1);
  assert.equal(env.sent()[0].params.sessionKey, SK);
  assert.equal(env.sent()[0].params.message, '额度恢复了，接着做刚才没做完的。');
  assert.ok(env.sent()[0].params.idempotencyKey);
  assert.equal((await env.snapshot()).resume, null);
  assert.equal((await env.stat()).text, '\u22ef');

  const same = await boot({now: at(2026, 3, 5, 12, 0)});
  await same.refresh();
  await same.error({resetAt: new RealDate(at(2026, 3, 5, 12, 1)).toISOString()});
  assert.equal((await same.stat()).text, '\u22ef');

  const cancel = await boot({now});
  await cancel.refresh();
  await cancel.error({resetAt: new RealDate(reset).toISOString()});
  await cancel.startRun();
  assert.equal((await cancel.snapshot()).resume, null, '用户自己已经开跑，就不再自动发');
  await cancel.advance(reset - now + 20_000);
  assert.equal(cancel.sent().length, 0);

  const replace = await boot({now});
  await replace.refresh();
  const first = (await replace.mark());
  await replace.error({resetAt: new RealDate(reset).toISOString()});
  const early = at(2026, 3, 5, 22, 10);
  const second = (await replace.mark());
  await replace.error({resetAt: new RealDate(early).toISOString()});
  assert.equal((await replace.fresh(first)).length, 1, '新的恢复时间换掉上一个定时器');
  assert.equal((await replace.fresh(second))[0].ms, early - now + 20_000);
  await replace.advance(early - now + 20_000);
  assert.equal(replace.sent().length, 1);
  await replace.advance(reset - early);
  assert.equal(replace.sent().length, 1, '被换掉的那次到点也不再发');

  for (const [label, arg] of [
    ['刚好到点不算还没恢复', {resetAt: new RealDate(now).toISOString()}],
    ['已经过去的时间不排', {resetAt: new RealDate(now - 1000).toISOString()}],
    ['不是额度用完不排', {kind: 'network', resetAt: new RealDate(reset).toISOString()}],
    ['没有恢复时间不排', {resetAt: ''}],
    ['别的模式的会话不排', {key: 'agent:main:chat:x', resetAt: new RealDate(reset).toISOString()}],
  ]) {
    const one = await boot({now});
    await one.refresh();
    await one.error(arg);
    assert.equal((await one.snapshot()).resume, null, label);
  }

  const other = await boot({now, responses: {'usage.status': () => quota([{label: '5h', usedPercent: 40}])}});
  await other.refresh();
  await other.error({key: SK2, resetAt: new RealDate(reset).toISOString()});
  assert.equal((await other.snapshot()).resume.key, SK2);
  assert.equal((await other.stat()).text, '\u22ef');
  await other.advance(reset - now + 20_000);
  assert.equal(other.sent()[0].params.sessionKey, SK2, '到点发给报额度用完的那个会话');
});

test('关掉自动接着做会记住；存储读不了就当作没关过', async () => {
  const now = at(2026, 3, 5, 22, 0);
  const reset = at(2026, 3, 6, 1, 30);
  const env = await boot({now});
  await env.map.set(RESUME_OFF, '1');
  await env.refresh();
  await env.error({resetAt: new RealDate(reset).toISOString()});
  assert.deepEqual(plain((await env.snapshot()).resume), {key: SK, at: reset, off: true, armed: false});
  let card = (await env.open());
  assert.equal(card.resume, '额度用完了，3 月 6 日 01:30 恢复（不自动接着做）');
  await card.click('到点自动接着做');
  assert.equal(await env.map.has(RESUME_OFF), false);
  assert.equal((await env.snapshot()).resume.armed, true);
  card = (await env.open());
  assert.equal(card.resume, '额度用完了，3 月 6 日 01:30 恢复后自动接着做');
  await card.click('不自动接着做');
  assert.equal(await env.map.get(RESUME_OFF), '1');
  assert.equal((await env.snapshot()).resume.armed, false);
  await env.advance(reset - now + 20_000);
  assert.equal(env.sent().length, 0);

  const broken = await boot({now});
  await broken.setThrowGet(true);
  await broken.refresh();
  await broken.error({resetAt: new RealDate(at(2026, 3, 5, 22, 30)).toISOString()});
  assert.equal((await broken.snapshot()).resume.armed, true, '存储抛错就当作没关过，照样排上');
});

test('审批还要等多久：秒 / 分 / 时有中文，认不出就保持原文', async () => {
  const context=await browser.newContext({locale:'zh-CN'});
  contexts.push(context);
  const page=await context.newPage(); const now=at(2026,3,5,12,0);
  await page.clock.setFixedTime(now);
  await permFixtureOrigin(page,'<!doctype html><html data-laolao-mode="metre"><body><openclaw-exec-approval></openclaw-exec-approval></body></html>');
  await page.evaluate(()=>{window.__laolaoSidebar={gwRequest:async()=>({}),toast(){}};});
  await bootMetrePermFixture(page,{nativeApproval:true});
  const render=async expires=>page.evaluate(async({expires,now})=>{
    const host=document.querySelector('openclaw-exec-approval');
    host.props={queue:[{id:'time',kind:'exec',createdAtMs:now,expiresAtMs:expires,request:{command:'ls'}}],onDecision:()=>{}};
    await host.updateComplete;
    window.PinkieMetrePerm.paintApproval();
    return document.querySelector('.exec-approval-sub').textContent.trim();
  },{expires,now});
  assert.equal(await render(now+120000),'2 分钟后过期');
  assert.equal(await render(now+45000),'45 秒后过期');
  assert.equal(await render(now+10800000),'3 小时后过期');
  assert.equal(await render(now+120000),'2 分钟后过期');
  assert.equal(await render(now-1000),'已过期');
  assert.equal(await render(now),'已过期');
  for(const text of ['2 minutes','Expires in 2m','12m left','2 m','2M']) {
    const actual=await page.evaluate(text=>{const sub=document.querySelector('.exec-approval-sub');const node=[...sub.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());if(!node)throw Error('native subtitle has no text node');node.data=text;window.PinkieMetrePerm.paintApproval();return {text:sub.textContent,alias:sub.dataset.pkZh};},text);
    assert.equal(actual.alias,undefined,text);
    assert.equal(actual.text,text,'不识别的原文仍不被覆盖');
  }
  await page.evaluate(()=>{document.documentElement.dataset.laolaoMode='classic';});
  const classic=await render(now+120000);
  assert.equal(classic,'2 分钟后过期','离开 Metre 也用中文单位');
});
