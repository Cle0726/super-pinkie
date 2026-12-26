// K8-1 P209: actual packaged native "等你" card, with exact cue origin,
// expiry text, and navigation contracts. Only gateway data is synthetic.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {openBoardFixture,view} from './helpers/native-board-contract-fixture.mjs';
const engine=process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
let browser;
before(async()=>{browser=await launchRealBrowser(engine,playwright());});
after(async()=>{await browser?.close();});
const own={id:'a',kind:'ask_user',sessionKey:'agent:metre:p',title:'Metre',text:'问一句',askedAt:1,fromChild:false};
const child={id:'b',kind:'confirm',sessionKey:'agent:learning:kid',title:'资料摘要',text:'想执行：ls',askedAt:2,fromChild:true};
async function render(){
  const now=Date.now();
  const p=await openBoardFixture(browser,{cfg:{now,view:view({at:now,pending:[own,{...child,expiresAt:now+5*60_000}]})}});
  return {...p,cues:p.tab.locator('.pk-mb-cue')};
}
test('子会话上浮的待办标「来自子会话」，父会话自己的不标',async()=>{
  const {tab,cues}=await render();
  try{
    assert.equal(await cues.count(),2);
    assert.ok(!(await cues.nth(0).textContent()).includes('来自子会话'));
    assert.ok((await cues.nth(1).textContent()).includes('来自子会话'));
    assert.ok((await cues.nth(1).textContent()).includes('资料摘要'));
  }finally{await tab.close();}
});
test('带过期时间的待办显示还剩多久；没有的不显示',async()=>{
  const {tab,cues}=await render();
  try{
    assert.doesNotMatch(await cues.nth(0).textContent(),/还剩/);
    assert.match(await cues.nth(1).textContent(),/还剩 5:00/);
  }finally{await tab.close();}
});
test('去回答跳到待办所在的会话（子会话的跳子会话）',async()=>{
  const {tab,cues}=await render();
  try{
    const buttons=tab.locator('.pk-mb-cue button',{hasText:'去回答'});
    assert.equal(await buttons.count(),2);
    await buttons.nth(1).click();await buttons.nth(0).click();
    assert.deepEqual(await tab.evaluate(()=>window.__nav),['agent:learning:kid','agent:metre:p']);
  }finally{await tab.close();}
});
