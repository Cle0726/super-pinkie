// P6: exercise the actual compiled controller's progress tracks. Keep the
// original five-element first-frame/order/finish guards and the unsupported
// dimensions/WAAPI branch, now at the native browser API rather than copied
// private source slices from the retired injection.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const NAMES=['fill','fillSurface','litViewport','lit','tip'];

async function run(t, opts={}) {
  const {nativeFxPage}=await import('./helpers/native-mode-transition.mjs');
  const page=await nativeFxPage(t);
  return page.evaluate(async({width=200,height=8,animate=true,computed='none',finish=false,finishAgain=false})=>{
    const names={ 'fill-viewport':'fill','fill-surface':'fillSurface',
      'message--lit-viewport':'litViewport','message--lit':'lit','tip':'tip' };
    const which=el=>Object.keys(names).find(n=>el?.classList?.contains('laolao-mode-transition__'+n));
    const log=[],tracks={},styles={};
    const originalCreate=document.createElement,originalNow=performance.now,originalAnimate=Element.prototype.animate,
      originalComputed=window.getComputedStyle;
    const raf=window.requestAnimationFrame,caf=window.cancelAnimationFrame;
    let id=0;const queue=new Map();
    window.requestAnimationFrame=fn=>{queue.set(++id,fn);return id};
    window.cancelAnimationFrame=n=>queue.delete(n);
    document.createElement=function(tag,...args){
      const el=originalCreate.call(this,tag,...args);
      if(tag==='span') {
        // Record actual property writes, not the CSS animation's rendered
        // value. The original setter still applies each transform.
        const style=el.style;
        Object.defineProperty(style,'transform',{configurable:true,
          get(){return style.getPropertyValue('transform')},
          set(value){const n=names[which(el)]; if(n){log.push('style '+n);styles[n]=value;} style.setProperty('transform',value)}
        });
        if(!animate) el.animate=undefined;
      }
      if(tag==='div') {
        const w=Object.getOwnPropertyDescriptor(Element.prototype,'clientWidth');
        const h=Object.getOwnPropertyDescriptor(Element.prototype,'clientHeight');
        Object.defineProperty(el,'clientWidth',{configurable:true,get(){return this.classList.contains('laolao-mode-transition__progress')?width:w.get.call(this)}});
        Object.defineProperty(el,'clientHeight',{configurable:true,get(){return this.classList.contains('laolao-mode-transition__progress')?height:h.get.call(this)}});
      }
      return el;
    };
    performance.now=()=>{log.push('now');return 1000};
    Element.prototype.animate=function(keyframes,options){
      const target=names[which(this)];
      const a=originalAnimate.call(this,keyframes,options);
      if(target){
        log.push('animate '+target);
        (tracks[target] ||= []).push({first:keyframes[0].transform,duration:options.duration,easing:options.easing,fill:options.fill});
        const cancel=a.cancel.bind(a);a.cancel=()=>{log.push('cancel '+target);return cancel()};
      }
      return a;
    };
    window.getComputedStyle=function(el,...rest){
      if(names[which(el)]==='fill'){
        log.push('computed fill');
        if(computed!=='none')return new Proxy(originalComputed.call(this,el,...rest),{get(target,key){if(key==='transform')return computed;const val=Reflect.get(target,key,target);return typeof val==='function'?val.bind(target):val}});
      }
      return originalComputed.call(this,el,...rest);
    };
    let handle;
    try{
      const api=window.PinkieModeTransitionFx;
      if(!api.supported('project'))throw Error('actual WebGL unavailable');
      handle=api.play({id:'project',label:'项目',phrases:['准备中'],readyPhrase:'已就绪'});
      await handle.ready;
      const first={log:[...log],tracks:JSON.parse(JSON.stringify(tracks)),styles:{...styles}};
      log.length=0;
      if(finish)handle.finish();
      const last={log:[...log],tracks:JSON.parse(JSON.stringify(tracks)),styles:{...styles}};
      if(finishAgain)handle.finish();
      return {first,last,repeat:log.slice(last.log.length)};
    }finally{
      handle?.abort();await handle?.done;
      document.createElement=originalCreate;performance.now=originalNow;
      Element.prototype.animate=originalAnimate;window.getComputedStyle=originalComputed;
      window.requestAnimationFrame=raf;window.cancelAnimationFrame=caf;
    }
  },opts);
}
const startOrder=[...NAMES.map(n=>'style '+n),'now',...NAMES.map(n=>'animate '+n)];

