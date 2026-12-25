// B16: actual native backstage owner uses the real layout box guard. The
// counterexample bypasses only that browser geometry read: CSS still hides
// the band, so disabling the guard must leave an open orphaned dialog.
import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {openBackstageHarness,openBackstagePage} from './helpers/metre-native-backstage.mjs';
let harness;
before(async()=>{harness=await openBackstageHarness();},{timeout:120_000});
after(async()=>{await harness?.close();});

async function run(view,bypass=false) {
  const {page:tab,context}=await openBackstagePage(harness,{width:1440,height:900});
  try{
    await tab.evaluate(()=>{
      window.__pinkieMetreBoardData={data:{sessions:[{key:'e1',external:true,engineName:'Codex',state:'fail'},{key:'e2',external:true,engineName:'Kiro',state:'wait'}]}};
      window.dispatchEvent(new Event('pinkie:run-view'));
    });
    await tab.locator('.pk-metre-backstage').click();
    const opened=await tab.locator('.pk-bs__pop[role="dialog"]').count();
    const oldRects=await tab.locator('.pk-metre-backstage').evaluate(el=>[...el.getClientRects()].map(r=>({x:r.x,y:r.y,width:r.width,height:r.height})));
    assert.ok(oldRects.length>0,'旧布局框确实存在');
    await tab.setViewportSize({width:820,height:900});
    // The real native band lives in the active pane. As in the old isolated
    // fixture, change only the narrow-workbench mode markers without a click.
    const after=await tab.evaluate(({view,bypass,oldRects})=>{
      const band=document.querySelector('.pk-metre-backstage');
      if(bypass)band.getClientRects=()=>oldRects;
      Object.assign(document.querySelector('.agent-chat__input').style,{left:'24px',width:'772px'});
      document.documentElement.dataset.pkWbNarrow='1';document.documentElement.dataset.pkWbView=view;
      window.dispatchEvent(new CustomEvent('pinkie:run-view',{detail:{}}));
      return {pops:document.querySelectorAll('.pk-bs__pop').length,band:getComputedStyle(band).display!=='none'};
    },{view,bypass,oldRects});
    return {opened,...after};
  }finally{await context.close();}
}

test('.pk-bs__pop: the engine popover closes when the B16 rule hides the band on the narrow code page, and stays open on the narrow chat page',{timeout:120_000},async()=>{
  const code=await run('code');
  assert.equal(code.opened,1,'前提：1440 点「引擎」开出弹层');
  assert.equal(code.band,false,'前提：窄窗代码页带子被 B16 藏起');
  assert.equal(code.pops,0,'窄窗代码页：带子藏了，弹层跟着收起，不留开着的 dialog');
  const chat=await run('chat');
  assert.equal(chat.band,true,'对照：窄窗对话页带子照常显示');
  assert.equal(chat.pops,1,'对照：带子还在时弹层不被误关');
  // Keep the negative control: bypass the real guard's getClientRects check,
  // while code-page CSS still hides the band.
  const before=await run('code',true);
  assert.equal(before.band,false,'反例前提仍被 B16 隐藏');
  assert.equal(before.pops,1,'反例没生效：去掉布局框判断后弹层应留在页面里');
});
