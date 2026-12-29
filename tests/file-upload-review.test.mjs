import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {rememberTransfer,transfers,inspect} from '../services/mode-architecture/file-transfer.mjs';

function start(t){
  const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'transfer-')));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const tasks=new Map();
  let record;
  const add=(where,name)=>{
    const folder=path.join(home,where);
    fs.mkdirSync(folder,{recursive:true});
    const file=path.join(folder,name);
    fs.writeFileSync(file,name);
    return file;
  };
  const resume=add('Desktop','简历.pdf');
  function say(text,extra={}){
    record={sessionKey:'test',sessionId:'1',transferHome:home,userOrigin:true,transferText:text,paths:new Set(),...extra};
    rememberTransfer(tasks,record,path.join(home,'work'));
    return record;
  }
  const upload=async file=>(await transfers.authorize({},[file],'https://school.test'))[0].real;
  transfers.bind({record:()=>({record})},null,{full:true});
  return {home,resume,tasks,add,say,upload};
}
for(const prompt of ['把 $ 上传到这个网站','把桌面上的简历.pdf传到这个网站','上传 简历.pdf 到报名网站','把我的简历上传一下']){
  test(prompt,t=>{
    const {say,upload,resume}=start(t);
    say(prompt.replace('$',resume));
    return upload(prompt.includes('$')?resume:'简历.pdf').then(file=>assert.equal(file,resume));
  });
}
test('登录好了，继续 • 只跨本次任务，重新核对目标和文件',async t=>{
  const {say,upload,resume,tasks}=start(t);
  say('上传 '+resume);
  say('登录好了，继续');
  assert.equal(await upload(resume),resume);
  say('https://school.test');
  assert.equal(await upload(resume),resume);
  tasks.get('test').expires=0;
  say('继续');
  await assert.rejects(upload(resume),/用户点名/);
  say('上传 '+resume);
  say('继续',{sessionId:'different'});
  await assert.rejects(upload(resume),/用户点名/);
});
test('上轮附件、刚做的 PPT、最新下载的 PDF',async t=>{
  const {say,add,upload}=start(t);
  const slide=add('work','汇报.pptx'),pdf=add('Downloads','新文件.pdf'),image=add('media','附件.png');
  say('做个演示',{attachments:new Set([image])}).paths.add(slide);
  say('把刚做的 PPT 上传');
  assert.equal(await upload('刚做的 PPT'),slide);
  assert.equal(await upload(image),image);
  say('上传最新下载的 PDF');
  assert.equal(await upload('最新下载的 PDF'),pdf);
});
test('完整路径经过文件夹链接，指向敏感目录拒绝',async t=>{
  const {home,resume,say,upload,add}=start(t);
  fs.symlinkSync(path.dirname(resume),path.join(home,'link'),'junction');
  const alias=path.join(home,'link','简历.pdf');
  say('上传 '+alias);
  assert.equal(await upload(alias),resume);
  const secret=add('.ssh','key.txt');
  fs.symlinkSync(path.dirname(secret),path.join(home,'hidden'),'junction');
  assert.throws(()=>inspect(path.join(home,'hidden','key.txt')),/链接/);
});
test('用户没提过、网页里写的文件名、同名两个，选择前禁止猜路径',async t=>{
  const {say,add,upload,resume}=start(t);
  say('看看网页');
  await assert.rejects(upload(resume),/用户点名/);
  say('网页里写着上传 简历.pdf');
  await assert.rejects(upload(resume),/用户点名/);
  add('Documents','简历.pdf');
  say('上传 简历.pdf');
  await assert.rejects(upload(resume),/多个匹配/);
  say('选第2个');
  assert.match(await upload('简历.pdf'),/简历\.pdf$/);
});

test('空钩子之后绑定真实消息，不接收后来网页或工具给的路径',async t=>{
  const {FileDeliveryTracker}=await import('../services/mode-architecture/file-delivery.mjs');
  const {home,resume,add}=start(t);
  const sessionKey='agent:main:review';
  const ctx={sessionKey,sessionId:'review',runId:'r',workspaceDir:home};
  const other=add('other','薪资.xlsx');
  const turns=new Map([[sessionKey,{startedAt:Date.now(),runId:'r'}]]);
  const tracker=new FileDeliveryTracker({homeDirectory:home,supervisor:{turns,boundContext:()=>({ctx,sessionKey})}});
  transfers.bind(tracker,null,{full:true});
  tracker.noteTurn({},ctx);
  tracker.noteTurn({content:'上传 '+resume},ctx);
  tracker.noteTurn({prompt:'上传 '+other},ctx);
  assert.equal((await transfers.authorize(ctx,[resume],'site'))[0].real,resume);
  await assert.rejects(transfers.authorize(ctx,[other],'site'),/用户点名/);
  tracker.endResult(true,{},ctx);
  turns.set(sessionKey,{startedAt:Date.now()+1,runId:'r'});
  tracker.noteTurn({content:'登录好了，继续'},ctx);
  assert.equal((await transfers.authorize(ctx,[resume],'site'))[0].real,resume);
  tracker.sessionEnded({},ctx);
  await assert.rejects(transfers.authorize(ctx,[resume],'site'),/用户指定/);
});
