// Private stdin/stdout transport. Only the native launcher may issue human input.
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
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
const handoff = '网页要求确认，请在「网页」接管并手动完成，交还后重新观察。';

async function context() {
  if (!launch) {
    mkdirSync(profile, {recursive:true,mode:0o700});
    // Launch only Playwright's dedicated headless shell. On macOS even a
    // headless channel:'chrome' launch can activate the user's browser.
    const promise = (async()=>{
      const ctx = await chromium.launchPersistentContext(profile,{
        ...(process.platform==='win32' && Number(process.argv[4]) ? {proxy:{server:'http://127.0.0.1:'+Number(process.argv[4]),bypass:'localhost,127.0.0.1'}} : {}),
        headless:true, chromiumSandbox:true, viewport, acceptDownloads:false,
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
  if(pages.get(id)!==slot) { await page.close(); throw Error('操作已停止'); }
  page.setDefaultTimeout(4000);
  page.on('close',()=>{if(pages.get(id)===slot) pages.delete(id);});
  page.on('dialog',d=>{slot.dialog=true; d.dismiss().catch(()=>{});});
  page.on('popup',async popup=>{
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
async function interact(slot,p) {
  const {page}=slot, op=p.action;
  if(op==='wait' && ![p.ref,p.name,p.role,p.selector,p.text].some(Boolean)){
    const waitedMs=Math.max(0,Math.min(15000,Number(p.ms)||0));
    const end=Date.now()+waitedMs;
    while(Date.now()<end){await delay(Math.min(75,end-Date.now())); live(slot);}
    return {waitedMs};
  }
  const until=Date.now()+(op==='wait' ? Math.min(15000,p.timeoutMs||15000) : Math.min(5000,p.targetTimeoutMs??1200));
  const pointer=['move','hover','drag','click','set_slider'].includes(op);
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
    await page.mouse.move(x,y);
    live(slot);
    if(op==='click') await page.mouse.click(x,y,{button:p.button||'left',clickCount:p.clickCount||1});
    if(to) {
      await page.mouse.down();
      try {await page.mouse.move(to.x,to.y,{steps:15});} finally {await page.mouse.up();}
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
    value=await interact(slot,p);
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
    process.stdout.write(JSON.stringify({id:p?.id,ok:false,reason,mayHaveExecuted:!reason.includes('接管')&&['type','select','press','click','drag','set_slider'].includes(p?.action)})+'\n');
  }
});
input.on('close',async()=>{try{await (await launch)?.close();}finally{process.exit(0);}});
