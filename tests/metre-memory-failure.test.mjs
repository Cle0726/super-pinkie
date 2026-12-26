// Execute the packaged native memory card with the same success, reject,
// timeout and explicit false gateway outcomes as the previous isolated VM.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {openBoardFixture,memAct} from './helpers/native-board-contract-fixture.mjs';
let browser;
before(async()=>{browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium',playwright());});
after(async()=>{await browser?.close();});
async function setup(outcome,pinned=false){
  const p=await openBoardFixture(browser,{cfg:{memory:[{id:'a',category:'overview',text:'原记忆',pinned}]}});
  const {tab}=p;
  await tab.locator('.pk-mb-memory__list li').waitFor();
  await tab.evaluate(outcome=>window.__memoryOutcome=outcome,outcome);
  const initial=(await p.called('pinkie.metre.memory',c=>c.params.action==='list')).length;
  const refreshes=async()=>(await p.called('pinkie.metre.memory',c=>c.params.action==='list')).length-initial;
  const notice=tab.locator('.pk-mb-memory [role=alert]');
  const button=async(action)=>memAct(tab, new RegExp('^'+({pin:'钉住',unpin:'取消钉住',edit:'编辑',delete:'删除'}[action])+'$'));
  return {...p,refreshes,notice,button};
}
for(const action of ['pin','unpin','edit','delete'])for(const outcome of ['reject','false','timeout','success']){
  test(`${action} ${outcome}: 失败提示且不刷新，成功才刷新`,async()=>{
    const s=await setup(outcome,action==='unpin');
    const {tab}=s;
    try{
      const button=await s.button(action);
      await button.click();
      if(action==='edit'){
        const input=tab.locator('.pk-mb-memory__list li input');
        await input.fill('新记忆');await input.press('Enter');
      }else if(action==='delete'){
        assert.equal((await s.called('pinkie.metre.memory',c=>c.params.action==='delete')).length,0);
        await (await memAct(tab,/^确定删除$/)).click();
      }
      const expected=action==='unpin'?'pin':action;
      await tab.waitForFunction(a=>window.__calls.some(c=>c.method==='pinkie.metre.memory'&&c.params.action===a),expected);
      const calls=await s.called('pinkie.metre.memory',c=>c.params.action===expected);
      assert.equal(calls.length,1);
      if(outcome==='success'){
        await tab.waitForFunction(n=>window.__calls.filter(c=>c.method==='pinkie.metre.memory'&&c.params.action==='list').length===n+1,1);
        assert.equal(await s.refreshes(),1);assert.equal(await s.notice.count(),0);
      }else{
        await s.notice.waitFor();assert.match(await s.notice.textContent(),/没.+再试一次/);
        assert.equal(await s.refreshes(),0);
        assert.equal(await tab.locator('.pk-mb-memory__list li span').first().textContent(),'原记忆');
        if(['delete','pin','unpin'].includes(action))assert.equal(await (await s.button(action)).textContent(),{delete:'删除',pin:'钉住',unpin:'取消钉住'}[action]);
      }
    }finally{await tab.close();}
  });
}
test('失败后重试：旧提示消失，成功时刷新',async()=>{
  const s=await setup('false');
  try{
    await (await s.button('pin')).click();
    await s.notice.waitFor();assert.equal(await s.notice.count(),1);
    await s.tab.evaluate(()=>window.__memoryOutcome='success');
    await (await s.button('pin')).click();
    await s.notice.waitFor({state:'detached'});
    await s.tab.waitForFunction(()=>window.__calls.filter(c=>c.method==='pinkie.metre.memory'&&c.params.action==='list').length===2);
    assert.equal(await s.notice.count(),0);assert.equal(await s.refreshes(),1);
  }finally{await s.tab.close();}
});