test('等待进度：五个元素先写首帧，再取 lastNow，再按同样顺序起动画',{timeout:60_000},async t=>{
  const {first}=await run(t);
  const start=first.log.indexOf('style fill');
  assert.ok(start>=0,'first frame exists');
  assert.deepEqual(first.log.slice(start,start+startOrder.length),startOrder,first.log.join(' | '));
  assert.match(first.styles.fill,/^scaleX\(/);
  assert.equal(first.styles.litViewport,first.styles.fill);
  assert.equal(first.styles.lit,first.styles.fillSurface);
  assert.match(first.styles.tip,/^translateX\(.+px\)$/);
  assert.ok(Math.abs(parseFloat(first.styles.fill.slice(7))-(8+(200-8)*.08)/200)<1e-9,'initial progress exactly 8% with the rounded-end floor');
  for(const n of NAMES){
    assert.equal(first.tracks[n].length,1);
    assert.equal(first.styles[n],first.tracks[n][0].first,n+' first frame');
    assert.equal(first.tracks[n][0].duration,15000);
    assert.equal(first.tracks[n][0].easing,'linear');
    assert.equal(first.tracks[n][0].fill,'forwards');
  }
});

test('等待进度：量不到宽度或不能 animate 时不写首帧，只记 lastNow',{timeout:120_000},async t=>{
  for(const options of [{width:0},{animate:false}]){
    const {first,last}=await run(t,{...options,finish:true});
    assert.ok(first.log.includes('now'),'scene clock still takes now');
    assert.equal(first.log.some(line=>/^style |^animate /.test(line)),false,first.log.join(' | '));
    assert.deepEqual(first.tracks,{});
    assert.deepEqual(first.styles,{});
    assert.deepEqual(last.tracks,{});
  }
});

test('走完：先读当前进度、取消旧动画，再写新首帧、起 FINISH 时长的动画，不再取 now',{timeout:60_000},async t=>{
  const {last}=await run(t,{computed:'matrix(0.5, 0, 0, 1, 0, 0)',finish:true});
  const order=last.log;
  // Public finish samples the progress before invoking finishProgressTracks;
  // its inner sequence must still read once immediately before all cancels.
  const start=order.lastIndexOf('computed fill');
  assert.ok(start>=0);
  assert.deepEqual(order.slice(start),['computed fill',...NAMES.map(n=>'cancel '+n),...NAMES.map(n=>'style '+n),...NAMES.map(n=>'animate '+n)],order.join(' | '));
  assert.ok(!order.includes('now'));
  assert.equal(last.styles.fill,'scaleX(0.5)');
  assert.equal(last.styles.litViewport,last.styles.fill);
  assert.equal(last.styles.lit,last.styles.fillSurface);
  for(const n of NAMES){
    assert.equal(last.tracks[n].length,2);
    assert.equal(last.styles[n],last.tracks[n][1].first);
    assert.equal(last.tracks[n][1].duration,380);
  }
});

test('走完：没有在跑的动画时什么都不做',{timeout:60_000},async t=>{
  const {first,last,repeat}=await run(t,{animate:false,finish:true,finishAgain:true});
  assert.deepEqual(first.tracks,{});
  assert.deepEqual(last.tracks,{});
  assert.deepEqual(last.log,[]);
  assert.deepEqual(repeat,[]);
});
