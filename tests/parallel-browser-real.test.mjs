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
test('real isolated Chromium: read-only date and link templates use page evidence, not hidden anchors',
  {skip:!runtime,timeout:35000},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'duet-browser-'));
    const hits=[];
    const site=createServer((req,res)=>{
      hits.push(req.url);
      res.setHeader('content-type','text/html;charset=utf-8');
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
  });
