// Run the actual installed Core terminal owner in a browser. Only test
// callbacks run in the page; their assertion arguments are returned to the
// original Node assert implementation so failure semantics remain strict.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

let browserPromise;
after(async () => { await (await browserPromise)?.close(); });
export function terminalBrowser() {
  return browserPromise ??= launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
}

let termPage;
async function nativeTermPage() {
  if (!termPage) {
    termPage = await (await terminalBrowser()).newPage();
    await termPage.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    await bootControlUi(termPage, () => Boolean(window.Pinkie?.workbench?.term?.createSession));
    assert.equal(await termPage.evaluate(() => Object.isFrozen(window.Pinkie.workbench.term)), true,
      'actual compiled native terminal owner is immutable');
  }
  return termPage;
}

export async function nativeTermCall(method, args) {
  return (await nativeTermPage()).evaluate(({method,args}) => window.Pinkie.workbench.term[method](...args), {method,args});
}

// Register an existing pure logic test against the native API. Browser
// argument recording is deliberately not an assertion implementation: every
// call goes through Node assert after evaluation, with the original message.
export function nativeTermTest(name, run) {
  return test(name, {timeout: 90_000}, async () => {
    const page = await nativeTermPage();
    const checks = await page.evaluate(async source => {
      const term = window.Pinkie.workbench.term;
      const checks = [];
      const assert = Object.fromEntries(['equal','deepEqual','notEqual','ok','match','doesNotMatch'].map(method =>
        [method, (...args) => checks.push([method, structuredClone(args)])]));
      const plain = value => JSON.parse(JSON.stringify(value));
      const cd = (shell, root) => ({...term.cdCommand(shell,root)});
      const tick = () => new Promise(resolve => setTimeout(resolve,0));
      function memoryStorage(seed = {}) {
        const data = new Map(Object.entries(seed));
        return {getItem: k => data.has(k) ? data.get(k) : null, setItem: (k,v) => data.set(k,String(v)), data};
      }
      function fakeGateway(live = new Set()) {
        const calls = [];
        const request = async (method, params = {}) => {
          calls.push([method, params.sessionId || '']);
          if (method === 'terminal.list') return {sessions:[...live].map(sessionId => ({sessionId}))};
          if (method === 'terminal.close') {live.delete(params.sessionId);return {ok:true};}
          return {};
        };
        return {calls,live,request};
      }
      // Supply only the test's original dependencies. The term API is never
      // evaluated from extracted source, stubbed, or copied into this fixture.
      const callback = Function('term','assert','plain','cd','tick','memoryStorage','fakeGateway', 'return ('+source+')')(
        term,assert,plain,cd,tick,memoryStorage,fakeGateway);
      await callback();
      return checks;
    }, run.toString());
    assert.ok(checks.length > 0, 'native test performed its assertions');
    for (const [method,args] of checks) assert[method](...args);
  });
}

export async function nativeTermCallSources() {
  return (await nativeTermPage()).evaluate(() => Object.values(window.Pinkie.workbench.term)
    .filter(value=>typeof value==="function").map(fn=>Function.prototype.toString.call(fn)).join("\n"));
}

