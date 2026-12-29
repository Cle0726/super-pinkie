import './fixtures/enable-pc-duet.mjs';
// Only called by the opt-in isolated Windows BrowserManager fixture.
import {createServer} from 'node:http';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {AppBrowserServers,createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';

assert.equal(process.env.PINKIE_TEST_WIN_DESK,'1');
assert.equal(process.env.PINKIE_BROWSER_DESK,'1');
assert.ok(process.env.PINKIE_APP_BROWSER_ENDPOINT);
const html=`<!doctype html><meta charset="utf-8"><title>卡片归档</title>
<style>button{width:100px;height:60px;touch-action:none}#end{margin-left:150px}</style>
<button id="card">便签</button><button id="end">归档区</button><button>删除</button>
<p id="report">待移动</p>
<script>
let down=0,up=0,held=0,steps=0,bad=0,start;
const card=document.querySelector('#card'),report=document.querySelector('#report');
card.onpointerdown=e=>{
  down++; start=performance.now(); held=steps=0;
  if(e.buttons!==1||!e.isTrusted)bad++;
  card.setPointerCapture(e.pointerId);
  if(location.pathname==='/cancel')fetch('/down');
  if(location.pathname==='/changed')document.querySelector('#end').replaceWith(document.querySelector('#end').cloneNode(true));
};
card.onpointermove=e=>{
  if(down===up)return;
  if(!steps){
    held=Math.round(performance.now()-start);
    if(location.pathname==='/moving')fetch('/down');
  }
  steps++;
  if(e.buttons!==1||!e.isTrusted)bad++;
};
card.onpointerup=e=>{
  up++;
  if(e.buttons!==0||!e.isTrusted)bad++;
  const ms=Math.round(performance.now()-start);
  const drop=document.elementFromPoint(e.clientX,e.clientY);
  if(held>=600&&drop.id==='end'&&!bad){drop.textContent='已归档';card.textContent='已移出';}
  report.textContent=['proof',down,up,held,steps,bad,ms,drop.id].join(':');
};
</script>`;
let pressed;
const server=createServer((req,res)=>{
  if(req.url==='/down'){pressed?.();res.writeHead(204).end();return;}
  res.writeHead(200,{'content-type':'text/html;charset=utf-8','cache-control':'no-store'}).end(html);
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const servers=new AppBrowserServers({memoryFile:''});
const tool=createAppBrowserTool({sessionKey:'agent:main:held-drag'}, {servers});
const act=async (params,signal)=>(await tool.execute('gesture',params,signal)).details;
try {
  for(const engine of process.env.PINKIE_OPENCLAW_ENTRY ? ['webview2','chromium'] : ['webview2']){
    for(const mode of ['success','cancel','moving','changed','simple']){
      const opened=await act({action:'open',engine,url:url+'/'+mode});
      const {tabId}=opened;
      assert.ok(opened.ok&&tabId,JSON.stringify(opened));
      assert.equal(opened.engine,engine);
      assert.equal(opened.background,true);
      const drag={action:'drag',selector:'#card',toSelector:'#end',holdMs:750,durationMs:420};
      if(mode==='cancel'||mode==='moving'){
        const controller=new AbortController();
        const start=new Promise(resolve=>{pressed=resolve;});
        const running=act({...drag,tabId,holdMs:mode==='cancel'?4500:680,durationMs:1500},controller.signal);
        await Promise.race([start,running.then(r=>assert.fail(JSON.stringify(r)))]);
        await delay(130);
        controller.abort();
        await running.then(result=>assert.equal(result.ok,false),reason=>assert.match(String(reason),/已取消|abort/i));
      }else if(mode==='changed'){
        const result=await act({...drag,tabId});
        assert.equal(result.ok,false,JSON.stringify(result));
        assert.match(result.reason,/目标已变化/);
      }else if(mode==='simple'){
        const result=await act({...drag,holdMs:0,tabId});
        assert.ok(result.ok,JSON.stringify(result));
      }else{
        const blocked=await act({...drag,tabId,toSelector:undefined,toName:'删除'});
        assert.equal(blocked.ok,false);
        assert.match(blocked.reason,/接管/);
        const result=await act({action:'batch',tabId,steps:[drag,{action:'wait',text:'已归档'}]});
        assert.ok(result.ok,JSON.stringify(result));
      }
      let proof,text;
      for(let attempt=0;attempt<25&&!proof;attempt++){
        await delay(80);
        text=(await act({action:'snapshot',tabId})).text;
        proof=/proof:(\d+):(\d+):(\d+):(\d+):(\d+):(\d+):(\w+)/.exec(text);
      }
      assert.ok(proof,JSON.stringify(text));
      const [,down,up,hold,steps,bad,total,target]=proof;
      assert.deepEqual([down,up,bad],['1','1','0']);
      if(mode==='success'||mode==='simple'){
        assert.ok(+steps>2&&target==='end'&&+total>=(mode==='success'?1160:410),proof[0]);
        if(mode==='success'){assert.ok(+hold>=745,proof[0]);assert.match(text,/已归档/);}
        else assert.doesNotMatch(text,/已归档/);
      }else if(mode==='moving'){
        assert.ok(+steps>0&&+steps<60&&target!=='end'&&+total<2000,proof[0]);
        assert.doesNotMatch(text,/已归档/);
      }else{
        assert.ok(+steps===0&&target==='card',proof[0]);
        if(mode==='cancel')assert.ok(+total<2500,proof[0]);
        assert.doesNotMatch(text,/已归档/);
      }
      console.log('GESTURE',engine,mode,proof[0]);
      assert.ok((await act({action:'close',tabId})).ok);
    }
  }
} finally {
  await servers.dispose();
  server.close();
  server.closeAllConnections();
}
