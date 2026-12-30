// Private stdin/stdout transport. Only the native launcher may issue human input.
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {join,parse,basename} from 'node:path';
import {copyFile,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {mkdirSync, readFileSync, mkdtempSync, writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';

const {chromium} = createRequire(join(process.argv[2], 'openclaw/package.json'))('playwright-core');
const script = readFileSync(new URL('BrowserControl.js', import.meta.url), 'utf8');
const profile = process.argv[3] || join(homedir(), 'Library/Application Support/SuperPinkie/browser/chromium');
const viewport = {width:1100,height:740};
const pages = new Map();
let launch, snapshots;
let idleTimer, closing, requests = 0, downloads = 0;

// Both desktop launchers keep the pipe open for the next task. Release the
// heavyweight persistent context only after the last tab and command are gone.
function scheduleIdleClose() {
  if (!launch || requests || downloads || pages.size || idleTimer || closing) return;
  idleTimer = setTimeout(() => {
    idleTimer = undefined;
    if (!launch || requests || downloads || pages.size) return;
    const previous = launch;
    closing = previous.then(async ctx => {
      await ctx.close();
      if (launch === previous) launch = undefined;
    }).catch(() => {
      // Keep the original handle if the profile could not be released.
    }).finally(() => {
      closing = undefined;
      scheduleIdleClose();
    });
  }, 30_000);
  idleTimer.unref();
}
const handoff = '网页要求确认，请在「网页」接管并手动完成，交还后重新观察。';

async function context() {
  // A command may arrive while Chromium is flushing its profile.
  if (closing) await closing;
  if (!launch) {
    mkdirSync(profile, {recursive:true,mode:0o700});
    // Launch only Playwright's dedicated headless shell. On macOS even a
    // headless channel:'chrome' launch can activate the user's browser.
    const promise = (async()=>{
      const ctx = await chromium.launchPersistentContext(profile,{
        ...(process.platform==='win32' && Number(process.argv[4]) ? {proxy:{server:'http://127.0.0.1:'+Number(process.argv[4]),bypass:'localhost,127.0.0.1'}} : {}),
        headless:true, chromiumSandbox:true, viewport, acceptDownloads:true,
        args:['--disable-background-networking','--no-first-run','--disable-sync']
      });
      ctx.on('close',()=>{if(launch===promise) launch=undefined;});
      for(const page of ctx.pages()) await page.close();
      return ctx;
    })();
    launch = promise;
    try { return await promise; }
    catch(e) {
      if (launch===promise) launch=undefined;
      if (/Executable doesn't exist/.test(e.message)) throw Error('尚未安装匹配的 Chromium 无头内核，请指定默认内核打开。');
      throw Error('Chromium 启动失败，请检查内核安装和独立资料目录，或指定默认内核打开。');
    }
  }
  return launch;
}
async function makePage(id, slot) {
  const ctx = await context();
  const page = await ctx.newPage();
  slot.page = page;
  slot.navigation = 0;
  page.on('framenavigated',frame=>{ if(frame===page.mainFrame())slot.navigation++; });
  if(pages.get(id)!==slot) { await page.close(); throw Error('操作已停止'); }
  page.setDefaultTimeout(4000);
  page.on('close',()=>{
    if (pages.get(id) === slot) pages.delete(id);
    scheduleIdleClose();
  });
  page.on('dialog',d=>{slot.dialog=true; d.dismiss().catch(()=>{});});
  page.on('download',file=>saveDownload(slot,file));
  page.on('popup',async popup=>{
    popup.on('download',file=>saveDownload(slot,file));
    try {
      const url = popup.url();
      await popup.close();
      if (/^https?:\/\//.test(url) && pages.get(id)===slot) await page.goto(url,{waitUntil:'domcontentloaded'});
    } catch {}
  });
  slot.cdp = await ctx.newCDPSession(page);
  return page;
}
function live(slot) {
  if(slot.aborted || slot.page.isClosed()) throw Error('网页操作已取消，请重新观察。');
}
// Keep refs and the guard in a world the site cannot replace.
async function dom(slot, p) {
  live(slot);
  const cdp = slot.cdp;
  const {frameTree} = await cdp.send('Page.getFrameTree');
  const {executionContextId} = await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'pinkie-desk'});
  live(slot);
  const {result,exceptionDetails} = await cdp.send('Runtime.evaluate',{
    expression:script+'\n;globalThis.__pinkieBrowserControl.run('+JSON.stringify({...p,deskGuard:true})+')',
    contextId:executionContextId,returnByValue:true
  });
  if(exceptionDetails || !result.value) throw Error('网页已变化，请重新观察。');
  return result.value;
}
async function human(page,p) {
  if(p.event==='click') await page.mouse.click(p.x,p.y);
  else if(p.event==='wheel') {await page.mouse.move(p.x,p.y); await page.mouse.wheel(p.dx,p.dy);}
  else if(p.event==='key') await page.keyboard.press(p.key);
  else if(p.event==='text') await page.keyboard.insertText(p.text);
  return {};
}
async function drag(slot,p,plan,deadline) {
  const {page,navigation}=slot, {x,y,to}=plan;
  const hold=p.holdMs===undefined ? 0 : p.holdMs;
  const duration=p.durationMs===undefined ? 320 : p.durationMs;
  if(!Number.isInteger(hold)||hold<0||hold>5000||!Number.isInteger(duration)||duration<100||duration>1500||
      p.hold_ms!==undefined||(hold&&p.action!=='drag')||(p.button!==undefined&&p.button!=='left'))
    throw Error('拖动只支持左键，holdMs 为 0–5000，durationMs 为 100–1500 毫秒。');
  const check=()=>{
    live(slot);
    if(slot.dialog || slot.navigation!==navigation || performance.now()>=deadline)
      throw Error('网页变化或拖动超时，请先观察页面。');
  };
  async function waitUntil(end){
    for(;;){
      check();
      const remaining=end-performance.now();
      if(remaining<=0)return;
      await delay(Math.min(25,Math.ceil(remaining)));
    }
  }
  const stable=async()=>{
    check();
    if(!(await dom(slot,{...p,action:'drag-check',plan})).stable)throw Error('拖动目标已变化，请重新观察。');
  };
  if(hold)await stable();
  check();
  if(performance.now()+hold+duration>=deadline)throw Error('剩余时间不足，尚未按下。');
  slot.dragging=true;
  try {
    await page.mouse.down();
    if(hold){
      await waitUntil(performance.now()+hold);
      await stable();
    }
    const start=performance.now(),steps=Math.min(60,Math.max(6,Math.round(duration/20)));
    for(let i=1;i<=steps;i++){
      const t=i/steps;
      await waitUntil(start+duration*t);
      await page.mouse.move(x+(to.x-x)*t,y+(to.y-y)*t);
    }
    check();
  } finally {
    try { if(!page.isClosed())await page.mouse.up(); }
    finally { slot.dragging=false; }
  }
}
async function saveDownload(slot,file){
  const job=slot.download;
  if(!job||job.state!=='waiting'||Date.now()>job.until){await file.cancel().catch(()=>{});return;}
  job.file=file;
  job.state='downloading';
  downloads++;
  try{
    const name=basename(file.suggestedFilename()).replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'_').replace(/[ .]+$/,'');
    if(!name||name.length>200||/^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(name))throw Error();
    job.name=name;
    const folder=join(homedir(),'Downloads');
    mkdirSync(folder,{recursive:true,mode:0o700});
    const source=await file.path(), parts=parse(name);
    if(!source||job.cancel)throw Error();
    for(let i=0;i<1000;i++){
      const target=join(folder,i?parts.name+' ('+i+')'+parts.ext:name);
      try{
        await copyFile(source,target,constants.COPYFILE_EXCL);
        job.name=basename(target);
        job.size=(await stat(target)).size;
        job.executable=/^\.(exe|cmd|com|bat|scr|msi|js|vbs|ps1|lnk|url|dmg|pkg|sh|hta)$/i.test(parts.ext);
        job.state='complete';
        return;
      }catch(e){if(e.code!=='EEXIST')throw e;}
    }
    throw Error();
  }catch{job.state=job.cancel?'cancelled':'failed';}
  finally {
    delete job.file;
    await file.delete().catch(()=>{});
    downloads--;
    scheduleIdleClose();
  }
}
async function download(slot,p){
  const start=p.ref||p.name||p.selector;
  let job=slot.download;
  if(job?.state==='waiting'&&Date.now()>job.until)job.state='failed';
  if(p.cancelDownload&&job){
    job.cancel=true;
    if(job.file)await job.file.cancel().catch(()=>{});
    if(job.state==='waiting')job.state='cancelled';
  }else if(start){
    if(['waiting','downloading'].includes(job?.state))throw Error('上次下载尚未结束，请先查询状态。');
    job=slot.download={state:'waiting',until:Date.now()+8000};
    try{await interact(slot,{action:'click',ref:p.ref,selector:p.selector,name:p.name,observe:false});}
    catch(e){if(job.state==='waiting'){job.state='failed';throw e;}}
  }
  if(!job)return {state:'none'};
  const until=Date.now()+(start?3000:250);
  while(['waiting','downloading'].includes(job.state)&&Date.now()<until)await delay(75);
  if(job.state==='waiting'&&Date.now()>job.until)job.state='failed';
  const {name,state,size,executable}=job;
  return {name,state,size,executable,...(executable?{notice:'可执行文件仅保存到下载目录，未运行。'}:{})};
}

async function upload(slot,p) {
  const {cdp}=slot;
  const send=(method,data={})=>{live(slot);return cdp.send(method,data);};
  const {frameTree}=await send('Page.getFrameTree');
  const {executionContextId:contextId}=await send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'pinkie-desk'});
  const {ref,selector,name,items,origin,drop,directory}=p;
  const args=JSON.stringify({ref,selector,name,items,origin,drop,directory});
  const objectGroup=randomUUID(), choices=[];
  const listen=event=>choices.push(event);
  let intercept=false;
  try {
    const {result,exceptionDetails}=await send('Runtime.evaluate',{contextId,objectGroup,
      expression:script+'\n;globalThis.__pinkieBrowserControl.fileTarget('+args+')'});
    let objectId=result.objectId;
    if(!objectId||exceptionDetails)throw Error('未找到唯一的上传控件。');
    async function call(expr) {
      const reply=await send('Runtime.callFunctionOn',{objectId,returnByValue:true,userGesture:true,
        functionDeclaration:'function(){return '+expr+'}'});
      if(reply.exceptionDetails)throw Error('页面已变化，请先核对上传结果。');
      return reply.result.value;
    }
    const plan=()=>call('globalThis.__pinkieBrowserControl.filePlan(this,'+args+')');
    let info=await plan();
    if(info.reason)throw Error(info.reason);
    if(info.mode==='chooser'){
      await send('Page.enable');
      cdp.on('Page.fileChooserOpened',listen);
      intercept=true;
      await send('Page.setInterceptFileChooserDialog',{enabled:true});
      await call('this.click()');
      for(let i=0;!choices.length&&i<40;i++)await delay(50);
      if(choices.length!==1||!choices[0].backendNodeId)throw Error('没有唯一的文件选择请求。');
      objectId=(await send('DOM.resolveNode',{backendNodeId:choices[0].backendNodeId,executionContextId:contextId,objectGroup})).object.objectId;
      info=await plan();
      if(info.mode!=='input')throw Error(info.reason||'选择请求不匹配。');
    }
    if(info.mode==='drop'){
      for(const type of ['dragEnter','dragOver','drop'])await send('Input.dispatchDragEvent',{
        type,x:info.x,y:info.y,data:{items:[],files:p.files,dragOperationsMask:1}});
    } else await send('DOM.setFileInputFiles',{objectId,files:p.files});
    await delay(250);
    return await call('globalThis.__pinkieBrowserControl.fileReceipt(this)');
  } finally {
    cdp.off('Page.fileChooserOpened',listen);
    if(intercept)await cdp.send('Page.setInterceptFileChooserDialog',{enabled:false});
    await cdp.send('Runtime.releaseObjectGroup',{objectGroup}).catch(()=>{});
  }
}

