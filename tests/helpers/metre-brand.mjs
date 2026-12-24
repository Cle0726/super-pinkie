import assert from 'node:assert/strict';
import {metrePage} from './metre-page.mjs';

// Verify the pendulum's shared two-beat wall clock on the compiled Control UI.
// The lower four-beat indicators are intentionally excluded from this crop.
export async function assertNativeBrandBeat(t) {
  const page=await metrePage(t,()=>typeof window.__pinkieMetreBrand?.dispose==='function');
  await page.setViewportSize({width:900,height:700});
  await page.emulateMedia({reducedMotion:'no-preference'});
  const result=await page.evaluate(()=>{
    const api=window.__pinkieMetreBrand;
    const root=document.documentElement;
    const now=Date.now;
    const priorReduce=root.hasAttribute('data-pinkie-reduce-motion');
    root.setAttribute('data-laolao-mode','metre');
    root.removeAttribute('data-pinkie-reduce-motion');
    const beat=60000/72;
    let time=0;
    Date.now=()=>time;
    const capture=()=>{
      window.dispatchEvent(new Event('resize'));
      const c=document.querySelector('#pk-metre-brand canvas');
      const pitch=Math.max(7,Math.min(11,Math.floor(Math.min(c.clientWidth,c.clientHeight)/82)));
      const rows=Math.ceil(c.clientHeight/pitch),top=Math.max(3,Math.floor(rows*.1));
      const end=top+Math.max(20,Math.min(30,Math.floor(rows*.3)))+3;
      const h=Math.min(c.height,Math.round(end*pitch*Math.min(2,devicePixelRatio||1)));
      const data=c.getContext('2d').getImageData(0,0,c.width,h).data;
      // No reliance on screenshot files; compare actual pixel arrays in-page.
      return [...data];
    };
    try {
      if(!api.open())throw Error('Metre brand did not open');
      const a=capture();
      time=beat;
      const other=capture();
      api.close();
      time=beat*2;
      api.open();
      const b=capture();
      const equal=(x,y)=>x.length===y.length&&x.every((v,i)=>v===y[i]);
      return {twoBeat:equal(a,b),opposite:!equal(a,other),nonempty:a.some(v=>v!==0),native:typeof api.dispose==='function'};
    } finally {api.close();Date.now=now;root.toggleAttribute('data-pinkie-reduce-motion',priorReduce);}
  });
  assert.deepEqual(result,{twoBeat:true,opposite:true,nonempty:true,native:true},'pendulum shares the two-beat epoch clock and still moves at the opposite phase');
}
