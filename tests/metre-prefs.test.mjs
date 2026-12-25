import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';import http from 'node:http';import path from 'node:path';
import {installRealControlUi,launchRealBrowser} from './visual/lib/real-harness.mjs';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');
// Use the actual locked Core package rather than reading a retired JS file.
const installed=installRealControlUi();
const index=fs.readFileSync(path.join(installed.controlUiDir,'index.html'),'utf8');
const match=index.match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/);
assert.ok(match);const entry='/'+match[1].replace(/^\.?\//,'');
assert.match(entry,/^\/assets\/index-[^/]+\.js$/);
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');
 if(url.pathname.startsWith('/assets/')){
  const file=path.join(installed.controlUiDir,'assets',path.basename(url.pathname));
  if(fs.existsSync(file)){res.writeHead(200,{'content-type':file.endsWith('.css')?'text/css':'text/javascript'});res.end(fs.readFileSync(file));return;}
 }
 if(url.pathname==='/fixture'){
   res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
   res.end(`<!doctype html><html data-laolao-mode="metre"><head><meta charset="utf-8"></head><body>
<div class="agent-chat__input"><div class="agent-chat__composer-combobox"><textarea id="prefs-input"></textarea></div></div>
<div id="laolao-user-settings"><div class="pinkie-user-settings__scroll"><section class="pinkie-user-settings__card"></section><footer class="pinkie-user-settings__footer"></footer></div></div>
<script type="module" src="${entry}"></script></body></html>`);return;
 }
 res.writeHead(404);res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
after(async()=>{try{await new Promise(r=>server.close(r));}finally{installed.cleanup();}});
const PENDING='pinkie.metre.prefs.pendingAutoScroll',TEXT_KEY='pinkie.metre.prefs.textSize',LEAD_KEY='pinkie.metre.prefs.leading',SEND_KEY='pinkie.metre.prefs.sendKey';
async function fixture(opts={},fn){
 const context=await browser.newContext({serviceWorkers:'block'});
 try{
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.routeWebSocket('**/*',socket=>socket.close());
  await context.addInitScript(({pane=true,config=false,settings={chatAutoScroll:'near-bottom',chatSendShortcut:'enter',splitRatio:0.6},stored={},mode='metre'})=>{
   for(const [k,v] of Object.entries(stored))localStorage.setItem(k,v);
   const data=window.seat2Fixture={pane,config,settings:{...settings},applied:[],configWrites:[],calls:[]};
   const paneElement=document.createElement('div');
   paneElement.state={settings:{...settings},applySettings(next){data.applied.push(structuredClone(next));this.settings={...next}}};
   const configElement=document.createElement('div');configElement.settings={...settings};configElement.applySettings=next=>data.configWrites.push(structuredClone(next));
   data.paneElement=paneElement;
   const original=document.querySelector.bind(document);
   document.querySelector=(sel)=>sel==='openclaw-chat-pane'?(data.pane?paneElement:null):
      sel==='openclaw-config-page'?(data.config?configElement:null):original(sel);
   const setMode=()=>{if(document.documentElement)document.documentElement.setAttribute('data-laolao-mode',mode)};
   if(document.documentElement)setMode();else document.addEventListener('readystatechange',setMode,{once:true});
   // Native prefs consumes the real document and actual storage, only the settings
   // owner is synthetic so no backend or production data can be accessed.
  },opts);
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(origin+'/fixture?session=agent:metre:fixture');
  await page.waitForFunction(()=>window.__pinkieMetrePrefsNative===true&&!!document.querySelector('.pk-metre-prefs'),undefined,{timeout:10000});
  const card=page.locator('.pk-metre-prefs');
  const selected=field=>page.evaluate(field=>[...document.querySelectorAll('.pk-metre-prefs button[data-'+field+'][aria-pressed="true"]')].map(b=>b.dataset[field]),field);
  const labels=field=>page.evaluate(field=>[...document.querySelectorAll('.pk-metre-prefs button[data-'+field+']')].map(b=>b.textContent),field);
  const value=k=>page.evaluate(k=>localStorage.getItem(k),k);
  const metrics=()=>page.evaluate(()=>({applied:window.seat2Fixture.applied,configWrites:window.seat2Fixture.configWrites,
    fs:document.documentElement.style.getPropertyValue('--metre-chat-fs'),lh:document.documentElement.style.getPropertyValue('--metre-chat-lh'),
    note:document.querySelector('.pk-metre-prefs__note').hidden,count:document.querySelectorAll('.pk-metre-prefs').length}));
  const click=(field,key)=>card.locator(`button[data-${field}="${key}"]`).click();
  await fn({page,selected,labels,value,metrics,click,card});
  assert.deepEqual(errors,[]);
 }finally{await context.close()}
}
test('native Metre preference contract: M8, G2, I7, L25 (locked real control-ui)',{timeout:180_000},async()=>{
try{
 browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');console.log(browser.version());
 await fixture({},async(h)=>{
   assert.deepEqual(await h.selected('scroll'),['near-bottom']);assert.deepEqual(await h.labels('scroll'),['始终','接近底部时','关闭']);
   assert.deepEqual(await h.labels('text'),['小','标准','大','特大']);assert.deepEqual(await h.labels('leading'),['紧凑','标准','宽松']);
   assert.deepEqual(await h.selected('text'),['m']);assert.deepEqual(await h.selected('leading'),['normal']);
   assert.deepEqual(await h.metrics(),{applied:[],configWrites:[],fs:'',lh:'',note:true,count:1});
   assert.equal(await h.page.locator('.pinkie-user-settings__scroll > :last-child').getAttribute('class'),'pinkie-user-settings__footer');
   await h.click('scroll','always');assert.deepEqual((await h.metrics()).applied,[{chatAutoScroll:'always',chatSendShortcut:'enter',splitRatio:0.6}]);
   assert.deepEqual(await h.selected('scroll'),['always']);
   await h.click('scroll','always');assert.equal((await h.metrics()).applied.length,1);assert.equal(await h.value(PENDING),null);
   await h.click('text','l');await h.click('leading','loose');assert.equal((await h.metrics()).fs,'17px');assert.equal((await h.metrics()).lh,'1.9');
   assert.equal(await h.value(TEXT_KEY),'l');assert.equal(await h.value(LEAD_KEY),'loose');
   assert.deepEqual(await h.selected('text'),['l']);assert.deepEqual(await h.selected('leading'),['loose']);
   await h.click('text','m');await h.click('leading','normal');assert.equal((await h.metrics()).fs,'');assert.equal((await h.metrics()).lh,'');assert.equal(await h.value(TEXT_KEY),null);assert.equal(await h.value(LEAD_KEY),null);
   assert.deepEqual(await h.labels('send'),['Enter',(await h.page.evaluate(()=>/Mac|iPhone|iPad/.test(navigator.platform))?'⌘':'Ctrl')+' + Enter']);assert.deepEqual(await h.selected('send'),['enter']);assert.equal(await h.card.locator('.pinkie-user-settings__hint').filter({hasText:/Enter/}).count(),0);await h.click('send','modifier-enter');assert.equal(await h.value(SEND_KEY),'modifier-enter');assert.deepEqual(await h.selected('send'),['modifier-enter']);
   await h.click('send','enter');assert.equal(await h.value(SEND_KEY),null);assert.deepEqual(await h.selected('send'),['enter']);
   assert.equal((await h.metrics()).applied.length,1,'appearance/send-key must not write global settings');
   await h.page.evaluate(()=>{const target=document.querySelector('.pinkie-user-settings__scroll');for(let i=0;i<3;i++)window.dispatchEvent(new CustomEvent('pinkie:settings-ready',{detail:target}));});
   assert.equal((await h.metrics()).count,1);
 });
 console.log('defaults, exact applySettings, CSS vars, send-key, duplicate mount PASS');
 await fixture({pane:false,config:true},async h=>{
  assert.deepEqual(await h.selected('scroll'),['near-bottom']);
  await h.click('scroll','off');assert.equal(await h.value(PENDING),'off');assert.deepEqual(await h.selected('scroll'),['off']);assert.equal((await h.metrics()).note,false);assert.deepEqual((await h.metrics()).configWrites,[]);
  await h.click('scroll','near-bottom');assert.equal(await h.value(PENDING),null);assert.equal((await h.metrics()).note,true);
  await h.click('scroll','always');await h.page.evaluate(()=>{window.seat2Fixture.pane=true;window.seat2Fixture.config=false;});
  await h.page.waitForFunction(()=>localStorage.getItem('pinkie.metre.prefs.pendingAutoScroll')===null,undefined,{timeout:5000});
  assert.equal((await h.metrics()).applied.length,1);assert.equal((await h.metrics()).applied[0].chatAutoScroll,'always');
 });
 console.log('pending scroll no write to config, native pane hand-off once PASS');
 await fixture({stored:{[PENDING]:'off',[TEXT_KEY]:'xl',[LEAD_KEY]:'tight'}},async h=>{
  const m=await h.metrics();assert.equal(m.applied.length,1);assert.equal(m.applied[0].chatAutoScroll,'off');assert.equal(await h.value(PENDING),null);
  assert.equal(m.fs,'19px');assert.equal(m.lh,'1.5');assert.deepEqual(await h.selected('text'),['xl']);assert.deepEqual(await h.selected('leading'),['tight']);
 });
 await fixture({stored:{[PENDING]:'weird',[TEXT_KEY]:'huge',[LEAD_KEY]:'3',[SEND_KEY]:'space'},settings:{chatAutoScroll:'weird'}},async h=>{
  const m=await h.metrics();assert.deepEqual(m.applied,[]);assert.equal(m.fs,'');assert.equal(m.lh,'');
  assert.deepEqual(await h.selected('scroll'),['near-bottom']);assert.deepEqual(await h.selected('text'),['m']);assert.deepEqual(await h.selected('leading'),['normal']);assert.deepEqual(await h.selected('send'),['enter']);
  await h.page.evaluate(()=>{window.seat2Fixture.paneElement.state.settings.chatAutoScroll='off'});
  await h.page.waitForFunction(()=>document.querySelector('button[data-scroll="off"]').getAttribute('aria-pressed')==='true');
 });
 console.log('startup pending + stored CSS; invalid values and polling PASS');
 await fixture({stored:{[SEND_KEY]:'modifier-enter'}},async h=>{
  const p=h.page;
  const keyResults=await p.evaluate(()=>{
   const ta=document.querySelector('#prefs-input'),doc=document;
   const capture=[];
   doc.addEventListener('keydown',e=>{capture.push(e.key)},true);
   const fire=(extra={},target=ta)=>{const before=capture.length;const e=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...extra});if(extra.keyCode)Object.defineProperty(e,'keyCode',{get:()=>extra.keyCode});target.dispatchEvent(e);return {stopped:capture.length===before,prevented:e.defaultPrevented};};
   const results={plain:fire(),modifiers:[{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},{isComposing:true},{keyCode:229}].map(e=>fire(e)),otherKey:fire({key:'a'}),outside:fire({},doc.body)};
   const slash=doc.createElement('div');slash.className='slash-menu';ta.closest('.agent-chat__input').append(slash);
   results.slash=fire();slash.remove();
   const mention=doc.createElement('div');mention.className='pinkie-mention';mention.innerHTML='<div class="pinkie-mention__item">合成</div>';doc.body.append(mention);
   results.mention=fire();mention.firstElementChild.className='pinkie-mention__empty';results.empty=fire();mention.remove();results.after=fire();
   return results;
  });
  const stopped={stopped:true,prevented:false},pass={stopped:false,prevented:false};
  assert.deepEqual(keyResults,{plain:stopped,modifiers:Array(6).fill(pass),otherKey:pass,outside:pass,slash:pass,mention:pass,empty:stopped,after:stopped});
  for(const mode of ['main','chat','classic','project','thinking','learning','unrestricted']){
   await p.evaluate(mode=>{document.documentElement.setAttribute('data-laolao-mode',mode);window.dispatchEvent(new Event('laolao:modechange'));},mode);
   assert.equal(await h.card.evaluate(el=>el.hidden),true);
   assert.equal(await p.evaluate(()=>{const input=document.querySelector('#prefs-input');let received=false;const listen=()=>{received=true;};document.addEventListener('keydown',listen,{capture:true,once:true});input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));document.removeEventListener('keydown',listen,true);return received;}),true,mode+' Enter must not be intercepted');
  }
  await p.evaluate(()=>{document.documentElement.setAttribute('data-laolao-mode','metre');window.dispatchEvent(new Event('laolao:modechange'));});
  assert.equal(await h.card.evaluate(el=>el.hidden),false);
 });
 console.log('native capture modifier/IME229/mention/slash/non-Metre controls PASS');
 for(const stored of ['modifier-enter','']){
 await fixture({stored:stored?{[SEND_KEY]:stored}:{}},async h=>{
  const p=h.page;await p.evaluate(()=>{
    window.sent=0;window.hooks=0;
    document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey)window.hooks++},true);
    document.querySelector('#prefs-input').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();window.sent++}});
  });
  const input=p.locator('#prefs-input');await input.fill('第一行');await input.press('Enter');
  const actual=await p.evaluate(()=>({value:document.querySelector('#prefs-input').value,sent:window.sent,hooks:window.hooks}));
  const want=stored?{value:'第一行\n',sent:0,hooks:0}:{value:'第一行',sent:1,hooks:1};
  assert.deepEqual(actual,want);
  if(stored){await input.press('Control+Enter'); assert.deepEqual(await p.evaluate(()=>({sent:window.sent,hooks:window.hooks})),{sent:1,hooks:1});}
 });
 }
 console.log('real Enter newline, Control+Enter, default send and capture count PASS');
}finally{await browser?.close();}
});
test('retired prefs file is absent, native gear suppression, legacy CSS scope and peer Enter contracts remain unchanged',async()=>{
 assert.equal(fs.existsSync(path.join(root,'ui/injections/laolao-metre-prefs.js')),false);
 for(const file of ['laolao-head.fragment.html','regions.json'])assert.doesNotMatch(read('ui/injections/'+file),/laolao-metre-prefs\.js/);
 const {exactRules, withSubtractionPage} = await import('./helpers/native-subtraction-css.mjs');
 await exactRules('.agent-chat__input .chat-settings-popover-wrapper','display','none');
 await withSubtractionPage(async(page,css)=>{
   await page.setContent('<html data-laolao-mode="metre"><head><style>'+css+'</style></head><body><div class="agent-chat__input"><div class="chat-settings-popover-wrapper"><button>settings</button></div></div></body></html>');
   // Native ownership deliberately removes the obsolete !important. Check
   // its actual cascade in every mode, then remove the exact declaration as
   // a negative control, rather than requiring the obsolete CSS priority.
   for(const mode of ['main','chat','project','thinking','learning','unrestricted','metre']){
     await page.evaluate(mode=>document.documentElement.setAttribute('data-laolao-mode',mode),mode);
     assert.equal(await page.locator('.chat-settings-popover-wrapper').evaluate(node=>getComputedStyle(node).display),'none','#31 actual gear stays hidden: '+mode);
   }
   const removed=await page.evaluate(()=>{
     const rules=[...document.styleSheets].flatMap(sheet=>[...sheet.cssRules]).filter(rule=>rule.selectorText?.split(',').some(part=>part.trim()==='.agent-chat__input .chat-settings-popover-wrapper')&&rule.style.getPropertyValue('display')==='none');
     for(const rule of rules)rule.style.removeProperty('display');
     document.documentElement.setAttribute('data-laolao-mode','chat');
     return rules.length;
   });
   assert.equal(removed,1,'#31 exactly one native gear suppression declaration');
   assert.notEqual(await page.locator('.chat-settings-popover-wrapper').evaluate(node=>getComputedStyle(node).display),'none','#31 removing the exact native declaration exposes gear (negative control)');
 });
 assert.match(read('ui/injections/laolao-metre-skin.css'),/\.chat-group \.chat-text :is\(p, li\) \{ font-size: var\(--metre-chat-fs, 15\.5px\) !important; line-height: var\(--metre-chat-lh, 1\.7\) !important; \}/);
 const dir=path.join(root,'ui/injections');
 for(const f of fs.readdirSync(dir).filter(n=>/\.(css|js)$/.test(n))){
   const source=read('ui/injections/'+f);
   if(!/--metre-chat-(fs|lh)/.test(source))continue;
   assert.equal(f,'laolao-metre-skin.css',f);
   for(const line of source.split('\n').filter(l=>/--metre-chat-(fs|lh)/.test(l)))assert.match(line,/^html\[data-laolao-mode="metre"\]/);
 }
 const {nativeSessionToolsCode}=await import('./helpers/native-session-tools-fixture.mjs');
 const tools=await nativeSessionToolsCode();
 assert.match(tools,/let ([\w$]+)=[\w$]+\.el\(`div`,`pinkie-mention`\);[^;]+?\1\.hidden=!0,[\w$]+\.body\.append\(\1\)/);
 assert.match(tools,/\.el\(`div`,`pinkie-mention__item`\)/);
 assert.match(tools,/\.el\(`div`,`pinkie-mention__empty`/);
 assert.match(tools,/\(([\w$]+)\.key===`Enter`\|\|\1\.key===`Tab`\)\&\&!\1\.isComposing\&\&\1\.keyCode!==229[^}]+?\.stopImmediatePropagation\(\),[\w$]+\.panel\.hidden\|\|[\w$]+\([\w$]+\.active\)/);
 assert.match(tools,/([\w$]+)=([\w$]+)=>\{let [\w$]+=[\w$]+\(\2\);if\(![\w$]+\)return;[^}]+?\2\.key===`ArrowDown`[\s\S]+?\2\.key===`Enter`\|\|\2\.key===`Tab`[\s\S]+?\.addEventListener\(`keydown`,\1,!0\)/);
 const {nativeImmersionCode,nativeImmersionGuard}=await import('./helpers/native-immersion-fixture.mjs');
 assert.ok(nativeImmersionGuard(await nativeImmersionCode()));
 for(const f of ['laolao-resume.js','laolao-companion.js']){
   assert.match(read('ui/injections/'+f),/document\.addEventListener\("keydown", \((?:e|event)\) => \{\n\s+if \((?:e|event)\.key !== "Enter"/,f);
 }
});

test('I7 原生 queue-steer：实际 composer 将 Enter 守卫放在发送包装之前', {timeout: 90_000}, async () => {
  const {withNativeQueuePage} = await import('./helpers/native-queue-followup.mjs');
  await withNativeQueuePage(async page => {
    // Actual Metre page, including the unchanged preference and capture hook.
    // Close the board to exercise the native composer.
    await page.evaluate(() => window.__pinkieMetreBoard.close());
    const pane = page.locator('openclaw-chat-pane').first();
    await pane.evaluate(node => {
      window.queueKeyProbe = {calls: 0, sends: 0, hooks: 0};
      const wrapper = node.queueSteer.interceptSend;
      node.queueSteer.interceptSend = function (send) {
        window.queueKeyProbe.calls++;
        return wrapper.call(this, send);
      };
      node.state.handleSendChat = async () => { window.queueKeyProbe.sends++; };
      document.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey) window.queueKeyProbe.hooks++;
      }, true);
    });
    const setShortcut = async stored => {
      await pane.evaluate((node, value) => {
        if (value === 'modifier-enter') localStorage.setItem('pinkie.metre.prefs.sendKey', value);
        else localStorage.removeItem('pinkie.metre.prefs.sendKey');
        node.state.settings = {...node.state.settings, chatSendShortcut: value};
        node.requestUpdate();
      }, stored);
      const ta = pane.locator('.agent-chat__composer-combobox textarea');
      await ta.fill('第一行');
      return ta;
    };
    const read = () => page.evaluate(() => ({...window.queueKeyProbe, value: document.querySelector('openclaw-chat-pane .agent-chat__composer-combobox textarea').value}));
    const ta = await setShortcut('modifier-enter');
    await ta.press('Enter');
    assert.deepEqual(await read(), {value: '第一行\n', sends: 0, calls: 0, hooks: 0}, 'single Enter never reaches native queue send or document capture');
    await ta.press('Control+Enter');
    assert.deepEqual(await page.evaluate(() => window.queueKeyProbe), {sends: 1, calls: 1, hooks: 1});
    const dflt = await setShortcut('enter');
    await dflt.press('Enter');
    assert.deepEqual(await read(), {value: '第一行', sends: 2, calls: 2, hooks: 2}, 'default Enter reaches native queue send once');
  }, {scene: 'metre-board'});
});
