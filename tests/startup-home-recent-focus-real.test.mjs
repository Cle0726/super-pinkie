// Isolated browser keyboard coverage; release only existing fake read replies, never select a session.
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootNativeSessionTools} from './helpers/native-session-tools-fixture.mjs';
const recent='.laolao-startup-home__recent', item=recent+' .laolao-startup-home__item';
let browser;
before(async ()=>{browser=await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE||'chromium'].launch({headless:true});},{timeout:120_000});
after(async ()=>{await browser?.close();});

async function fixture(t,mode='project',{styled=false}={}){
  const p=await browser.newPage({viewport:{width:820,height:700},serviceWorkers:'block'}), errors=[];
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',route=>{
    if(route.request().isNavigationRequest()&&new URL(route.request().url()).origin==='https://startup-home.test.invalid'){
      return route.fulfill({contentType:'text/html',body:`<!doctype html><html data-laolao-mode="${mode}"><button id=before>Before</button><div class=chat-main></div><button id=after>After</button>`});
    }
    errors.push('unexpected external request');return route.abort();
  });
  t.after(async ()=>{
    try{assert.deepEqual(errors,[]);assert.deepEqual(await p.evaluate(()=>window.effects),[]);}
    finally{await p.close();}
  });
  const blank=`agent:${mode}:dashboard:blank`;
  await p.goto('https://startup-home.test.invalid/chat?session='+encodeURIComponent(blank));
  await p.evaluate(({mode,blank})=>{
    const key=s=>`agent:${mode}:dashboard:${s}`;
    const rows=[{key:key('one'),label:'Alpha',updatedAt:300},{key:key('two'),label:'Beta',updatedAt:200}];
    let reads=0;
    window.effects=[]; window.bootReads=[];
    window.WebSocket=class {constructor(){throw Error('unexpected socket');}};
    window.controls={
      refill(kind='same'){
        const list=kind==='empty'?[]:kind==='duplicate'?[{key:key('not-one'),label:'Alpha',updatedAt:350},rows[1]]:rows;
        this.latest({sessions:list});
      },
    };
    window.__laolaoSidebar={
      mode,
      gwRequest(method,params){
        if(method==='pinkie.home.lines')return Promise.resolve({lines:[]});
        if(method==='chat.history'&&params.sessionKey===blank)return Promise.resolve({messages:[]});
        if(method==='sessions.list'&&params.agentId===mode){
          if(params.includeLastMessage)return new Promise(resolve=>{window.controls.draft=()=>resolve({sessions:[{label:'新会话',key:blank,updatedAt:400}]});});
          if(params.includeDerivedTitles)return ++reads===1?Promise.resolve({sessions:rows}):new Promise((resolve,reject)=>{window.controls.latest=resolve;window.controls.fail=()=>reject(Error('fixture read rejected'));window.controls.reads=reads;});
        }
        if(method==='sessions.list'&&params.agentId==='thinking'&&params.includeDerivedTitles){
          return Promise.resolve({sessions:[{key:'agent:thinking:dashboard:other',label:'Alpha',updatedAt:300}]});
        }
        // Full compiled registry starts these independently owned read-only
        // projections. Respond only to their exact harmless fixture requests;
        // startup draft/recent reads above and all activations/writes stay guarded.
        const emptyRead=['pinkie.shell.config.get','pinkie.feedback.status','pinkie.modelSetup.list','pinkie.usage.get','pinkie.guard.metreStatus','pinkie.session.temp.list'];
        const fixtureKey=value=>typeof value==='string'&&/^agent:(project|metre|thinking):dashboard:(blank|different|other)$/.test(value);
        if ((emptyRead.includes(method)&&Object.keys(params||{}).length===0) ||
            (method==='thread.events.replay'&&fixtureKey(params.threadId)) ||
            (method==='pinkie.artifacts.list'&&params.mode==='all'&&params.limit===200&&fixtureKey(params.sessionKey)) ||
            (method==='sessions.list'&&params.limit===1000&&Object.keys(params).length===1) ||
            (['pinkie.metre.today','pinkie.toolTrace.list'].includes(method)&&fixtureKey(params.sessionKey)) ||
            (method==='pinkie.engines.session'&&fixtureKey(params.sessionKey)) ||
            (method==='pinkie.engines.sessions'&&mode==='metre'&&Object.keys(params||{}).length===0) ||
            (method==='pinkie.quiet.set'&&mode==='metre'&&params.quiet===true&&Object.keys(params).length===1)) {
          window.bootReads.push([method,params]);
          return Promise.resolve(method==='sessions.list'||method==='pinkie.engines.sessions'?{sessions:[]}:method==='pinkie.session.temp.list'?{ok:true,keys:[]}:{ok:true});
        }
        window.effects.push([method,params]);return Promise.reject(Error('Unexpected fixture request'));
      },
      createSession(){window.effects.push('createSession');return Promise.reject(Error('Unexpected write'));},
      navigateSession(){window.effects.push('navigateSession');},
    };
    document.addEventListener('click',e=>{
      if(e.target.closest('.laolao-startup-home__item')){window.effects.push('activation');e.preventDefault();e.stopImmediatePropagation();}
    },true);
  },{mode,blank});
  await bootNativeSessionTools(p,{startupHome:true}); // Script-only fixture: match the original keyboard test, not the styled production Metre home.
  await p.waitForFunction(()=>typeof window.controls.draft==='function');
  if(mode==='metre') {
    // The native JS boot mounts its actual Metre skin, unlike the original
    // script-only fixture. Prove the real skin hides this redundant list,
    // then disable only its stylesheet for an equal-conditions JS test.
    const skin=p.locator('style[data-cle-skin="metre"]');
    assert.equal(await skin.count(),1);
    assert.equal(await p.locator(recent).evaluate(el=>getComputedStyle(el).display),'none');
    if(!styled) await skin.evaluate(el=>{el.sheet.disabled=true;});
  }
  if(!styled) {
    await p.locator(item).first().focus();
    assert.equal(await p.evaluate(()=>document.activeElement.title),'Alpha');
  }
  const settle=async (kind='same')=>{
    await p.evaluate(value=>window.controls.refill(value),kind);
    const n=kind==='empty'?0:2;
    await p.waitForFunction(({item,n})=>document.querySelectorAll(item).length===n,{item,n});
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  };
  const pending=async ()=>{
    await p.evaluate(()=>window.controls.draft());
    await p.waitForFunction(sel=>window.controls.latest&&document.querySelectorAll(sel).length===0,item);
  };
  const again=async ()=>{
    const n=await p.evaluate(()=>{const before=window.controls.reads;window.__laolaoStartupHome.refreshRecent();return before;});
    await p.waitForFunction(n=>window.controls.reads>n,n);
  };
  const focus=()=>p.evaluate(()=>({title:document.activeElement.title,id:document.activeElement.id,region:document.activeElement.classList.contains('laolao-startup-home__recent')}));
  return {p,blank,settle,pending,focus,again};
}

