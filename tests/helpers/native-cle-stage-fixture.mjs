import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {bootControlUi} from './control-ui-native.mjs';

const ORIGIN='http://native-cle-stage.invalid';

// An inert, same-origin fixture for the actual compiled native stage. The
// native controller owns the labels and decoration; only DOM rows and gateway
// records are synthetic. No legacy stage or helper is loaded.
export async function openNativeCleStage(browser,{route='/chat?session=main',mode='project',webgl=false,deviceScaleFactor=1}={}) {
  const page=await browser.newPage({reducedMotion:webgl?'no-preference':'reduce',deviceScaleFactor});
  try {
    await page.route('**/*',r=>r.abort());
    await page.routeWebSocket('**/*',socket=>socket.close());
    if(webgl)for(const file of ['laolao-vendor-three.module.min.js','laolao-vendor-three.core.min.js'])await page.route(ORIGIN+'/'+file+'*',r=>r.fulfill({contentType:'application/javascript',path:fileURLToPath(new URL('../../ui/injections/'+file,import.meta.url))}));
    await page.route(ORIGIN+route,r=>r.fulfill({contentType:'text/html; charset=utf-8',
      body:`<!doctype html><html data-laolao-mode="${mode}"${webgl?'':' data-pinkie-lite="1"'}><body></body></html>`}));
    await page.goto(ORIGIN+route);
    await bootControlUi(page,()=>typeof window.Pinkie?.cleStage?.controller?.scan==='function'
      && typeof window.Pinkie?.cleStage?.animation?.createInk==='function',{inlineStyles:true});
    assert.equal(await page.locator('script[src*="laolao-cle-stage.js"],script[src*="laolao-cle-space.js"]').count(),0);
    return page;
  }catch(error){await page.close();throw error;}
}

// Preserve the actual classification from the controller's normal row scan,
// including label reverse lookups and the finished-run aggregation.
export async function nativeStageRows(page,specs,labels) {
  return page.evaluate(({specs,labels})=>{
    const stage=window.Pinkie.cleStage.controller;
    const previousLabels=window.__pinkieToolLabels;
    if(labels)window.__pinkieToolLabels=labels;
    const thread=document.createElement('div');thread.className='chat-thread-inner';
    const card=document.createElement('div');card.className='chat-group chat-group--process';
    const details=document.createElement('details');details.className='pinkie-process';details.open=true;
    const summary=document.createElement('summary');summary.className='pinkie-process__summary';
    const meta=document.createElement('span');meta.className='pinkie-process__meta';meta.textContent='已完成';summary.append(meta);
    const rows=document.createElement('div');rows.className='pinkie-process__rows';
    details.append(summary,rows);card.append(details);thread.append(card);document.body.append(thread);
    try {
      for(const [i,s] of specs.entries()){
        const group=document.createElement('div');group.className='chat-group tool';
        group.dataset.messageId='tool:fixture:'+(s.id||'row-'+i);
        const row=document.createElement('button');row.className='chat-tool-msg-summary';
        if(s.kind)row.dataset.toolKind=s.kind;
        if(s.label!==undefined){
          const label=document.createElement('span');label.className='chat-tool-msg-summary__label';
          label.textContent=s.label;row.append(label);
        }
        if(s.detail!==undefined){
          const detail=document.createElement('span');detail.className='chat-tool-msg-summary__names';
          detail.textContent=s.detail;row.append(detail);
        }
        group.append(row);rows.append(group);
      }
      stage.scan();
      const button=thread.querySelector('.cle-run');
      return {
        kinds:[...thread.querySelectorAll('.chat-tool-msg-summary')].map(row=>row.dataset.toolKind),
        label:button?.querySelector('b')?.textContent,
        detail:button?.querySelector('span')?.textContent,
        count:thread.querySelectorAll('.cle-run').length,
      };
    }finally{thread.remove();if(labels)window.__pinkieToolLabels=previousLabels;stage.scan();}
  },{specs,labels});
}

// Synthetic gateway records use the published real controller; its
// classification, detail normalization, memo and queue are not recreated.
export async function nativeStageCalls(page,cases,{session='agent:main:main'}={}) {
  return page.evaluate(({cases,session})=>{
    const stage=window.Pinkie.cleStage.controller;
    stage.handleSessionSelected();
    stage.handleGatewayEvent({event:'agent',payload:{sessionKey:session,stream:'lifecycle',data:{phase:'start'}}});
    return cases.map(({name,args},i)=>{
      const id='contract-call-'+i;
      stage.handleGatewayEvent({event:'agent',payload:{sessionKey:session,stream:'tool',data:{phase:'start',name,args,toolCallId:id}}});
      const a=stage.args[id];
      return a?{kind:a.k,text:a.t,mono:a.m}:null;
    });
  },{cases,session});
}
