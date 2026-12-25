import assert from 'node:assert/strict';
import {bootNativeSessionTools,aliasNativeSessionPanes} from './native-session-tools-fixture.mjs';
const HOST='https://startup-lines.test.invalid';
export const greeting='.laolao-startup-home__greeting';
export async function openStartupFixture(browser,t,{mode='chat',hour=9,random=0,stored=null,reply=[],deferred=false,carry=null}={}){
  const page=await browser.newPage({viewport:{width:820,height:700},reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{try{assert.deepEqual(errors,[]);}finally{await page.close();}});
  await page.route('**/*',route=>route.abort());
  await page.route(HOST+'/chat?*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html data-laolao-mode="'+mode+'"><main class="chat-main"></main></html>'}));
  const agent=mode==='chat'?'main':mode, key='agent:'+agent+':old';
  await page.goto(HOST+'/chat?session='+encodeURIComponent(key));
  await page.evaluate(({mode,hour,random,stored,reply,deferred,carry,key})=>{
    window.__laolaoStartupHomeClock=()=>new Date(2026,11,24,hour);
    window.randomValue=random;
    window.__laolaoStartupHomeRandom=()=>window.randomValue;
    if(stored!==null)localStorage.setItem('laolao:startup-home-live',stored);
    window.calls=[];window.toasts=[];window.__laolaoToast=message=>window.toasts.push(message);
    const row={key:'agent:'+(mode==='chat'?'main':mode)+':recent',label:'写周报',updatedAt:new Date(2026,11,24,hour-1).getTime()};
    const main=document.querySelector('.chat-main');
    const pane=document.createElement('div');pane.dataset.testPane='1';pane.active=true;
    pane.state={sessionKey:key,chatMessages:[],chatAttachments:[],chatLoading:false,chatSending:false};
    pane.updateComplete=Promise.resolve(); pane.innerHTML='<div class="agent-chat__composer-combobox"><textarea></textarea></div><button class="chat-send-btn" title="发送">发送</button>';
    pane.querySelector('textarea').value='第一条草稿';main.append(pane);
    window.sent=0;pane.querySelector('button').addEventListener('click',()=>window.sent++);
    const next='agent:'+mode+':new';
    window.__laolaoSidebar={
      mode,
      gwRequest(method,params){
        window.calls.push([method,params]);
        if(method==='pinkie.home.lines'){
          if(deferred)return new Promise(resolve=>window.finishLine=resolve);
          return Promise.resolve({lines:reply});
        }
        if(method==='sessions.list'){
          if(params?.includeDerivedTitles)return Promise.resolve({sessions:[row]});
          return Promise.resolve({sessions:[]});
        }
        if(method==='chat.history')return Promise.resolve({messages:carry?[{role:'user',content:'prior'}]:[]});
        if(method==='pinkie.session.prefs.get')return Promise.resolve({ok:true,dispatch:'solo'});
        if(method==='pinkie.session.prefs.set')return Promise.resolve({ok:true,dispatch:carry});
        return Promise.reject(Error('unexpected fixture RPC '+method));
      },
      ...(carry?{createSession:async()=>{history.replaceState(null,'','/chat?session='+encodeURIComponent(next));pane.state.sessionKey=next;return next;}}:{})
    };
  },{mode,hour,random,stored,reply,deferred,carry,key});
  await aliasNativeSessionPanes(page);
  await page.evaluate(()=>{window.nativeStartupFixtureStart=performance.now();});
  await bootNativeSessionTools(page,{startupHome:true});
  await page.waitForFunction(()=>typeof window.__laolaoStartupHome?.mount==='function'&&document.querySelector('.laolao-startup-home__greeting'));
  assert.equal(await page.locator('script[src*="laolao-startup-home.js"]').count(),0);
  return page;
}
