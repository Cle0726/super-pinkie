import {metreKeysCss} from './helpers/metre-native-style-subsets.mjs';
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {openBackstageHarness,openBackstagePage} from './helpers/metre-native-backstage.mjs';
import {waitFirstFrame} from './helpers/browser-first-frame.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

let browser, harness;
before(async () => {
  browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  await waitFirstFrame(browser, 'metre-backstage-sync');
  harness = await openBackstageHarness({browser});
}, {timeout: 120_000});
after(async () => {
  try { await harness?.close(); }
  finally { await browser?.close(); }
});
const redraw=page=>page.evaluate(()=>window.dispatchEvent(new CustomEvent('pinkie:run-view',{detail:{}})));
const titles=page=>page.evaluate(()=>[...document.querySelectorAll('.pk-bs__pop .pk-bs__seg')].map(n=>n.title).join(' '));
const hasSync=page=>page.evaluate(()=>Boolean(document.querySelector('.pk-bs__pop .pk-bs__sync')));
const bandHas=(page,text,timeout=5000)=>page.waitForFunction(t=>[...document.querySelectorAll('.pk-bs__pop .pk-bs__seg')].map(n=>n.title).join(' ').includes(t),text,{timeout});
const boardData={overview:{state:'Metre 空闲',running:0,limit:4,started:0,cap:8,returned:0,failed:0},sessions:[],pending:[],timeline:[],changes:[],runtime:{},raw:[]};

// Shared real native ChatPane source and the same board connection input.
test('the backstage band and the score read one connection state, so neither says the gateway is down after it came back',{timeout:90_000},async()=>{
  const {page:tab,context}=await openBackstagePage(harness,{closeBoard:true,width:1440});
  try{
    await tab.waitForFunction(()=>{
      const sidebar=document.querySelector('openclaw-app-sidebar');
      return sidebar?.metreBoardBoot && typeof sidebar.gatewayClient?.request==='function' &&
        sidebar.gatewayClient===sidebar.context?.gateway?.snapshot?.client;
    });
    await tab.evaluate(board=>{
      const fixture=backstageFixture,pane=document.querySelector('openclaw-chat-pane');
      const existing=window.__pinkieRunStatus;
      Object.defineProperty(window,'__pinkieRunStatus',{configurable:true,value:{...existing,get state(){return {key:pane.state.sessionKey,status:{active:fixture.active},conn:{...fixture.conn}};}}});
      // Both owners are native now. Feed the real app-sidebar gateway
      // client used by metreBoardBoot, with the same connection input
      // that the registered ChatPane supplies to backstage.
      const client=document.querySelector('openclaw-app-sidebar').gatewayClient;
      const req=client.request.bind(client);
      client.request=async(method,params,...rest)=>{
        if(method==='pinkie.metre.board'){
          fixture.calls.push(method);
          if(!fixture.conn.online || fixture.boardError)throw Error('offline or bad');
          return board;
        }
        return req(method,params,...rest);
      };
    },boardData);
    const band=()=>tab.evaluate(()=>document.querySelector('.pk-bs__pop')?.innerText.replace(/\s+/g,' ')||'');
    const score=()=>tab.evaluate(()=>({notice:document.querySelector('#pk-metre-board .pk-metre-board__notice')?.textContent||'',text:document.getElementById('pk-metre-board')?.innerText||'',stale:window.__pinkieMetreBoardData.stale}));
    const connection=(online,signal)=>tab.evaluate(({online,signal})=>{backstageFixture.conn.online=online;if(signal)window.dispatchEvent(new Event(signal));},{online,signal});
    await redraw(tab);await tab.locator('.pk-metre-backstage').click();
    assert.match(await band(),/网关 连着/);
    // 先断线，再恢复，再开总谱。
    await connection(false,'pinkie:sidebar-gateway-lost');await redraw(tab);
    assert.match(await band(),/网关 断了/,'the band follows the gateway store');
    await connection(true,'pinkie:sidebar-gateway-ready');await redraw(tab);
    await tab.evaluate(()=>window.__pinkieMetreBoard.open());
    await tab.waitForFunction(()=>backstageFixture.calls.includes('pinkie.metre.board')&&!window.__pinkieMetreBoardData.stale&&/Metre 空闲/.test(document.getElementById('pk-metre-board')?.innerText||''),null,{timeout:5000});
    let s=await score();
    assert.equal(s.stale,false);assert.equal(s.notice,'','no 断线 strip once the gateway is back');assert.doesNotMatch(s.text,/连接断了/);
    assert.match(await band(),/网关 连着/);
    // 总谱开着时断线/恢复，两边一起恢复。
    await connection(false,'pinkie:sidebar-gateway-lost');await redraw(tab);
    s=await score();assert.match(s.notice,/连接断了/);assert.match(await band(),/网关 断了/);
    await connection(true);await redraw(tab);
    await tab.waitForFunction(()=>!document.querySelector('#pk-metre-board .pk-metre-board__notice')&&/Metre 空闲/.test(document.getElementById('pk-metre-board')?.innerText||''),null,{timeout:5000});
    assert.match(await band(),/网关 连着/);
    // 连着但读不到，明确不是断线。
    await tab.evaluate(()=>{backstageFixture.boardError=true;window.__pinkieMetreBoardData.refresh();});
    await tab.waitForFunction(()=>/没读到/.test(document.querySelector('#pk-metre-board .pk-metre-board__notice')?.textContent||''),null,{timeout:5000});
    assert.doesNotMatch((await score()).text,/连接断了/);
  }finally{await context.close();}
});

