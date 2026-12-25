'use strict';
// Native packaged greeting behavior: no fabricated data table or legacy script.
const {before,after,test}=require('node:test');
const assert=require('node:assert/strict');
let browser,openStartupFixture,greeting;
before(async()=>{
  ({openStartupFixture,greeting}=await import('./helpers/native-startup-lines.mjs'));
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
});
after(async()=>{await browser?.close();});
const heading=page=>page.locator(greeting).textContent();
const stored=page=>page.evaluate(()=>localStorage.getItem('laolao:startup-home-live'));
const plain={
 chat:['晨光刚落上窗台，早安','早安，咖啡的香气和碧琪，都已经在了'],
 project:['早，晨光正好，今天先把哪块砖砌上？','清早的头脑最锋利，开工吧'],
 thinking:['清晨的念头最干净，趁它还没被日子揉皱','早安，今天的第一个想法，想安放在哪里？'],
 learning:['晨读的声音最好听，翻开今天的第一页吧','晨光正好，要开始今天的学习了吗？'],
 unrestricted:['早上好！现在可以畅所欲言啦～','早安，今天这里没有门，也没有锁']
};
test('fallback greetings: ordinary line per mode and hour, stable selection, no festival lines',async t=>{
  for(const [mode,[first,last]] of Object.entries(plain)){
    const p=await openStartupFixture(browser,t,{mode,random:0});
    assert.equal(await heading(p),first);
    await p.evaluate(()=>{window.randomValue=.99;window.__laolaoStartupHome.mount();});
    assert.equal(await heading(p),first);
    const q=await openStartupFixture(browser,t,{mode,random:1});
    assert.equal(await heading(q),last);
    assert.equal((await p.evaluate(()=>window.calls)).some(([method])=>method==='pinkie.metre.today'),false);
    await p.close();await q.close();
  }
});
test('home line: written line deduplicates last answer and asks once with recent work',async t=>{
  const p=await openStartupFixture(browser,t,{hour:19,stored:'昨天那句',deferred:true});
  assert.equal(await heading(p),'\u00a0');
  await p.waitForFunction(()=>typeof window.finishLine==='function');
  await p.evaluate(()=>window.finishLine({lines:['昨天那句','周报那页还开着，喝口热的再写']}));
  await p.waitForFunction(()=>document.querySelector('.laolao-startup-home__greeting').textContent==='周报那页还开着，喝口热的再写');
  assert.equal(await heading(p),'周报那页还开着，喝口热的再写');
  const calls=await p.evaluate(()=>window.calls.filter(([method])=>method==='pinkie.home.lines'));
  assert.deepEqual(calls,[['pinkie.home.lines',{mode:'chat',date:'2026-12-24',hour:19,recent:[{title:'写周报',when:'今天'}]}]]);
});
test('home line: no live line on first opening; late result used at next opening, no wait after empty, six-second bounded wait',async t=>{
  const late=await openStartupFixture(browser,t,{hour:19,deferred:true});
  const fallback=await heading(late);assert.equal(fallback,'天色一点点暗下来，今天的事，说给碧琪听听？');
  await late.waitForFunction(()=>typeof window.finishLine==='function');
  await late.evaluate(()=>window.finishLine({lines:['新的一句']}));
  await late.waitForFunction(()=>localStorage.getItem('laolao:startup-home-live')==='新的一句');
  await late.evaluate(()=>window.__laolaoStartupHome.mount());
  assert.equal(await heading(late),fallback);
  await late.evaluate(()=>{window.__laolaoStartupHome.leave();window.dispatchEvent(new CustomEvent('laolao:mode-session-handoff',{detail:{mode:'chat',sessionKey:'agent:main:old'}}));});
  await late.waitForFunction(()=>document.querySelector('.laolao-startup-home__greeting')?.textContent==='新的一句');
  await late.close();
  const gone=await openStartupFixture(browser,t,{hour:19,stored:'旧句',deferred:true});
  assert.equal(await heading(gone),'\u00a0');
  await gone.waitForFunction(()=>typeof window.finishLine==='function');
  await gone.evaluate(()=>window.finishLine({lines:[]}));
  await gone.waitForFunction(()=>document.querySelector('.laolao-startup-home__greeting')?.textContent==='天色一点点暗下来，今天的事，说给碧琪听听？');
  assert.equal(await stored(gone),null);
  await gone.close();
  const slow=await openStartupFixture(browser,t,{hour:19,stored:'旧句',deferred:true});
  const started=Date.now();assert.equal(await heading(slow),'\u00a0');
  await slow.waitForFunction(()=>document.querySelector('.laolao-startup-home__greeting')?.textContent==='天色一点点暗下来，今天的事，说给碧琪听听？',null,{timeout:8500});
  assert.ok(Date.now()-started<8500);
  assert.ok(await slow.evaluate(()=>performance.now()-window.nativeStartupFixtureStart)>=5700,'待满约6秒，不能提前显示普通问候');
  await slow.close();
  const metre=await openStartupFixture(browser,t,{mode:'metre',stored:'旧句',deferred:true});
  assert.equal(await metre.evaluate(()=>window.__laolaoStartupHome.status().mode),'metre');
  const metreCalls=await metre.evaluate(()=>window.calls.filter(([method])=>method==='pinkie.home.lines'));
  // The independent Metre-home owner has its own written-line RPC,
  // with a name field and real clock. The startup greeting must not issue one.
  assert.equal(metreCalls.some(([,params])=>!Object.hasOwn(params,'name')),false,JSON.stringify(metreCalls));
  assert.notEqual(await heading(metre),'\u00a0');
});
test('home fallback keeps Metre dispatch on actual new session and rejects mismatched receipt',async t=>{
  for(const carry of ['solo','dispatch']){
    const p=await openStartupFixture(browser,t,{mode:'metre',carry});
    await p.waitForFunction(()=>window.__laolaoStartupHome.status().draft?.state!=='pending');
    const result=await p.evaluate(async()=>{
      const pane=document.querySelector('[data-test-pane]'),input=pane.querySelector('textarea');
      const ok=await window.__laolaoStartupHome.sendFromHome(input,pane);
      return {ok,calls:window.calls.filter(([method])=>method.startsWith('pinkie.session.prefs.')),toasts:window.toasts,sent:window.sent,text:input.value};
    });
    assert.deepEqual(result.calls,[['pinkie.session.prefs.get',{key:'agent:metre:old'}],['pinkie.session.prefs.set',{key:'agent:metre:new',dispatch:'solo'}]]);
    if(carry==='dispatch'){assert.equal(result.ok,false);assert.equal(result.sent,0);assert.equal(result.text,'第一条草稿');assert.match(result.toasts.join(' '),/没能保存 Baton \/ Virtuoso/);}
    else{assert.equal(result.sent,1);assert.doesNotMatch(result.toasts.join(' '),/没能保存 Baton \/ Virtuoso/);}
  }
});
