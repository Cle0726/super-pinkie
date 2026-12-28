// Integration seam: a temporary plugin entry wires the installed computer,
// live-screen and app_browser implementations to three owned fixture windows.
// Only the opaque scenario ID, never a tool command, is accepted from Android.
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {setTimeout as sleep} from 'node:timers/promises';
import {lab} from './duet-offices.mjs';

export async function verifyRelay({t,env,config,state,entry,token,origin,pagePort,start,invoke}){
  const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
  const {dir,event,pin,check,state:read}=await lab(t);
  const file=name=>join(dir,name);
  const page='http://127.0.0.1:'+pagePort+'/azure';
  const batch=process.env.DUET_RELAY_BATCH==='1';
  if(batch){
    env.DUET_LAB_BATCH='1';
    for(const k of ['wx','wps','qq'])await event(k,'activity');
  }else{
    await event('wx','notice');
    await event('qq','hide');
  }
  writeFileSync(file('lab.json'),JSON.stringify(pin));
  Object.assign(env,{DUET_LAB_DIR:dir,DUET_LAB_SDK:root,DUET_LAB_PAGE:page});
  // No production plugin registration, login, real desktop or personal config.
  const ext=join(state,'extensions','pinkie-mode-architecture');
  const id='duet-relay-lab';
  copyFileSync(new URL('./relay-lab-plugin.mjs',import.meta.url),join(ext,'relay-lab.mjs'));
  const json=(p,v)=>writeFileSync(p,JSON.stringify(v));
  json(join(ext,'package.json'),{name:id,type:'module',version:'1.0.0',openclaw:{extensions:['./relay-lab.mjs']}});
  json(join(ext,'openclaw.plugin.json'),{id,name:id,activation:{onStartup:true},contracts:{tools:['computer','app_browser']},
    configSchema:{type:'object',additionalProperties:false,properties:{}}});
  const cfg=JSON.parse(readFileSync(config,'utf8'));
  cfg.plugins={allow:[id],load:{paths:[ext]},entries:{[id]:{enabled:true}}};
  json(config,cfg);
  const photon=createRequire(root)('@silvia-odwyer/photon-node');
  const colors={azure:[22,99,181],wx:[18,141,105],wps:[204,112,41],qq:[101,72,181],waiting:[250,242,252]};
  const edge=process.env.DUET_EDGE_TEST==='1';
  if(edge)env.DUET_LAB_EDGE='1';
  function matches(png,name){
    const image=photon.PhotonImage.new_from_byteslice(png);
    try{
      const rgb=image.get_raw_pixels();
      const [r,g,b]=colors[name];
      let count=0,last=0;
      for(let i=0;i<rgb.length;i+=4)
        if(Math.abs(rgb[i]-r)+Math.abs(rgb[i+1]-g)+Math.abs(rgb[i+2]-b)<40){count++;last=i;}
      if(edge && name==='wps'){
        // Locate the bottom of the orange WPF panel (letterboxed on Android).
        // This corner is blank in the source. Require pink ink at the edge
        // in both the real gateway JPEG and the emulator's rendered output.
        const w=image.get_width(),h=image.get_height(),bottom=Math.floor(last/4/w);
        let ink=0;
        for(let y=Math.max(0,bottom-38);y<Math.min(h,bottom+6);y++)for(let x=Math.max(0,w-40);x<w;x++){
          const i=(y*w+x)*4;
          if(rgb[i]>150&&rgb[i+2]>92&&rgb[i]-rgb[i+1]>48&&rgb[i+2]>rgb[i+1]+12)ink++;
        }
        if(ink<12)return false;
        console.log('edge ink: '+ink+' pixels, surface '+w+'x'+h);
      }
      return name==='waiting'?count>rgb.length/24:count>Math.min(12000,rgb.length/32);
    }finally{image.free();}
  }
  if(process.env.DUET_OWNERS_TEST==='1'&&!process.env.PINKIE_DUET_ADB)env.DUET_LAB_OWNERS='1';
  await start();
  console.log('relay gateway ready');
  const {callGatewayFromCli,GatewayClient}=await import(pathToFileURL(join(dirname(entry),'dist/plugin-sdk/gateway-runtime.js')));
  const rpc=(method,params)=>callGatewayFromCli(method,
    {json:true,url:origin.replace('http:','ws:'),token,timeout:'34000'},params,
    {clientName:'gateway-client',mode:'backend',deviceIdentity:null,scopes:['operator.read','operator.write']});
  const status=()=>rpc('pinkie.live.status',{});
  assert.equal((await status()).available,true);
  const browser=args=>invoke(args,true,'app_browser');
  const pageResult=await browser({action:'fast',template:'links',url:page});
  const tab=pageResult.details?.pages?.[0];
  assert.equal(tab?.engine,'webview2',JSON.stringify(pageResult.details).slice(0,200));
  const snapshot=async()=>{assert.ok(!(await browser({action:'snapshot',tabId:tab.tabId})).isError);};
  await snapshot();
  const pt=(k,field='消息草稿')=>({...pin[k],field});
  const mapping=[{from:'活动名称',via:'活动 D3',to:'通知标题'},{from:'集合地点',via:'地点 E3',to:'通知地点'}];
  const args=batch?{...pin.qq,source:pin.wx,via:pin.wps,mapping}:
    {...pt('qq'),source:pt('wx'),via:pt('wps','通知 B2')};
  const relay=(extra={})=>invoke({action:'window_relay',arguments:{...args,...extra}});
  const watch=async name=>{
    const result=await rpc('pinkie.live.frame',{source:'desktop',maxEdge:640,quality:64});
    assert.equal(result.source,name==='azure'?'browser':'window');
    assert.ok(matches(Buffer.from(result.data,'base64'),name),'wrong gateway viewport '+name);
    console.log('gateway frame verified: '+name);
  };
  const android=process.env.PINKIE_DUET_ADB?
    await (await import('./relay-android.mjs')).connectAndroid({t,rpc,relay,matches,batch}):null;
  async function verify(name){
    await watch(name);
    if(android)await android.capture(name);
  }
  await verify('azure');
  const send=(action,extra={})=>android?android.submit(action,extra):relay(extra);
  let task=send('start');
  for(const k of ['wx','wps','qq']){
    const early=task.then(()=>{throw Error('relay ended before visual checks: '+k);});
    early.catch(()=>{});
    for(let i=0;i<360&&!existsSync(file('await-'+k));i++)await Promise.race([early,sleep(60)]);
    assert.ok(existsSync(file('await-'+k)),'stage not reached '+k);
    const s=await status();
    assert.equal(s.working?.source,'window',JSON.stringify(s));
    if(k==='wx'){
      await assert.rejects(relay(),/跨软件接力正在进行|另一个|另一组桌面/);
      console.log('second desktop task blocked while relay holds lease');
    }
    await verify(k);
    writeFileSync(file('seen-'+k),'1');
    if(batch&&k==='wps'){
      const lost=await task;
      assert.equal(lost.isError,true);
      const {resume_id}=lost.details;
      assert.ok(resume_id&&lost.details.mayHaveExecuted,'lost receipt should produce a temporary checkpoint');
      assert.equal(read('wps').edits,2);
      assert.equal(read('qq').edits,0);
      await verify('waiting');
      assert.equal((await relay({resume_id})).isError,true);
      await event('qq','switch');
      assert.equal((await relay({resume_id,preview_only:true})).isError,true);
      await event('qq','restore');
      await event('qq','conflict');
      const changed=await relay({resume_id,preview_only:true});
      assert.equal(changed.isError,true);
      assert.deepEqual([changed.details.at,changed.details.fieldIndex,changed.details.diff.conflicts],
        ['destination',2,1]);
      assert.doesNotMatch(JSON.stringify(changed),/用户修改|周末阅读|西湖书屋/);
      assert.equal(read('qq').edits,0);
      assert.equal((await relay({resume_id})).isError,true);
      assert.equal(read('wps').edits,2);
      await event('qq','vacate');
      const verified=await send('review',{resume_id,preview_only:true});
      assert.equal(verified.details.reviewed,true,verified.details.error);
      assert.equal(verified.details.remaining,2);
      assert.deepEqual([verified.details.diff.same,verified.details.diff.empty],[2,2]);
      console.log('checkpoint: new destination conflict blocked at field 2; clean review = 2 same, 2 empty');
      assert.equal(read('qq').edits,0);
      console.log('checkpoint: direct retry and wrong chat refused, read-only review verified both prior edits');
      task=send('resume',{resume_id});
    }
  }
  const result=await task;
  assert.equal(result.isError,false,result.details?.error);
  assert.deepEqual([result.details.filled,result.details.verified,result.details.recovered],batch?[2,4,0]:[2,2,1]);
  if(batch)assert.ok(result.details.resumed);
  check();
  await snapshot();
  await verify('azure');
  const retry=await relay();
  assert.equal(retry.details.filled,0);
  await event('qq','switch');
  const conflict=await relay();
  assert.equal(conflict.isError,true);
  assert.equal(conflict.details.mayHaveExecuted,false);
  assert.match(conflict.details.error,/会话或工作表/);
  for(const k of ['wps','qq']){
    for(const name of batch?['topic','place']:['first'])assert.equal(read(k)[name],read('wx')[name]);
    assert.equal(read(k).edits,batch?2:1);
  }
  check();
  if(env.DUET_LAB_OWNERS==='1'){
    const connect=async()=>{
      const ready=Promise.withResolvers();
      const client=new GatewayClient({url:origin.replace('http:','ws:'),token,deviceIdentity:null,
        clientName:'gateway-client',mode:'backend',role:'operator',scopes:['operator.read','operator.write'],
        onHelloOk:ready.resolve,onConnectError:ready.reject,requestTimeoutMs:8000});
      t.after(()=>client.stop());
      client.start();
      await ready.promise;
      return client;
    };
    const [a,b]=await Promise.all([connect(),connect()]);
    const take=c=>c.request('pinkie.live.control',{action:'take'});
    const release=c=>c.request('pinkie.live.control',{action:'release'});
    const record=c=>c.request('pinkie.live.input',{kind:'text',text:'fixture'});
    assert.equal((await take(a)).control.mine,true);
    assert.equal((await take(a)).control.mine,true);
    await assert.rejects(take(b),/正在接管/);
    await assert.rejects(record(b),/请先接管/);
    assert.ok(!existsSync(file('manual-record')));
    assert.ok((await record(a)).ok&&existsSync(file('manual-record')));
    await assert.rejects(release(b),/不在你手上/);
    a.stop();
    await sleep(2100);
    assert.equal((await b.request('pinkie.live.status',{})).control,null);
    await assert.rejects(record(b),/请先接管/);
    assert.equal((await take(b)).control.mine,true);
    assert.equal((await release(b)).control,null);
    await assert.rejects(record(b),/请先接管/);
    console.log('owners: duplicate take, other peer denied, disconnect expiry, new owner and explicit release verified, stub input only');
  }
  console.log(batch?'verified: resumed 2, total 4, replay 0, changed chat blocked, activation 0, sends 0':
    'verified: rebuild once, writes 2, replay 0, changed chat blocked, activation 0, sends 0');
}
