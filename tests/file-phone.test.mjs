import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {SessionManager} from '../services/mode-architecture/session-manage.mjs';
import {withApprovals} from '../services/mode-architecture/phone-work.mjs';
import {transfers} from '../services/mode-architecture/file-transfer.mjs';

function setup(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'phone-file-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const manager=new SessionManager({}, {root,stateRoot:root,titles:{access:{}},search:{}});
  const cards=withApprovals({list:()=>({cards:[]})},async()=>[],manager);
  const file=path.join(root,'中文 报告.pdf');
  fs.writeFileSync(file,'sample');
  const record={transferText:'把 '+file+' 发给赵小明',paths:new Set(),userOrigin:true};
  transfers.bind({record:()=>({record})},manager,{full:false});
  return {file,manager,cards};
}
test('手机沿用同一张确认卡，所有模式只批准一次，不能替换内容或会话',async t=>{
  const {file,manager,cards}=setup(t);
  for(const mode of ['main','project','learning','thinking','unrestricted','metre']){
    const key='agent:'+mode+':test';
    manager.propose({key},'archive','agent:main:other',{},'unrelated');
    const pending=new Promise(resolve=>{manager.onCard=(_,card)=>resolve(card);});
    const auth=transfers.authorize({sessionKey:key},[file],'聊天 · 赵小明',undefined,{send:true});
    const card=await pending;
    const {cards:list}=await cards.list();
    assert.equal(list.length,1);
    const [view]=list;
    assert.equal(view.id,'file:'+card.id);
    assert.equal(view.session,key);
    assert.match(view.body,/赵小明.*中文 报告.pdf.*6 字节/);
    assert.doesNotMatch(view.body,/phone-file-|sample/);
    await assert.rejects(cards.decide({id:view.id,decision:'approve',body:'改名'}),/失效/);
    await cards.decide({id:view.id,decision:'approve'});
    assert.equal((await auth)[0].real,file);
    await assert.rejects(cards.decide({id:view.id,decision:'approve'}),/失效/);
  }
});
test('手机拒绝、确认后换文件都不能传，过期卡不能再点',async t=>{
  const {file,manager,cards}=setup(t);
  const key='agent:main:phone';
  for(const decision of ['reject','approve']){
    const pending=new Promise(resolve=>{manager.onCard=(_,card)=>resolve(card);});
    const auth=transfers.authorize({sessionKey:key},[file],'网站',undefined,{send:true});
    const {id}=await pending;
    await cards.decide({id:'file:'+id,decision});
    if(decision==='approve')fs.writeFileSync(file,'new content');
    await assert.rejects(auth,decision==='approve'?/改变/:/确认/);
  }
  const {id}=manager.propose({key},'transfer',key,{},'待确认');
  manager.now=()=>Date.now()+120000;
  await assert.rejects(cards.decide({id:'file:'+id,decision:'approve'}),/失效/);
});

test('手机专用会话可用附件，空正文不能被后来的工具文字覆盖',async t=>{
  const {FileDeliveryTracker}=await import('../services/mode-architecture/file-delivery.mjs');
  const {file,manager}=setup(t);
  const home=path.dirname(file),sessionKey='agent:phone:pinkie-phone';
  const ctx={sessionKey,agentId:'phone',sessionId:'mobile',runId:'r',workspaceDir:home};
  const turns=new Map([[sessionKey,{startedAt:Date.now(),runId:'r'}]]);
  const tracker=new FileDeliveryTracker({homeDirectory:home,supervisor:{turns,boundContext:()=>({ctx,sessionKey})}});
  transfers.bind(tracker,manager,{full:true});
  tracker.noteTurn({attachments:[{path:file}]},ctx);
  const extra=path.join(home,'未授权资料.pdf');
  fs.writeFileSync(extra,'unrelated');
  tracker.noteTurn({prompt:'上传 '+extra},ctx);
  assert.equal((await transfers.authorize(ctx,[file],'site'))[0].real,file);
  await assert.rejects(transfers.authorize(ctx,[extra],'site'),/用户点名/);
  assert.equal(tracker.record({},ctx),null);
});

test('电脑和手机六模式会把文件任务引到对应工具，QQ 邮箱与 QQ 聊天分开',async()=>{
  const {deskHintBlock}=await import('../services/mode-architecture/desk.mjs');
  const {phonePlaybookBlock}=await import('../services/mode-architecture/phone-playbooks.mjs');
  for(const mode of ['chat','project','learning','thinking','none','metre']){
    const opts={platform:'win32',mode,isPhone:true,store:{list:()=>[]}};
    for(const hint of [deskHintBlock,phonePlaybookBlock]){
      assert.match(hint('把电脑桌面的报告.pdf发给小吴',opts),/send_files/);
      assert.match(hint('用微信发文件给小吴',opts),/send_files/);
      assert.match(hint('用微信发文件给小吴，发送合同附件',opts),/send_files/);
      assert.match(hint('把QQ里收到的合同保存下来',opts),/save_attachment/);
      assert.match(hint('把这个文件传到网站',opts),/app_browser upload/);
      assert.match(hint('用QQ邮箱发送附件',opts),/submit_files/);
      assert.match(hint('在网页下载回执',opts),/app_browser download/);
      assert.doesNotMatch(hint('不要上传这个文件',opts),/submit_files|send_files/);
      const mac={...opts,platform:'darwin'};
      assert.match(hint('把这个文件传到网站',mac),/app_browser upload/);
      assert.doesNotMatch(hint('用微信发文件给小吴',mac),/send_files/);
    }
  }
});
