// K8-4 section 3.2 / 6.2: native Metre board voice stop, actual browser
// clicks and the RPC requests dispatched by the compiled owner.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {playwright} from '../tools/study-desk/harness.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {openBoardFixture,view,hoverRow,actBtn} from './helpers/native-board-contract-fixture.mjs';
let browser;
before(async()=>{browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium',playwright());});
after(async()=>{await browser?.close();});
const voice=(extras)=>({title:'活',state:'run',status:'running',statusText:'在奏',startedAt:Date.now()-100000,lastActiveAt:Date.now(),spans:[],usage:{},modeName:'',model:'',...extras});
async function stopButton(voice){
  const p=await openBoardFixture(browser,{cfg:{view:view({sessions:[voice]})}});
  const button=actBtn(p.tab,'活','停止');
  await hoverRow(p.tab,'活');
  const start=(await p.called('pinkie.metre.board')).length;
  const press=async()=>{
    await button.evaluate(el=>{window.__clickedStop=el;});
    await button.click();
    await p.tab.waitForFunction(n=>window.__calls.filter(c=>c.method==='pinkie.metre.board').length>=n+1,start);
  };
  const calls=async()=> (await p.calls()).filter(c=>['pinkie.engines.stop','chat.abort'].includes(c.method));
  return {...p,button,press,calls,refreshes:async()=>(await p.called('pinkie.metre.board')).length-start};
}
test('外部引擎声部点「停止」：走 pinkie.engines.stop，参数带 threadId，不调 chat.abort',async()=>{
  const s=await stopButton(voice({key:'agent:metre:pinkie-child:ext1',external:true,engine:'codex',threadId:'thr-42'}));
  try{
    assert.equal(await s.button.count(),1,'在跑的声部要有「停止」');
    await s.press();
    const calls=await s.calls();
    assert.deepEqual(calls.map(c=>c.method),['pinkie.engines.stop']);
    assert.deepEqual(calls[0].params,{threadId:'thr-42'});
    assert.equal(await s.tab.evaluate(()=>window.__clickedStop.disabled),true);
    assert.equal(await s.refreshes(),1);
  }finally{await s.tab.close();}
});
test('反例：网关声部点「停止」仍走 chat.abort，不碰引擎接口',async()=>{
  const s=await stopButton(voice({key:'agent:project:pinkie-child:aaaa'}));
  try{
    await s.press(); const calls=await s.calls();
    assert.deepEqual(calls.map(c=>c.method),['chat.abort']);
    assert.deepEqual(calls[0].params,{sessionKey:'agent:project:pinkie-child:aaaa',preserveSideRuns:false});
  }finally{await s.tab.close();}
});
test('外部声部没有 threadId（交出去还没返回）时不乱发请求',async()=>{
  const s=await stopButton(voice({key:'agent:metre:pinkie-child:ext2',external:true,engine:'codex'}));
  try{
    await s.press();
    assert.deepEqual(await s.calls(),[]);
    assert.equal(await s.refreshes(),1);
  }finally{await s.tab.close();}
});