test('the band calls out an unsynced round in both directions after 3 seconds, and says it is aligned again for 2 seconds',{timeout:90_000},async()=>{
  const {page:tab,context}=await openBackstagePage(harness);
  try{
    await redraw(tab);await tab.locator('.pk-metre-backstage').click();
    assert.match(await titles(tab),/本轮 后台空闲 · 页面停着/);
    await tab.evaluate(()=>{
      // Keep the synthetic page's input to the registered source stable,
      // just as the old stand-alone pane did. Other native recovery modules
      // may clear their real chatRunId before our 3s observation window.
      const state=document.querySelector('openclaw-chat-pane').state;
      backstageFixture.pageRunId='stuck-run';
      Object.defineProperty(state,'chatRunId',{configurable:true,get:()=>backstageFixture.pageRunId,set:()=>{}});
    });
    await redraw(tab);await bandHas(tab,'页面在等回复');
    assert.match(await titles(tab),/本轮 后台空闲 · 页面在等回复/);assert.equal(await hasSync(tab),false);
    await bandHas(tab,'不同步 · 后台空闲 · 页面在等回复');
    assert.match(await titles(tab),/不同步 · 后台空闲 · 页面在等回复/,'page waiting but the backend is idle is unsynced too');assert.equal(await hasSync(tab),true,'and offers 同步');
    // No event after clearing: the band's own bounded one-shot recheck sees it.
    await tab.evaluate(()=>{backstageFixture.pageRunId=null;});
    await bandHas(tab,'已和后台对齐');assert.match(await titles(tab),/本轮 已和后台对齐/);
    await bandHas(tab,'后台空闲 · 页面停着');assert.match(await titles(tab),/本轮 后台空闲 · 页面停着/);
    await tab.evaluate(()=>{backstageFixture.active=true;backstageFixture.finishOnRefresh=false;});await redraw(tab);
    await bandHas(tab,'不同步 · 后台在跑 · 页面停着');assert.match(await titles(tab),/不同步 · 后台在跑 · 页面停着/);
    await tab.evaluate(()=>{backstageFixture.finishOnRefresh=true;document.querySelector('.pk-bs__pop .pk-bs__sync').click();});
    await tab.waitForFunction(()=>/已和后台对齐/.test(document.querySelector('.pk-bs__pop [data-seg="run"]')?.title||''),null,{timeout:3000});
    await bandHas(tab,'后台空闲 · 页面停着');assert.match(await titles(tab),/本轮 后台空闲 · 页面停着/);
  }finally{await context.close();}
});

test('the short tier of the band still says what failed or waits, and which side is running when unsynced',{timeout:90_000},async()=>{
  const {page:tab,context}=await openBackstagePage(harness,{width:820});
  try{
    await tab.evaluate(()=>{
      backstageFixture.engines={enabled:true,running:true};
      window.__pinkieMetreBoardData={data:{sessions:[{key:'e1',external:true,engineName:'Codex',state:'fail'},{key:'e2',external:true,engineName:'Kiro',state:'wait'},{key:'e3',external:true,engineName:'Claude',state:'run'},{key:'e4',external:true,engineName:'Gemini',state:'done'}]}};
      window.dispatchEvent(new Event('pinkie:session-selected'));
    });
    const short=await tab.evaluate(()=>{
      const d=o=>Object.fromEntries(window.PinkieMetreBackstage.describe({conn:{online:true},page:{busy:false,writing:false},queue:0,engines:{enabled:true},since:0,now:0,...o}).cells.map(c=>[c.id,c.short]));
      const v=(...tones)=>tones.map((tone,i)=>({key:'k'+i,name:'e'+i,tone}));
      return {failWait:d({voices:v('fail','wait','run','done')}).eng,failOnly:d({voices:v('fail','run')}).eng,fail2wait3:d({voices:v('fail','fail','wait','wait','wait')}).eng,wait:d({voices:v('wait','run')}).eng,run:d({voices:v('run','done')}).eng,done:d({voices:v('done')}).eng,
        backRunning:d({status:{active:true},page:{busy:false},since:1,now:5000,voices:[]}).run,backIdle:d({status:{active:false},page:{busy:true},since:1,now:5000,voices:[]}).run};
    });
    assert.deepEqual(short,{failWait:'引擎 4 · 1 失败 · 1 等你',failOnly:'引擎 2 · 1 失败',fail2wait3:'引擎 5 · 2 失败 · 3 等你',wait:'引擎 2 · 1 等你',run:'引擎 2 · 1 在跑',done:'引擎 1',backRunning:'不同步 · 后台在跑',backIdle:'不同步 · 后台空闲'});
    await redraw(tab);
    assert.match(await tab.textContent('.pk-metre-backstage'),/引擎 1 失败/);
    await tab.locator('.pk-metre-backstage').click();
    const detail=await tab.locator('.pk-bs__pop [data-seg="eng"]').textContent();
    assert.match(detail,/引擎 4/);assert.match(detail,/1 失败/);assert.match(detail,/1 等你/);assert.equal(await tab.locator('.pk-bs__pop [data-seg]').count(),4);
  }finally{await context.close();}
});

