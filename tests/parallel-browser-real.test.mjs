// Local-only browser integration for Windows and Mac. Use a test runtime with
// its own playwright-core and matching headless shell, never a personal profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {AppBrowserServers,createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';

const runtime=process.env.PINKIE_TEST_MAC_RUNTIME;
test('real isolated Chromium: read-only date, link, phrase and price templates use page evidence, not hidden anchors',
  {skip:!runtime,timeout:35000},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'duet-browser-'));
    const hits=[];
    const site=createServer((req,res)=>{
      hits.push(req.url);
      res.setHeader('content-type','text/html;charset=utf-8');
      if(req.url==='/plans')return res.end('<title>年卡说明</title><main><p>每月 ￥29.90/月</p>'+
        '<p hidden>隐藏测试 999元</p><p>'+'示例'.repeat(1400)+'</p><p>仅限工作日：学生年卡 168元/年</p>'+
        '<input placeholder="不得输出此控件"></main>');
      res.end('<title>场馆公告</title><article>开放日期 2028年2月29日 周二 09:15</article>'+
        '<a href="/download">参观资料</a><a href="/hidden" hidden>不可见资料</a>');
    });
    await new Promise(r=>site.listen(0,'127.0.0.1',r));
    const url='http://127.0.0.1:'+site.address().port+'/events';
    const script=fileURLToPath(new URL('../desktop/macos/pinkie/Sources/BrowserChromium.mjs',import.meta.url));
    const proc=spawn(process.execPath,[script,runtime,dir],{windowsHide:true,stdio:['pipe','pipe','inherit']});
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
    let id=0;
    servers.request=async(action,fields)=>{
      assert.equal(fields.focus,false);
      assert.ok(fields.deskOwner);
      assert.ok(['tab','snapshot'].includes(action));
      const tabId=fields.tabId||'private-test';
      const response=await new Promise(resolve=>{
        pending.set(++id,resolve);
        proc.stdin.write(JSON.stringify({...fields,id,tabId,action:action==='tab'?'open':action})+'\n');
      });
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
  });