async function independent(slot,p,deadline) {
  const {navigation,cdp}=slot;
  const check=()=>{
    live(slot);
    if(slot.dialog||slot.navigation!==navigation||performance.now()>=deadline)
      throw Error('网页已变化或操作已取消，请核实后再继续。');
  };
  const args={...p,action:'independent-input',operation:p.action};
  let result=await dom(slot,args);
  while(result.retryable){check();await delay(60);result=await dom(slot,args);}
  if(!result.events?.length)throw Error(result.reason||'网页输入目标无效。');
  check();
  if(performance.now()+result.events.reduce((total,e)=>total+(e.wait||0),0)>=deadline)
    throw Error('剩余时间不足，未发送网页输入。');
  let release;
  const send=event=>{
    if(!['dispatchMouseEvent','dispatchDragEvent','dispatchKeyEvent','insertText'].includes(event.method))
      throw Error('不支持此网页输入。');
    return cdp.send('Input.'+event.method,event.params);
  };
  slot.dragging=true;
  try {
    for(const event of result.events){
      check();
      if(event.wait){
        const end=performance.now()+event.wait;
        while(performance.now()<end){check();await delay(Math.min(25,Math.ceil(end-performance.now())));}
        if(event.stable&&!(await dom(slot,{...p,action:'drag-check',plan:result.plan})).stable)
          throw Error('拖动目标已变化，请重新观察。');
        continue;
      }
      if(event.params.type!=='dragOver')release=event.release;
      await send(event);
    }
  } finally {
    try {if(release&&!slot.page.isClosed())await send(release);}
    finally {slot.dragging=false;}
  }
  check();
  if(p.action==='type'&&!(await dom(slot,{action:'input-check',ref:result.ref,text:p.text})).verified)
    throw Error('未核对到预期文本，请先观察网页，不重发。');
  const receipt={input:'cdp',dispatched:p.action,verified:p.action==='type'};
  if(p.observe!==false){
    await delay(60);
    receipt.observation=await dom(slot,{action:'snapshot',maxChars:2000,limit:30});
  }
  return receipt;
}
async function interact(slot,p) {
  const deadline=performance.now()+Math.min(30000,p.timeoutMs||15000);
  if(p.independentInput)return independent(slot,p,deadline);
  const navigation=slot.navigation;
  const {page}=slot, op=p.action;
  if(op==='wait' && ![p.ref,p.name,p.role,p.selector,p.text].some(Boolean)){
    const waitedMs=Math.max(0,Math.min(15000,Number(p.ms)||0));
    const end=Date.now()+waitedMs;
    while(Date.now()<end){await delay(Math.min(75,end-Date.now())); live(slot);}
    return {waitedMs};
  }
  const until=Date.now()+(op==='wait' ? Math.min(15000,p.timeoutMs||15000) : Math.min(5000,p.targetTimeoutMs??1200));
  const pointer=!p.fileSubmit&&['move','hover','drag','click','set_slider'].includes(op);
  let result;
  do {
    result=await dom(slot,pointer ? {...p,action:'pointer-plan',operation:op} : p);
    if(!result.retryable && (op!=='wait'||result.matched||result.reason)) break;
    await delay(55);
  } while(Date.now()<until);
  if(result.reason) throw Error(result.reason);
  if(op==='wait' && !result.matched) throw Error('等待目标超时。');
  if(pointer) {
    live(slot);
    const {x,y,to}=result;
    if(to && navigation!==slot.navigation)throw Error('网页已切换，请先观察页面。');
    await page.mouse.move(x,y);
    live(slot);
    if(to && navigation!==slot.navigation)throw Error('网页已切换，请先观察页面。');
    if(op==='click') await page.mouse.click(x,y,{button:p.button||'left',clickCount:p.clickCount||1});
    if(to) {
      await drag(slot,p,result,deadline);
      if(op==='drag')result.dragged=true;
    }
    if(op==='set_slider'){
      const {slider}=await dom(slot,{action:'slider-value',ref:result.ref});
      if(!slider || Math.abs(slider.value-result.slider.target)>result.slider.tolerance) throw Error('滑杆未到达目标位置，请重新观察。');
    }
    result[op==='click'?'clicked':'moved']=true;
  }
  if(['click','type','select','press','hover','drag','set_slider','scroll'].includes(op)&&p.observe!==false){
    await delay(60);
    try {result.observation=await dom(slot,{action:'snapshot',maxChars:2000,limit:30});} catch {}
  }
  return result;
}
async function handle(p) {
  const {tabId:id,action:op}=p;
  let slot=pages.get(id);
  if(op==='cancel') {
    if(slot) {
      slot.aborted=true;
      if(slot.page && !slot.page.isClosed()) await slot.cdp?.send('Page.stopLoading').catch(()=>{});
    }
    return {cancelled:true};
  }
  if(op==='close'||op==='abort') {
    pages.delete(id);
    if(slot){slot.aborted=true; await slot.page?.close().catch(()=>{});}
    return {open:false};
  }
  // goto() can reject before Chromium commits chrome-error://chromewebdata.
  // A second goto on that page races the pending error navigation. Swap only
  // this page, preserving tab identity and the persistent context's cookies.
  if(slot?.failed && (op==='open'||(op==='reload'&&slot.target))){
    const stale=slot;
    slot={failed:true,target:stale.target};
    pages.set(id,slot);
    await stale.page?.close().catch(()=>{});
    try {await makePage(id,slot);} catch(e){if(pages.get(id)===slot) pages.delete(id);throw e;}
  }
  if(!slot) {
    if(!['open','blank'].includes(op)) throw Error('Chromium 标签已断开，请重新 open。');
    slot={}; pages.set(id,slot);
    try {await makePage(id,slot);} catch(e){if(pages.get(id)===slot) pages.delete(id);throw e;}
  }
  const {page}=slot;
  if(!page||!slot.cdp) throw Error('内核正在启动。');
  if(op==='preview') return {url:page.url(),title:await page.title(),image:(await page.screenshot({type:'jpeg',quality:65})).toString('base64')};
  if(slot.dragging)throw Error('正在结束拖动，请稍后重新观察。');
  if(op==='human') return human(page,p);
  slot.aborted=false;
  slot.dialog=false;
  const nav={waitUntil:p.waitUntil==='load'?'load':'domcontentloaded',timeout:Math.min(29000,p.timeoutMs||29000)};
  let value={};
  if(op==='blank') return {open:true,url:'about:blank'};
  if(op==='open' || (op==='reload' && slot.failed && slot.target)){
    const url=new URL(op==='open'?p.url:slot.target);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password) throw Error('仅支持 HTTP 和 HTTPS 页面。');
    slot.target=url.href;
    slot.failed=true;
    await page.goto(url.href,nav);
    slot.failed=false;
  } else if(['back','forward','reload'].includes(op)){
    const response=await page[({back:'goBack',forward:'goForward',reload:'reload'})[op]](nav);
    if(!response && op!=='reload') throw Error('没有可以前进或后退的页面。');
    slot.failed=false;
  } else if(op==='screenshot'){
    snapshots ||= process.platform==='win32' ? process.env.PINKIE_BROWSER_SNAPSHOTS : mkdtempSync('/tmp/pinkie-snapshot-');
    const path=join(snapshots,randomUUID()+'.png');
    const buf=await page.screenshot({fullPage:p.fullPage===true});
    writeFileSync(path,buf,{mode:0o600});
    value={path,width:buf.readUInt32BE(16),height:buf.readUInt32BE(20),viewport,coordinateSpace:p.fullPage?'document-image':'viewport-css'};
  } else if(op!=='status') {
    if(slot.failed)throw Error('页面尚未加载成功，请重新打开。');
    value=op==='download'?await download(slot,p):op==='upload'?await upload(slot,p):await interact(slot,p);
  }
  if (page.url().startsWith('chrome-error:')) {
    slot.failed=true;
    if (op!=='status') throw Error('网页加载失败，请检查网站或本地服务，再用 reload 重试。');
  }
  if(['open','reload','back','forward'].includes(op) && p.observe!==false){
    try {value.observation=await dom(slot,{action:'snapshot',compact:true});} catch {}
  }
  live(slot);
  if(slot.dialog)throw Error(handoff);
  return {...value,open:true,loadFailed:!!slot.failed,url:slot.failed?(slot.target||''):page.url(),title:slot.failed?'页面没有加载成功':await page.title().catch(()=>''),loading:false};
}
const input=createInterface({input:process.stdin});
input.on('line',async line=>{
  clearTimeout(idleTimer);
  idleTimer = undefined;
  requests++;
  let p;
  try {
    p=JSON.parse(line);
    const result=await handle(p);
    process.stdout.write(JSON.stringify({id:p.id,ok:true,result})+'\n');
  } catch(e) {
    // Playwright errors can contain the URL, the call log or text being typed.
    const reason=/ERR_CONNECTION_REFUSED/.test(e.message) ? '目标拒绝连接。若是本地网页，请确认服务在运行，再用 reload 重试。'
      : /ERR_NAME_NOT_RESOLVED/.test(e.message) ? '无法解析网站域名，请检查地址或网络。'
      : /Timeout .* exceeded/.test(e.message) ? '网页操作超时，请确认页面状态。'
      : /^[\u4e00-\u9fff]/.test(e.message)? e.message.split('\n')[0] : 'Chromium 操作未完成，请检查页面后重试。';
    process.stdout.write(JSON.stringify({id:p?.id,ok:false,reason,mayHaveExecuted:!reason.includes('接管')&&['upload','type','select','press','click','drag','set_slider'].includes(p?.action)})+'\n');
  } finally {
    requests--;
    scheduleIdleClose();
  }
});
input.on('close',async()=>{try{await closing;await (await launch)?.close();}finally{process.exit(0);}});
