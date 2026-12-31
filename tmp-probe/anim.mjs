import {spawn} from 'node:child_process'; import {writeFileSync,mkdtempSync} from 'node:fs'; import {tmpdir} from 'node:os'; import {join} from 'node:path';
const [exe,...flags]=process.argv.slice(2); const dir=mkdtempSync(join(tmpdir(),'anim-'));
const html=`<!doctype html><style>body{margin:0;background:#123;height:100vh}canvas{position:fixed;inset:0}.g{position:absolute;width:300px;height:200px;backdrop-filter:blur(26px);background:#fff2}
@keyframes f{to{background-position:-64px 50%}} b{position:absolute;left:40px;top:40px;font:700 20px sans-serif;background-image:repeating-linear-gradient(90deg,#a45bc7 0%,#f49bd8 16%,#f4f5ff 24%,#77dcf0 36%,#a45bc7 50%);background-size:128px 100%;background-position:0 50%;-webkit-background-clip:text;-webkit-text-fill-color:transparent;filter:drop-shadow(0 0 3px #a45bc7)}</style><canvas id=c></canvas>
${Array.from({length:12},(_,i)=>`<div class=g style="left:${(i%4)*310}px;top:${(i/4|0)*210}px"></div>`).join('')}<b id=b>ULTRA</b><script>
let id=0,tm=0,gen=0;const c=document.getElementById('c'),x=c.getContext('2d');c.width=1265;c.height=763;let n=0;const paint=()=>{n++;x.clearRect(0,0,1265,763);x.fillStyle='#8cd';for(let i=0;i<40;i++)x.fillRect((i*36+n)%1265,0,1,763)};
window.go=(m)=>{gen++;const g=gen;cancelAnimationFrame(id);clearTimeout(tm);b.style.animation='none';b.offsetWidth;b.style.animation='';n=0;
 if(m[0]==='text')b.style.animation='f 4s '+m[1]+' infinite';
 if(m[0]==='raf'){let last=0;const f=t=>{if(g!==gen)return;id=requestAnimationFrame(f);if(t-last<1000/m[1]-1)return;last=t;paint()};id=requestAnimationFrame(f)}
 if(m[0]==='timer'){const f=()=>{if(g!==gen)return;paint();tm=setTimeout(()=>{id=requestAnimationFrame(f)},1000/m[1]-2)};id=requestAnimationFrame(f)}
};window.count=()=>n</script>`;
writeFileSync(join(dir,'p.html'),html);
const p=spawn(exe,['--headless=new','--remote-debugging-port=9333','--user-data-dir='+join(dir,'u'),'--no-first-run','--window-size=1265,763',...flags,'file:///'+join(dir,'p.html').replaceAll('\\','/')],{stdio:'ignore'});
const say=m=>console.log('STEP '+m+' '+Date.now()); setTimeout(()=>{say('gave up');process.exit(2)},100000);
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); let t; for(let i=0;i<60&&!t;i++){await sleep(500);try{t=(await(await fetch('http://127.0.0.1:9333/json')).json()).find(q=>q.type==='page'&&q.url.includes('p.html'))}catch{}}
say('page '+t?.url);const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let k=0;const w=new Map(),ev=[];let done;ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){w.get(m.id)?.(m.result)}else if(m.method==='Tracing.dataCollected')ev.push(...m.params.value);else if(m.method==='Tracing.tracingComplete')done?.()};
const send=(method,params={})=>new Promise(r=>{w.set(++k,r);ws.send(JSON.stringify({id:k,method,params}))});say('open');await send('Performance.enable');
const M=async()=>Object.fromEntries((await send('Performance.getMetrics')).metrics.map(q=>[q.name,q.value]));
for(const m of [['none'],['text','linear'],['text','steps(96)'],['text','steps(64)'],['raf',30],['timer',30],['raf',15],['timer',15],['timer',8]]){
 await send('Runtime.evaluate',{expression:`go(${JSON.stringify(m)})`});await sleep(600);ev.length=0;
 await send('Tracing.start',{transferMode:'ReportEvents',traceConfig:{includedCategories:['devtools.timeline','disabled-by-default-devtools.timeline','disabled-by-default-devtools.timeline.frame']}});
 const a=await M();await sleep(4000);const b=await M();const cnt=(await send('Runtime.evaluate',{expression:'count()'})).result.value;const fin=new Promise(r=>done=r);await send('Tracing.end');await Promise.race([fin,sleep(8000)]);
 const c={};for(const e of ev)c[e.name]=(c[e.name]||0)+(e.ph==='E'?0:1);
 console.log('ANIM '+JSON.stringify({m:m.join(' '),perSec:{style:+((b.RecalcStyleCount-a.RecalcStyleCount)/4).toFixed(1),task_ms:+((b.TaskDuration-a.TaskDuration)*250).toFixed(1),mainFrame:(c.BeginMainThreadFrame||0)/4,paint:(c.Paint||0)/4,draw:(c.DrawFrame||0)/4,raf:(c.FireAnimationFrame||0)/4},painted:cnt}));
}
p.kill();process.exit(0);