test('cold draft refresh clears old rows without losing focus; same recent key returns',async t=>{
  const h=await fixture(t);
  const previous=await h.p.locator(item).first().elementHandle();
  await h.pending();
  assert.ok(await previous.evaluate(el=>!el.isConnected));
  assert.ok((await h.focus()).region);
  assert.equal(await h.p.locator(recent).getAttribute('tabindex'),'-1');
  await h.settle();
  assert.equal((await h.focus()).title,'Alpha');
  assert.equal(await h.p.locator(recent).getAttribute('tabindex'),null);
  await h.p.keyboard.press('Tab');
  assert.equal((await h.focus()).title,'Beta');
});

test('Tab can leave the transient region; a late list reply does not steal external focus',async t=>{
  const h=await fixture(t);
  await h.pending();
  assert.ok((await h.focus()).region);
  await h.p.keyboard.press('Shift+Tab');
  assert.equal((await h.focus()).id,'before');
  assert.equal(await h.p.locator(recent).getAttribute('tabindex'),null);
  await h.settle();
  assert.equal((await h.focus()).id,'before');
});

test('Escape declined the handoff without consuming another layer’s shortcut',async t=>{
  const h=await fixture(t);
  await h.pending();
  assert.ok((await h.focus()).region);
  const escaped=await h.p.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));
  assert.equal(escaped,true,'the local token must not cancel the Escape event');
  await h.settle();
  assert.ok((await h.focus()).region);
  assert.equal((await h.focus()).title,'');
});