test('backstage summary button names the current status without exposing voice details',{timeout:90_000},async()=>{
  const {page,context}=await openBackstagePage(harness,{width:820});
  try{
    const band=page.locator('.pk-metre-backstage');
    const check=async(queue,state,text,title=text)=>{
      await page.evaluate(({queue,state})=>{
        document.querySelector('openclaw-chat-pane').state.chatQueue=Array.from({length:queue},(_,i)=>({id:'queue-'+i,text:'queued',message:'queued'}));
        window.__pinkieMetreBoardData={data:{sessions:state?[{external:true,key:'synthetic-key',engineName:'合成声部',state}]:[]}};
        window.dispatchEvent(new Event('pinkie:run-view'));
      },{queue,state});
      assert.equal(await band.innerText(),text);assert.equal(await band.getAttribute('title'),title);assert.equal(await page.getByRole('button',{name:`后台状态：${title}`,exact:true}).count(),1,title);assert.equal(await band.getAttribute('aria-expanded'),'false');
    };
    await check(2,null,'排队 2');await check(2,'wait','引擎 1 等你');await check(0,'fail','引擎 1 失败');await check(0,'run','引擎 1 在跑');await check(0,'done','','后台正常');
  }finally{await context.close();}
});

test('the status stays in the composer and reserves no second-row space',{timeout:90_000},async()=>{
  const {page,context}=await openBackstagePage(harness,{width:820});
  try{
    await redraw(page);
    const state=await page.evaluate(()=>{
      const band=document.querySelector('.pk-metre-backstage'),shell=document.querySelector('.agent-chat__composer-shell'),style=getComputedStyle(band);
      const position=style.position,parent=band.parentElement.className,withBand=getComputedStyle(shell).marginBottom;
      // Actual native shell already owns its ordinary bottom margin. Disable
      // just the band, proving no extra reservation is attributable to it.
      band.hidden=true;const withoutBand=getComputedStyle(shell).marginBottom;band.hidden=false;
      return {parent,position,withBand,withoutBand,reserved:document.documentElement.hasAttribute('data-metre-bs')};
    });
    assert.ok(state.parent.split(' ').includes('agent-chat__composer-controls'));
    assert.notEqual(state.position,'fixed');assert.equal(state.reserved,false);assert.equal(state.withBand,state.withoutBand,'no second-row margin added by the band');
    await page.evaluate(()=>{const drawer=document.createElement('div');drawer.id='drawer';drawer.style.cssText='position:fixed;inset:0;z-index:99999;background:#000';document.body.append(drawer);});
    assert.equal(await page.locator('.pk-metre-backstage').evaluate(el=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).id;}),'drawer');
  }finally{await context.close();}
});

test('context ring and all status dots have sufficient day and night contrast', {timeout: 60_000}, async (t) => {
  const browser = harness.browser;
  const page = await browser.newPage();
  try {
    await page.setContent('<html data-laolao-mode="metre"><head><style>html{--metre-muted:#77736B}html[data-pinkie-night]{--metre-muted:#918D84}</style></head><body><details class="laolao-context-viewer"><summary><svg><circle class="laolao-context-viewer__track"/></svg><span style="color:var(--metre-muted)">-</span></summary></details><button class="pk-metre-backstage"><i></i></button></body></html>');
    await page.addStyleTag({content: await metreKeysCss()});
    const lum = (rgb) => { const v = rgb.match(/\d+/g).slice(0, 3).map((n) => +n / 255).map((c) => c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
    for (const night of [false, true]) {
      await page.evaluate((n) => document.documentElement.toggleAttribute('data-pinkie-night', n), night);
      const bg = night ? 'rgb(21,21,20)' : 'rgb(247,246,243)';
      const ring = await page.locator('.laolao-context-viewer__track').evaluate((el) => getComputedStyle(el).stroke);
      const text = await page.locator('.laolao-context-viewer span').evaluate((el) => getComputedStyle(el).color);
      assert.ok(ratio(ring, bg) >= 3); assert.ok(ratio(text, bg) >= 4.5);
      for (const tone of ['ok', 'run', 'wait', 'fail']) {
        await page.locator('.pk-metre-backstage').evaluate((el, value) => { el.dataset.tone = value; }, tone);
        const color = await page.locator('.pk-metre-backstage i').evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.ok(ratio(color, bg) >= 3, JSON.stringify({night, tone, color, contrast: ratio(color, bg)}));
      }
    }
  } finally { await page.close(); }
});
