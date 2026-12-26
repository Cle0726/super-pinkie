'use strict';
// Exercise the real packaged native startup heading and landmark on a reused fixture.
const {before,after,test}=require('node:test');
const assert=require('node:assert/strict');
let browser,openStartupFixture;
before(async()=>{
  ({openStartupFixture}=await import('./helpers/native-startup-lines.mjs'));
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
});
after(async()=>{await browser?.close();});
for(const [from,to,beforeName,afterName] of [
  ['chat','metre','碧琪的首页','首页'],
  ['metre','chat','首页','碧琪的首页'],
  ['chat','thinking','碧琪的首页','碧琪的首页'],
]){
  test('B11: the reused home landmark agrees with a fresh '+from+' → '+to+' greeting',async t=>{
    const old=await openStartupFixture(browser,t,{mode:from});
    const fresh=await openStartupFixture(browser,t,{mode:to});
    const label=page=>page.locator('.laolao-startup-home').getAttribute('aria-label');
    assert.equal(await label(old),beforeName);
    assert.equal(await label(fresh),afterName);
    const result=await old.evaluate(({from,to})=>{
      const home=document.querySelector('.laolao-startup-home'), heading=home.querySelector('h2');
      const records=[],observer=new MutationObserver(rs=>records.push(...rs));
      observer.observe(home,{attributes:true,attributeFilter:['aria-label']});
      function render(mode){document.documentElement.setAttribute('data-laolao-mode',mode);window.__laolaoStartupHome.mount();return {name:home.getAttribute('aria-label'),text:heading.textContent,same:document.querySelector('.laolao-startup-home')===home&&home.querySelector('h2')===heading,writes:observer.takeRecords().map(r=>r.attributeName)};}
      const next=render(to),again=render(to),back=render(from);observer.disconnect();
      return {next,again,back};
    },{from,to});
    assert.equal(result.next.same,true);
    assert.equal(result.next.name,afterName);
    assert.equal(result.next.text,await fresh.locator('.laolao-startup-home h2').textContent());
    assert.deepEqual(result.next.writes,beforeName===afterName?[]:['aria-label']);
    assert.equal(result.again.same,true);assert.deepEqual(result.again.writes,[]);
    assert.equal(result.back.name,beforeName);assert.equal(result.back.same,true);
  });
}
