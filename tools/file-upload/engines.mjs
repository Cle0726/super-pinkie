import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,realpathSync,readFileSync} from 'node:fs';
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
const folder=join(tmp,'课件');
mkdirSync(join(folder,'子目录'),{recursive:true});
const grouped=[make('课件/封面.txt','cover'),make('课件/子目录/作业.txt','homework')];
for(const file of grouped)samples.get(file)[0]=file.split(/[\\/]/).at(-1);
const record={userOrigin:true,paths:new Set(),transferText:'上传 '+[one,zero,large,folder].join(' ')+' 给 student@example.org'};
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
    await verify(engine,'directory',async()=>{
      const before=(await received()).length;
      const reply=await act({action:'upload',directory:true,files:[folder],selector:'#folder',tabId});
      assert.ok(reply.ok,reply.reason);
      assert.equal(reply.count,2);
      for(let n=0;n<40&&(await received()).length<before+2;n++)await sleep(100);
      assert.deepEqual((await received()).slice(before).sort(),grouped.map(f=>samples.get(f)).sort());
    });
    const saved=new Set();
    for(const id of ['direct','bybutton','blob','newpage','inline','data'])await verify(engine,'download-'+id,async()=>{
      let result=await act({action:'download',selector:'#'+id,tabId});
      for(let n=0;n<150&&['waiting','downloading'].includes(result.state);n++)result=await act({action:'download',tabId});
      assert.equal(result.state,'complete',result.reason||JSON.stringify(result));
      assert.equal(result.size,6);
      assert.ok(!saved.has(result.name),'duplicate must not overwrite');
      saved.add(result.name);
      assert.equal(readFileSync(join(tmp,'Downloads',result.name),'utf8'),'sample');
      if(id==='data')assert.equal(result.executable,true);
    });
    await act({action:'close',tabId});
    await verify(engine,'mail-fields-order',async()=>{
      const opened=await act({action:'open',url:site+'/',engine,focus:false});
      const send=p=>act({...p,tabId:opened.tabId});
      try{
        const before=(await received()).length;
        for(const [selector,files] of [['#cover',[one]],['#gallery',[zero,one]]]){
          const result=await send({action:'upload',files,selector});
          assert.ok(result.ok,result.reason);
        }
        const recipient='student@example.org';
        const check=()=>send({action:'upload_status',recipient,ms:1000});
        const report=await check();
        assert.ok(report.ok,report.reason);
        assert.equal(report.uploadComplete,true,JSON.stringify(report.fields));
        assert.deepEqual(report.fields.map(g=>g.field),['#cover','#gallery']);
        assert.deepEqual((await received()).slice(before),[one,zero,one].map(f=>samples.get(f)));
        const submit={action:'submit_files',recipient,selector:'#send'};
        assert.ok(!(await send({...submit,recipient:'wrong@example.org'})).ok);
        assert.ok(!(await send({action:'click',selector:'#send'})).ok);
        for(const [id,stage] of [['conflict','conflict'],['offline','failed'],['expired','handoff']]){
          assert.ok((await send({action:'click',selector:'#'+id})).ok);
          assert.equal((await check()).stage,stage);
          assert.ok(!(await send(submit)).ok);
          assert.ok((await send({action:'click',selector:'#resume'})).ok);
        }
        const result=await send(submit);
        assert.ok(result.ok,result.reason);
        assert.ok(!(await send(submit)).ok);
        assert.ok((await send({action:'wait',text:'已发送'})).ok);
        await send({action:'reload'});
        assert.equal((await check()).filesVerified,false);
      }finally{await send({action:'close'});}
    });
    await verify(engine,'stale-status-and-extra-attachment',async()=>{
      const open=await act({action:'open',url:site+'/',engine,focus:false});
      const send=p=>act({...p,tabId:open.tabId});
      try{
        const recipient='student@example.org';
        const check=()=>send({action:'upload_status',recipient});
        assert.ok((await send({action:'click',selector:'#resume'})).ok);
        assert.ok((await send({action:'upload',selector:'#stale',files:[zero]})).ok);
        const stale=await check();
        assert.equal(stale.stage,'unknown',stale.reason);
        assert.equal(stale.uploadComplete,null);
        assert.ok((await send({action:'click',selector:'#extra'})).ok);
        assert.equal((await check()).filesVerified,false);
        assert.ok(!(await send({action:'submit_files',recipient,selector:'#send'})).ok);
      }finally{await send({action:'close'});}
    });
    await verify(engine,'cancel-progress',async()=>{
      const open=await act({action:'open',url:site+'/',engine,focus:false});
      const send=p=>act({...p,tabId:open.tabId});
      try{
        const step={action:'upload',files:[one],selector:'#slow'};
        const result=await send(step);
        assert.ok(result.ok,result.reason);
        const current=await send({action:'upload_status'});
        assert.equal(current.stage,'uploading',current.reason);
        assert.deepEqual(current.progress,[35]);
        const cancel=await send({action:'cancel_upload'});
        assert.ok(cancel.ok,cancel.reason);
        assert.equal(cancel.stage,'failed');
        assert.ok(!(await send(step)).ok);
      }finally{await send({action:'close'});}
    });
  }
}finally{await servers.dispose();}
assert.equal(failures,0);
