import assert from 'node:assert/strict';
import {writeFileSync,realpathSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {AppBrowserServers,createAppBrowserTool} from '../../services/mode-architecture/app-browser.mjs';
import {transfers} from '../../services/mode-architecture/file-transfer.mjs';

assert.equal(process.env.GITHUB_ACTIONS,'true');
const [site,temporary]=process.argv.slice(2);
const tmp=realpathSync.native(temporary);
const servers=new AppBrowserServers({memoryFile:''});
const tool=createAppBrowserTool({sessionKey:'agent:main:upload-live'},{servers});
const act=async p=>(await tool.execute('live',p)).details;
const samples=new Map();
function make(name,bytes){
  const file=join(tmp,name);
  writeFileSync(file,bytes);
  samples.set(file,[name,Buffer.byteLength(bytes),createHash('sha256').update(bytes).digest('hex')]);
  return file;
}
const one=make('中文 简历😀.txt','isolated content');
const zero=make('空 白.txt','');
const large=make('50 MB.bin',Buffer.alloc(50*1024*1024,37));
const record={userOrigin:true,paths:new Set(),transferText:'上传 '+[one,zero,large].join(' ')};
transfers.bind({record:()=>({record})},null,{full:true});
let failures=0;
async function verify(engine,id,test){
  try{await test();console.log('PASS',engine,id);}
  catch(error){failures++;console.error('FAIL',engine,id,error.message.replaceAll(tmp,'<tmp>').slice(0,400));}
}
const received=async()=>await (await fetch(site+'/results')).json();
try{
  for(const engine of ['webview2','chromium']){
    const page=await act({action:'open',url:site+'/',engine,focus:false});
    if(!page.ok||!page.tabId){failures++;console.error('OPEN FAILED',engine,page.reason);continue;}
    const tabId=page.tabId;
    const ref=page.observation?.elements?.find(e=>e.name==='普通')?.ref;
    await act({action:'wait',tabId,ms:500});
    for(const [id,files,params] of [
      ['plain',[one],{ref}],['hidden',[zero]],['choose',[one],{name:'添加附件'}],
      ['zone',[one],{selector:'#zone',drop:true}],['framed',[one]],['multi',[zero,one]],
      ['limited',[large]],['limited',[one]],['large',[large]]
    ])await verify(engine,id,async()=>{
      if(id==='plain')assert.ok(ref,'missing snapshot ref');
      const before=(await received()).length;
      const step={action:'upload',files,...(params||{selector:'#'+id})};
      const reply=await act(id==='multi'?{action:'batch',tabId,steps:[step]}:{...step,tabId});
      if(id==='limited'&&files[0]===large){
        assert.ok(!reply.ok&&reply.reason.includes('格式'),reply.reason);
        assert.equal((await received()).length,before);
        return;
      }
      assert.ok(reply.ok,reply.reason);
      const data=reply.completed?.[0].result||reply;
      assert.equal(data.uploadComplete,null);
      assert.equal(data.count,files.length);
      let actual;
      for(let i=0;i<70;i++){
        actual=(await received()).slice(before);
        if(actual.length>=files.length)break;
        await sleep(100);
      }
      assert.deepEqual(actual,files.map(f=>samples.get(f)),'server SHA-256, order, size or name mismatch');
    });
    const saved=new Set();
    for(const id of ['direct','bybutton','blob','data','newpage'])await verify(engine,'download-'+id,async()=>{
      let result=await act({action:'download',selector:'#'+id,tabId});
      for(let n=0;n<20&&['waiting','downloading'].includes(result.state);n++)result=await act({action:'download',tabId});
      assert.equal(result.state,'complete',result.reason||result.state);
      assert.equal(result.size,6);
      assert.ok(!saved.has(result.name),'duplicate must not overwrite');
      saved.add(result.name);
      assert.equal(readFileSync(join(tmp,'Downloads',result.name),'utf8'),'sample');
      if(id==='data')assert.equal(result.executable,true);
    });
    await act({action:'close',tabId});
  }
}finally{await servers.dispose();}
assert.equal(failures,0);
