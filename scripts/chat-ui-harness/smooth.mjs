import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {setTimeout as wait} from 'node:timers/promises';
const {chromium}=createRequire(import.meta.url)('playwright');
const [dir, label='probe', modes='base', sizes='2000', histories='0', repeats='3', step='0']=process.argv.slice(2);
const repo=path.resolve(import.meta.dirname,'../..');
const site=path.resolve(dir,'site'), inj=path.join(repo,'ui/injections');
const read=(...f)=>fs.readFileSync(path.join(...f),'utf8');
const fake=read(import.meta.dirname,'fake-gateway.js').replace('window.__fake = {','window.__fake = {startRun,chatDelta,agentStream,');
const html=read(site,'smooth.html');
if (!html.includes('laolao-companion.js')) throw Error('注入失败');
const paragraph='每轮测试都使用相同的中文内容，检查聊天记录、表格和代码能否保持稳定。观察页面滚动、代码高亮和分块更新。';
const unit=['## 输出样例',paragraph.repeat(3),'- 第一步，准备数据\n- 第二步，运行程序\n- 第三步，核对结果','|项目|耗时|\n|---|---:|\n|排版|12|\n|脚本|18|','~~~typescript\nfunction add(x: number, y: number) {\n  return x + y;\n}\n~~~',paragraph+' 公式 $x^2+y^2=z^2$。','~~~python\nfor i in range(20):\n    print(i ** 2)\n~~~',paragraph,''].join('\n\n');
const cpu=()=>os.cpus().map(c=>[c.times.idle,Object.values(c.times).reduce((a,b)=>a+b)]).reduce(([a,b],[c,d])=>[a+c,b+d]);
async function sample(){const [i,t]=cpu();await wait(300);const [j,u]=cpu();return Math.round(100*(1-(j-i)/(u-t)))}
function space(){const s=fs.statfsSync(dir);if(process.platform==='win32' && s.bavail*s.bsize<1.5*1024**3)throw Error('磁盘低于 1.5 GiB')}
space();
const browser=await chromium.launch({headless:true,executablePath:process.platform==='win32'?'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe':'/usr/bin/google-chrome',args:['--headless=new','--no-first-run','--disable-background-networking','--disk-cache-size=16777216','--enable-gpu','--disable-extensions',...(process.platform==='linux'?['--enable-unsafe-swiftshader']:[])]});
const {gpu}=await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo');
const info={version:browser.version(),renderer:gpu.auxAttributes.glRenderer,composite:gpu.featureStatus.gpu_compositing,raster:gpu.featureStatus.rasterization};
console.log(info);
async function trial(mode,n,h,rep){
  space();
  const page=await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block',locale:'zh-CN'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message.slice(0,150)));
  const origin='http://127.0.0.1:19642';
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url());
    if(url.origin!==origin)return r.abort();
    const f=decodeURIComponent(url.pathname.slice(1));
    if(f==='chat')return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
    if(f==='control-ui-config.json')return r.fulfill({json:{basePath:'/',assistantName:'碧琪'}});
    for(const root of [inj,path.join(repo,'ui/assets'),site]){
      const file=path.resolve(root,f);
      if(!file.startsWith(root+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile())continue;
      if(f.endsWith('.js')||f.endsWith('.css')){
        let body=read(file);
        if(f==='laolao-process-card.js')body=body.replace('createObserver(records => {','createObserver(records => { if(window.measuring){window.cards++;if(window.variant==="card")return;}');
        if(f==='laolao-dom-watch.js')body=body.replace('function flush() {','function flush() { if(window.measuring){window.watches++;if(window.variant==="watch"){rafScheduled=false;pendingRecords=[];return;}}');
        if(mode==='width'&&f.endsWith('.css'))body=body.replaceAll(':has(.chat-text>:nth-child(2),.chat-text :is(ul,ol,table,pre,blockquote,hr,h1,h2,h3,h4))',':is(.streaming,[data-test-rich])');
        if(mode==='guard'&&f.endsWith('.css'))body=body.replaceAll(':has(link[href*="laolao-tool-stream.css"]:not([disabled]):not([data-pinkie-parked]))','[data-test-legacy-tool]');
        if(mode==='classic'&&f.endsWith('.css'))body=body.replaceAll(':has(>head>link[rel~=stylesheet][href*="laolao-classic-shell.css"])','[data-test-legacy-shell]');
        if(f==='laolao-buddy-rig.js')body=body.replace('frame(now) {','frame(now) { if(window.measuring){window.rig++; if(window.variant==="buddy"){this.raf=requestAnimationFrame(t=>this.frame(t));return;}}');
        if(f==='laolao-companion.js')body=body.replace('const draw = (now) => {','const draw = (now) => { if(window.measuring){window.amb++;if(window.variant==="ambient"){raf=requestAnimationFrame(draw);return;}}');
        return r.fulfill({contentType:f.endsWith('.js')?'text/javascript':'text/css',body});
      }
      return r.fulfill({path:file});
    }
    return r.fulfill({status:404,body:''});
  });
  const history=Array.from({length:h*2},(_,i)=>({role:i%2?'assistant':'user',content:[{type:'text',text:(i%2?unit.repeat(2):'请处理这组数据')+' 第'+i+'条'}],timestamp:Date.now()-(h*2-i)*60000}));
  await page.addInitScript({content:'window.variant='+JSON.stringify(mode)+';window.__fakeSeedHistory='+JSON.stringify(history)+';sessionStorage.setItem("laolao:startup-home-seen","1");localStorage.setItem("laolao:active-mode","unrestricted");localStorage.setItem("laolao.workspaceMode.v1","unrestricted");localStorage.setItem("openclaw.i18n.locale","zh-CN");'+fake});
  await page.goto(origin+'/chat?laolao-dock=1&session=agent%3Aunrestricted%3Adashboard%3Aharness0001');
  await page.waitForFunction(()=>window.__fake.state.sockets.size && document.querySelector('.chat-thread')&&!document.getElementById('laolao-splash'),null,{timeout:60000}).catch(async()=>{console.log(errors,await page.evaluate(()=>[document.querySelector('#laolao-splash')?.outerHTML.slice(0,220),typeof window.PinkieMotion,!!document.querySelector('.chat-thread'),[...document.scripts].map(s=>s.src).filter(s=>s.includes('splash')),document.body.innerText.slice(0,100),__fake.state.sockets.size,__fake.tail(5)]));throw Error('页面没准备好')});
  await page.evaluate(mode=>{
    if(['park','paragraph','code','table','rest'].includes(mode)){
      const style=document.createElement('style');
      const tags={park:'p,ul,ol,pre,blockquote,div,table',paragraph:'p',code:'div.code-block-wrapper,pre',table:'table',rest:'ul,ol,pre,blockquote,div,table'};
      style.textContent='.chat-bubble.streaming .chat-text > :is('+tags[mode]+'){content-visibility:auto;contain-intrinsic-block-size:auto 48px}';
      document.head.append(style);
    }
    if(mode==='glass'||mode==='has'||mode==='link'||mode==='root'||mode==='group'){
      const visit=rules=>{for(const rule of rules){
        if(rule.cssRules)visit(rule.cssRules);
        if(mode==='has' && rule.selectorText?.includes(':has('))rule.selectorText=':not(*)';
        if(mode==='link'&&rule.selectorText?.includes(':has(link'))rule.selectorText=rule.selectorText.replaceAll(':has(link',':has(> head > link');
        if(mode==='root'&&rule.selectorText?.includes(':has(')&&/^(?:html|body|:where\(html)/.test(rule.selectorText))rule.selectorText=':not(*)';
        if(mode==='group'&&rule.selectorText?.includes(':has(')&&rule.selectorText.includes('chat-group'))rule.selectorText=':not(*)';
        if(mode==='glass')rule.style?.removeProperty('backdrop-filter');
      }};
      for(const sheet of document.styleSheets)visit(sheet.cssRules);
    }
    __fake.startRun('bench','输出长回复');
  },mode);
  await wait(1700);
  const prefix=mode==='small'?n-600:0;
  const stream=unit.repeat(Math.ceil(n/unit.length)).slice(0,n);
  if(prefix>0){
    await page.evaluate(async text=>{
      __fake.chatDelta('bench',text,'');
      __fake.agentStream('bench','assistant',{text,delta:text});
      for(let i=0;i<5;i++) await new Promise(requestAnimationFrame);
    },stream.slice(0,prefix));
  }
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  const selectors=new Map();
  let paints=0,paintEnd=0,styled=0;
  cdp.on('Tracing.dataCollected',({value})=>{for(const e of value)if(e.name==='UpdateLayoutTree')styled+=e.args?.elementCount??0});
  if(mode==='stats')cdp.on('Tracing.dataCollected',({value})=>{
    for(const e of value)for(const x of e.args?.selector_stats?.selector_timings??[]){
      const key=x.selector??x.selector_text??JSON.stringify(x);
      selectors.set(key,(selectors.get(key)||0)+(x['elapsed (us)']??0));
    }
  });
  cdp.on('Tracing.dataCollected',({value})=>{for(const e of value)if(e.name==='Paint'&&e.ph==='X'&&e.dur){paints+=Math.max(0,e.ts+e.dur-Math.max(paintEnd,e.ts));paintEnd=Math.max(paintEnd,e.ts+e.dur)}});
  const before=await sample();
  await cdp.send('Tracing.start',{categories:mode==='stats'?'devtools.timeline,disabled-by-default-blink.debug':'devtools.timeline',transferMode:'ReportEvents'});
  const start=await metrics();
  const data=await page.evaluate(async ({text,chunk,prefix})=>{
    const frames=[],cost=[],long=[],writes={};
    const mo=new MutationObserver(rs=>{for(const r of rs){const k=r.target.tagName+'.'+r.attributeName;writes[k]=(writes[k]??0)+1;}});
    for(const el of [document.documentElement,document.body,document.querySelector('.chat-thread')])mo.observe(el,{attributes:true});
    const obs=new PerformanceObserver(l=>long.push(...l.getEntries().map(e=>e.duration)));
    obs.observe({type:'longtask'});
    const raf=()=>new Promise(r=>requestAnimationFrame(()=>r(performance.now())));
    let last=await raf(),prev=text.slice(0,prefix),first,kept=0;
    window.m={scroll:0,parse:0,chars:0,highlight:0,math:0,pane:0,thread:0,history:0};
    window.watches=window.cards=window.rig=window.amb=0;window.measuring=true;
    const begin=last;
    for(let i=prefix;i<text.length;i+=chunk){
      const full=text.slice(0,i+chunk);
      const a=performance.now();
      __fake.chatDelta('bench',full,prev);
      __fake.agentStream('bench','assistant',{text:full,delta:full.slice(i)});
      await Promise.resolve();await Promise.resolve();await Promise.resolve();
      const b=performance.now();
      const now=await raf();frames.push(now-last);last=now;
      const el=document.querySelector('.streaming .chat-text');
      if(first?.isConnected)kept++;
      first??=el?.firstElementChild;
      cost.push([full.length,b-a,now-a]);
      prev=full;
    }
    for(let i=0;i<3;i++){const now=await raf();frames.push(now-last);last=now}
    window.measuring=false;
    long.push(...obs.takeRecords().map(e=>e.duration));obs.disconnect();
    const bubble=document.querySelector('.streaming .chat-text');
    const thread=document.querySelector('.chat-thread');
    mo.disconnect();
    return {m:window.m,writes,visible:bubble?.checkVisibility({visibilityProperty:true,opacityProperty:true}),parked:thread.querySelectorAll('[data-pinkie-offscreen]').length,height:thread.clientHeight,frames,cost,long,elapsed:last-begin,watches,cards,rig,amb,kept,len:bubble?.textContent.length,groups:thread.querySelectorAll('.chat-group').length,canvas:[...document.querySelectorAll('canvas')].map(c=>[c.className,c.width,c.height]),math:bubble?.querySelectorAll('.katex').length,code:bubble?.querySelectorAll('pre').length,gap:thread.scrollHeight-thread.scrollTop-thread.clientHeight,probe:document.body.innerText.slice(-150)};
  },{text:stream,prefix,chunk:Number(step)||(n-prefix)/20});
  const end=await metrics();
  const done=new Promise(r=>cdp.once('Tracing.tracingComplete',r));
  await cdp.send('Tracing.end');await done;
  const after=await sample();
  const row={styled,selectors:[...selectors].sort((a,b)=>b[1]-a[1]).slice(0,20),info,mode,n,h,rep,before,after,...data,paint:paints/1000,errors};
  for(const k of ['ScriptDuration','LayoutDuration','RecalcStyleDuration','TaskDuration','LayoutCount','RecalcStyleCount'])row[k]=(end[k]-start[k])*(k.endsWith('Duration')?1000:1);
  const sorted=data.frames.toSorted((a,b)=>a-b);
  const q=p=>sorted[Math.ceil(sorted.length*p)-1];
  Object.assign(row,{p50:q(.5),p95:q(.95),p99:q(.99),slow:sorted.filter(v=>v>50).length,lt:data.long.reduce((a,b)=>a+b,0)});
  console.log(label,mode,n,h,rep, ...['p50','p95','p99','slow','lt','ScriptDuration','RecalcStyleDuration','LayoutDuration','paint','TaskDuration','len','rig','amb','groups','gap','before','after'].map(k=>Math.round(row[k])));
  if(label==='probe'||!data.len||!data.visible)console.log({...row,frames:undefined,cost:undefined,long:undefined});
  if(!data.len||!data.visible||!data.height)throw Error('无流式气泡');
  fs.appendFileSync(path.join(dir,label+'.jsonl'),JSON.stringify(row)+'\n');
  await page.close();
}
try{
  for(let rep=1;rep<=Number(repeats);rep++)for(const h of histories.split(','))for(const n of sizes.split(',')){
    const list=modes.split(',');
    for(const mode of rep%2?list:list.reverse())await trial(mode,+n,+h,rep);
  }
}finally{await browser.close()}
