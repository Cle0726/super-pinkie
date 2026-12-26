// Run the approved prompt oracle against the installed Core's actual public
// home owner. No legacy VM, copied implementations or simulated prompt logic.
import assert from 'node:assert/strict';
import {metrePage} from './metre-page.mjs';

export async function nativeHomePage(t, options={}) {
  return metrePage(t, () => typeof window.__pinkieMetreHome?.destroy === 'function' && !!window.LaolaoMetrePrompts?.categories?.length && document.querySelector('.pk-metre-prompt__text'), options => {
    document.body.innerHTML = '<main class="content"><div class="dashboard-header"></div><div class="agent-chat__welcome" style="min-height:120px"></div><div class="agent-chat__composer-combobox"><textarea></textarea></div></main><aside class="sidebar"><div class="sidebar-recent-session--active"><span class="sidebar-recent-session__name">sidebar title</span></div></aside>';
    if (options.usage) history.replaceState(null, '', '/usage');
    sessionStorage.setItem('laolao:startup-home-seen','1');
    const probe = window.homeProbe = {hidden:false, timers:new Map(), next:100000000, now:new Date(2026,10,17,15).getTime()};
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>probe.hidden});
    Date.now=()=>probe.now;
    const set=window.setTimeout.bind(window), clear=window.clearTimeout.bind(window);
    // Capture only the 25/45/90s prompt timer. Other Core timers continue normally.
    window.setTimeout=(fn,delay,...args)=>{
      if ([25000,45000,90000].includes(delay)) {const id=++probe.next;probe.timers.set(id,{fn:()=>fn(...args),delay});return id;}
      return set(fn,delay,...args);
    };
    window.clearTimeout=id=>{if(probe.timers.delete(id))return;clear(id);};
  }, options);
}

export async function nativeHomeAssertions(t, run, fixtures={}) {
  const page=await nativeHomePage(t);
  const result=await page.evaluate(({source,fixtures})=>{
    const assertions=[];
    const assert=Object.fromEntries(['equal','notEqual','deepEqual','ok','match','doesNotMatch'].map(method=>[method,(...args)=>assertions.push([method,structuredClone(args)])]));
    const homeEnv=()=>({home:window.__pinkieMetreHome,bank:window.LaolaoMetrePrompts});
    const data=fixtures.data;
    const read=file=>{if(!(file in fixtures))throw Error('unknown fixture '+file);return fixtures[file];};
    let error=null;
    try {new Function('assert','homeEnv','data','read',`return (${source})();`)(assert,homeEnv,data,read);}
    catch(e){error=String(e?.stack||e);}
    return {assertions,error};
  },{source:run.toString(),fixtures});
  assert.equal(result.error,null);
  assert.ok(result.assertions.length>0);
  for(const [method,args] of result.assertions)assert[method](...args);
}