test('a duplicate title on a different session is not a focus target',async t=>{
  const h=await fixture(t);
  await h.pending();
  await h.settle('duplicate');
  assert.ok((await h.focus()).region);
  assert.equal((await h.focus()).title,'');
});

test('switching the current route session does not redirect focus to a stale button',async t=>{
  const h=await fixture(t);
  await h.pending();
  assert.ok((await h.focus()).region);
  await h.p.evaluate(()=>history.replaceState(null,'','?session=agent%3Aproject%3Adashboard%3Adifferent'));
  await h.settle();
  assert.ok((await h.focus()).region);
  assert.equal((await h.focus()).title,'');
});

test('a different view with the same session must not inherit the startup button',async t=>{
  const h=await fixture(t);
  await h.pending();
  assert.ok((await h.focus()).region);
  await h.p.evaluate(blank=>history.replaceState(null,'','/settings?session='+encodeURIComponent(blank)),h.blank);
  await h.settle();
  assert.ok((await h.focus()).region);
  assert.equal((await h.focus()).title,'');
});

test('a rejected refresh clears only the handoff and does not start another read',async t=>{
  const h=await fixture(t);
  await h.pending();
  await h.p.evaluate(async ()=>{
    window.controls.fail();
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  assert.equal(await h.p.evaluate(()=>window.controls.reads),2);
  assert.ok((await h.focus()).region);
  await h.again();
  await h.settle();
  assert.ok((await h.focus()).region);
  assert.equal((await h.focus()).title,'');
});

test('authoritative empty reply ends the handoff; a later new list does not refocus',async t=>{
  const h=await fixture(t);
  await h.pending();
  await h.settle('empty');
  assert.ok((await h.focus()).region);
  await h.again();
  await h.settle();
  assert.ok((await h.focus()).region);
  assert.equal((await h.focus()).title,'');
});

test('same DOM can be focused again under the next active session',async t=>{
  const h=await fixture(t);
  await h.pending();
  await h.settle();
  await h.p.locator('#before').focus();
  await h.p.evaluate(()=>history.replaceState(null,'','?session=agent%3Aproject%3Adashboard%3Adifferent'));
  await h.p.locator(item).first().focus();
  assert.equal((await h.focus()).title,'Alpha');
  await h.again();
  assert.ok((await h.focus()).region);
  await h.settle();
  assert.equal((await h.focus()).title,'Alpha');
});

test('a different mode’s same-title history cannot inherit focus',async t=>{
  const h=await fixture(t);
  await h.pending();
  assert.ok((await h.focus()).region);
  await h.p.evaluate(()=>{
    document.documentElement.setAttribute('data-laolao-mode','thinking');
    window.dispatchEvent(new Event('laolao:modechange'));
  });
  await h.p.waitForFunction(sel=>document.querySelectorAll(sel).length===1,item);
  assert.ok((await h.focus()).region);
  assert.equal((await h.focus()).title,'');
});

test('Metre retains its existing startup behavior',async t=>{
  const h=await fixture(t,'metre');
  await h.pending();
  assert.equal((await h.focus()).region,false);
  await h.settle();
  assert.equal((await h.focus()).title,'');
  assert.equal(await h.p.locator(recent).getAttribute('tabindex'),null);
});

test('Metre production skin keeps the redundant recent list hidden and unfocusable',async t=>{
  const h=await fixture(t,'metre',{styled:true});
  await h.p.locator(item).first().focus();
  assert.notEqual((await h.focus()).title,'Alpha');
  await h.pending();
  assert.equal((await h.focus()).region,false);
  await h.settle();
  assert.equal(await h.p.locator(recent).evaluate(el=>getComputedStyle(el).display),'none');
  assert.equal(await h.p.locator(recent).getAttribute('tabindex'),null);
  assert.equal((await h.focus()).title,'');
});
