import './fixtures/enable-pc-duet.mjs';
// Local-only browser integration for Windows and Mac. Use a test runtime with
// its own playwright-core and matching headless shell, never a personal profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createBrowserShot} from '../services/mode-architecture/official-service.mjs';
import {createLiveScreen} from '../services/mode-architecture/live-screen.mjs';
import {createWorker} from '../services/mode-architecture/live-worker.mjs';
import {createInterface} from 'node:readline';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {AppBrowserServers,createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';

const runtime=process.env.PINKIE_TEST_MAC_RUNTIME;
test('real isolated Chromium: read evidence, guard drafts, rebind replaced fields, skip autofill and never focus or submit',
  {skip:!runtime,timeout:35000},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'duet-browser-'));
    const hits=[];
    const arm=Promise.withResolvers(), changed=Promise.withResolvers();
    let race=false,dropAt=0;
    const site=createServer((req,res)=>{
      hits.push(req.url);
      res.setHeader('content-type','text/html;charset=utf-8');
      if(['/red','/blue'].includes(req.url))return res.end('<body style="background:'+req.url.slice(1)+'">fixture</body>');
      if(req.url==='/racing')return res.end('<title>计划</title><main><input aria-label="标题" id="subject">'+
        '<span id="status"></span></main><script>fetch("/arm").then(()=>{let el=document.querySelector("#subject");'+
        'el.value="用户自己的字";document.querySelector("#status").textContent=el.value;'+
        'el.oninput=()=>document.querySelector("#status").textContent="unexpected write";fetch("/changed");});</script>');
      if(req.url==='/arm'){arm.resolve(res);return;}
      if(req.url==='/changed'){changed.resolve();return res.end('ok');}
      if(req.url==='/uncertain')return res.end('<title>填表</title><main><form action="/not-allowed">'+
        ['标题','城市','地点','备注'].map(name=>'<input aria-label="'+name+'">').join('')+
        '<span id="status"></span></form></main><script>let count=0,focuses=0;document.addEventListener("focusin",()=>focuses++);'+
        'document.addEventListener("input",()=>document.querySelector("#status").textContent="edits="+(++count)+" focuses="+focuses);</script>');
      if(req.url==='/notes')return res.end('<title>计划</title><main><form action="/not-allowed">'+
        '<input aria-label="标题" id="subject"><input aria-label="城市" id="city"><input aria-label="地点" id="place">'+
        '<span id="status"></span></form></main><script>let edits=0,focuses=0;document.addEventListener("focusin",()=>focuses++);'+
        'document.addEventListener("input",e=>{edits++;if(e.target.id==="subject"){const city=document.querySelector("#city");'+
        'city.replaceWith(city.cloneNode());document.querySelector("#place").value="西湖";}'+
        'document.querySelector("#status").textContent="edits="+edits+" focuses="+focuses;});</script>');
      if(req.url==='/plans')return res.end('<title>年卡说明</title><main><p>每月 ￥29.90/月</p>'+
        '<p hidden>隐藏测试 999元</p><p>'+'示例'.repeat(1400)+'</p><p>仅限工作日：学生年卡 168元/年</p>'+
        '<input placeholder="不得输出此控件"></main>');
      res.end('<title>场馆公告</title><article>开放日期 2028年2月29日 周二 09:15</article>'+
        '<a href="/download">参观资料</a><a href="/hidden" hidden>不可见资料</a>');
    });
    await new Promise(r=>site.listen(0,'127.0.0.1',r));
    const url='http://127.0.0.1:'+site.address().port+'/events';
    const script=fileURLToPath(new URL('../desktop/macos/pinkie/Sources/BrowserChromium.mjs',import.meta.url));
    const proc=spawn(process.execPath,[script,runtime,dir],{windowsHide:true,env:{...process.env,PINKIE_BROWSER_SNAPSHOTS:dir},stdio:['pipe','pipe','inherit']});
    const pending=new Map();
    const stopped=new Promise(resolve=>proc.once('exit',resolve));
    const servers=new AppBrowserServers({environment:{PINKIE_BROWSER_DESK:'1'},memoryFile:'',systemBrowser:true});
    t.after(async()=>{
      await servers.dispose();
      proc.stdin.end();
      const timer=setTimeout(()=>proc.kill(),3000);
      await stopped;clearTimeout(timer);
      site.close();site.closeAllConnections();
      rmSync(dir,{recursive:true,force:true,maxRetries:4});
    });
    createInterface({input:proc.stdout}).on('line',line=>{
      const reply=JSON.parse(line);
      pending.get(reply.id)?.(reply);pending.delete(reply.id);
    });
    let id=0,owner;
    servers.request=async(action,fields)=>{
      assert.equal(fields.focus,false);
      assert.ok(fields.deskOwner);
      owner ||= fields.deskOwner;
      assert.equal(fields.deskOwner,owner);
      assert.ok(['tab','snapshot','type','screenshot'].includes(action));
      if(action==='type'){
        assert.ok(fields.draftWrite && fields.ref);
        assert.equal(fields.text,undefined);
        assert.equal(fields.submit,undefined);
        if(race){
          race=false;
          (await arm.promise).end('change');
          await changed.promise;
        }
      }
      const tabId=fields.tabId||(/\/(red|blue)$/.test(fields.url)?fields.url.split('/').at(-1):'private-test');
      const response=await new Promise(resolve=>{
        pending.set(++id,resolve);
        proc.stdin.write(JSON.stringify({...fields,id,tabId,action:action==='tab'?'open':action})+'\n');
      });
      if(action==='type'&&dropAt&&--dropAt===0){
        assert.equal(response.result.draftWritten,true);
        throw new DOMException('lost acknowledgement','TimeoutError');
      }
      return {...response,result:{...response.result,tabId,engine:'chromium'}};
    };
    const tool=createAppBrowserTool({sessionKey:'agent:main:parallel-test'},{servers});
    const run=async(template,params)=>{
      const reply=await tool.execute('t',{action:'fast',template,...params});
      assert.equal(reply.isError,false,reply.content[0].text.slice(0,500));
      return reply.details.pages[0];
    };
    const page=await run('dates',{url,engine:'chromium'});
    assert.deepEqual(page.evidence.dates.map(d=>d.literal),['2028年2月29日','周二','09:15']);
    const same=await run('links',{tabId:page.tabId});
    assert.deepEqual(same.evidence.links.map(l=>l.name),['参观资料']);
    assert.ok(!hits.includes('/download')&&!hits.includes('/hidden'));
    assert.equal(hits.filter(u=>u==='/events').length,1);
    const prices=await run('prices',{url:url.replace('events','plans'),engine:'chromium'});
    assert.deepEqual(prices.evidence.prices.map(p=>p.literal),['￥29.90/月','168元/年']);
    assert.equal(prices.requests,2);
    const text=await run('find_text',{tabId:prices.tabId,terms:['学生年卡','隐藏测试']});
    assert.deepEqual(text.evidence.missing,['隐藏测试']);
    assert.match(text.evidence.matches[0].excerpts[0].excerpt,/仅限工作日/);
    assert.doesNotMatch(JSON.stringify(text.page),/不得输出|示例/);
    assert.equal(text.requests,1);
    assert.equal(hits.filter(u=>u==='/plans').length,1);
    const notes=url.replace('events','notes');
    const tab=await run('links',{url:notes,engine:'chromium'});
    const fields=[{name:'标题',value:'周末活动'},{name:'城市',value:'杭州'},{name:'地点',value:'西湖'}];
    const args={tabId:tab.tabId,url:notes,fields};
    const draft=await run('draft',args);
    assert.deepEqual([draft.verified,draft.written,draft.unchanged,draft.submitted],[3,2,1,false]);
    assert.doesNotMatch(JSON.stringify(draft),/杭州|周末活动|西湖/);
    const repeat=await run('draft',args);
    assert.equal(repeat.written,0);
    const collision=await tool.execute('t',{action:'fast',template:'draft',...args,fields:[{name:'城市',value:'新内容'}]});
    assert.equal(collision.isError,true);
    const snapshot=async()=>tool.execute('view',{action:'snapshot',tabId:tab.tabId});
    const observed=await snapshot();
    assert.match(observed.details.text,/edits=2 focuses=0/);
    assert.equal(hits.filter(u=>u==='/notes').length,1);
    assert.ok(!hits.includes('/not-allowed'));
    const racing=url.replace('events','racing');
    await run('links',{url:racing,engine:'chromium'});
    race=true;
    const stoppedDraft=await tool.execute('t',{action:'fast',template:'draft',tabId:tab.tabId,url:racing,fields:[fields[0]]});
    assert.equal(stoppedDraft.isError,true);
    assert.equal(stoppedDraft.details.pages[0].recovered,1);
    assert.equal(stoppedDraft.details.pages[0].mayHaveExecuted,false);
    const retained=await snapshot();
    assert.equal(retained.details.text,'用户自己的字');
    const uncertain=url.replace('events','uncertain');
    await run('links',{url:uncertain,engine:'chromium'});
    dropAt=3;
    const lost=await tool.execute('uncertain',{action:'fast',template:'draft',tabId:tab.tabId,url:uncertain,
      fields:[...fields,{name:'备注',value:'不应继续'}]});
    assert.equal(lost.isError,true);
    assert.deepEqual(lost.details.pages[0].recheck,{fieldIndex:3,state:'matched'});
    assert.equal(lost.details.pages[0].written,2);
    assert.equal(lost.details.pages[0].verified,3);
    assert.match((await snapshot()).details.text,/edits=3 focuses=0/);
    assert.ok(!hits.includes('/not-allowed'));
    t.diagnostic('Chromium actual third edit, lost reply, read-only match, no fourth edit, 0 focus and submit');
    const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
    if(process.platform==='win32' && root)await t.test('phone stream: actual Chromium tab pixels through existing view and JPEG encoder',async()=>{
      const photon=createRequire(root)('@silvia-odwyer/photon-node');
      const encode=createWorker({photon,call:()=>assert.fail('no desktop capture')});
      const live=createLiveScreen({worker:{run:job=>{assert.equal(job.op,'encode');return encode(job);}},
        browserShot:createBrowserShot({available:()=>true,environment:{PINKIE_BROWSER_DESK:'1'},request:servers.request})});
      const session='agent:main:parallel-test',phone={who:'local-test'};
      for(const color of ['red','blue'])await run('links',{url:url.replace('events',color),engine:'chromium'});
      for(const color of ['red','blue','red']){
        const params={action:'fast',template:'links',tabId:color};
        await live.gate('app_browser',params,session,color);
        const result=await tool.execute(color,params);
        assert.ok(!result.isError);
        live.finished('app_browser',session,params,true,result.details,color);
        const frame=await live.frame({source:'desktop',maxEdge:400,quality:70},phone);
        assert.equal(frame.source,'browser');
        const img=photon.PhotonImage.new_from_byteslice(Buffer.from(frame.data,'base64'));
        try{
          const pixel=4*(Math.floor(img.get_height()/2)*img.get_width()+Math.floor(img.get_width()/2));
          const bytes=img.get_raw_pixels();
          assert.ok(bytes[pixel+(color==='red'?0:2)]>220 && bytes[pixel+(color==='red'?2:0)]<30);
        }finally{img.free();}
      }
      await live.gate('app_browser',{action:'tab',op:'new'},session,'pending');
      const waiting=await live.frame({source:'desktop'},phone);
      assert.equal(waiting.source,'browser');
      assert.equal(waiting.width,320);
      assert.equal(Buffer.from(waiting.data,'base64').subarray(0,2).toString('hex'),'ffd8');
      live.turnEnded(session);
    });
  });
