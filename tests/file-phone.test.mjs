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