// This is the existing Workbench terminal PR-shot setup: actual compiled
// workbench / bridge, a synthetic gateway, and a terminal widget that only
// exercises the terminal.open/attach lifecycle (no user data or real host).
export async function openWorkbenchTerminalFixture(browser, {
  theme = 'day', width = 1280, height = 800, A = 'agent:project:a', root = '/work/my proj',
} = {}) {
  const {workbenchStyle} = await import('../../tools/study-desk/workbench-style.mjs');
  const fs = await import('node:fs');
  const {fileURLToPath} = await import('node:url');
  const origin = 'http://127.0.0.1:30148';
  const types = {js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',json:'application/json',ttf:'font/ttf',woff2:'font/woff2',svg:'image/svg+xml',png:'image/png'};
  const themes = {
    day:'--bg:#fbf6f8;--bg-elevated:#fff8fb;--text:#2a2130;--muted:#6f6070;--accent:#d6336c;--cle-accent:#1c6fd1;--border:#e8dde3',
    night:'--bg:#18121b;--bg-elevated:#2a2030;--text:#efe5ea;--muted:#a898a3;--accent:#ff7aa2;--cle-accent:#62b4ff;--border:#3a2f3f',
  };
  const html=`<!doctype html><html data-laolao-mode="project"${theme==='night'?' data-pinkie-night':''} style="${themes[theme]}"><head>
<link rel="stylesheet" href="/native-workbench-fixture.css"><style>body{margin:0;background:var(--bg);color:var(--text);font-family:sans-serif}</style></head><body>
<main class="content content--chat" style="position:fixed;inset:0;overflow:auto"><openclaw-chat-pane active><div class="chat-thread"><p style="padding:16px">碧琪对话</p></div></openclaw-chat-pane></main></body></html>`;
  const page=await browser.newPage({viewport:{width,height}});
  try {
    page.setDefaultTimeout(10_000);
    await page.route(origin+'/**',route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/native-workbench-fixture.css')return workbenchStyle().then(body=>route.fulfill({contentType:'text/css',body}));
      if(url.pathname==='/chat')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
      const file=fileURLToPath(new URL('../../ui/injections/'+url.pathname.slice(1),import.meta.url));
      if(!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:''});
      return route.fulfill({contentType:types[file.split('.').pop()]||'application/octet-stream',body:fs.readFileSync(file)});
    });
    await page.goto(origin+'/chat?session='+encodeURIComponent(A));
    await page.evaluate(root => {
      const live = new Set(); let seq = 0;
      const trace=window.__terminalFixture={calls:[],storage:[]};
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if(this===sessionStorage)trace.storage.push([key,String(value)]);
        return set.call(this,key,value);
      };
      document.documentElement.dataset.openclawTerminalEnabled = 'true';
      window.__laolaoSidebar = {gwRequest: async (method, params = {}) => {
        if(method.startsWith('terminal.'))trace.calls.push([method,params.sessionId||'']);
        if(method==='pinkie.fs.status')return {root,agentId:'project',name:'my proj',bound:true,unrestricted:false,terminal:{enabled:true}};
        if(method==='pinkie.fs.list')return {entries:[]};
        if(method==='pinkie.fs.git')return {repo:false};
        if(method==='terminal.list')return {sessions:[...live].map(sessionId=>({sessionId}))};
        if(method==='terminal.open'){const sessionId='t'+(++seq);live.add(sessionId);return {sessionId,cwd:root,shell:'/bin/zsh'};}
        if(method==='terminal.attach'){if(!live.has(params.sessionId))throw Error('terminal not live');return {buffer:''};}
        if(method==='terminal.close'){live.delete(params.sessionId);return {ok:true};}
        return {};
      }};
      // Same fake widget contract as the existing workbench-term-session-e2e.
      customElements.define('openclaw-terminal-panel',class extends HTMLElement {
        connectedCallback(){
          if(this.started)return;
          this.started=true;this.tabs=[];this.booting=true;
          void(async()=>{
            const ids=JSON.parse(sessionStorage.getItem('openclaw.terminal.sessions.v1')||'[]');
            const living=new Set(((await this.client.request('terminal.list',{}))?.sessions||[]).map(s=>s.sessionId));
            for(const id of ids.filter(id=>living.has(id))){
              await this.client.request('terminal.attach',{sessionId:id});
              this.tabs.push({id:'tab-'+id,gatewaySessionId:id,status:'live'});
            }
            if(!this.tabs.length){
              const r=await this.client.request('terminal.open',{cols:80,rows:24});
              this.tabs.push({id:'tab-'+r.sessionId,gatewaySessionId:r.sessionId,status:'live'});
            }
            this.activeId=this.tabs[0].id;this.booting=false;
          })();
        }
      });
    },root);
    await bootControlUi(page,()=>Boolean(window.__pinkieWorkbench&&window.Pinkie?.workbench?.term));
    assert.equal(await page.evaluate(()=>window.__pinkieWorkbench.show()),true,'workbench comes out');
    await page.evaluate(()=>window.__pinkieWorkbench.togglePanel('terminal',true));
    await page.locator('.pk-wb-empty--terminal .pk-wb-btn:not([disabled])').waitFor();
  } catch(error){await page.close();throw error;}
  return page;
}
