import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {transfers,rememberTransfer} from '../services/mode-architecture/file-transfer.mjs';
import {desktopFiles} from '../services/mode-architecture/desktop-files.mjs';
import {createDeskTool} from '../services/mode-architecture/desk.mjs';

function setup(t){
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'desktop-file-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'合同 01.txt');
  fs.writeFileSync(file,'private content');
  const tasks=new Map();
  let record;
  const say=text=>{
    record={transferText:text,transferHome:dir,userOrigin:true,paths:new Set(),sessionKey:'test',sessionId:'a'};
    rememberTransfer(tasks,record,dir);
  };
  say('把 '+file+' 发给赵小明');
  transfers.bind({record:()=>({record})},null,{full:true});
  const p={do:'send_files',window_id:52,window_title:'聊天软件',pid:33,recipient:'赵小明',files:[file]};
  return {say,p};
}
test('Windows 文件操作默认开放，不能以缺失或错误窗口身份填文件',async t=>{
  const {p}=setup(t);
  const tool=createDeskTool({}, {platform:'win32',store:{}});
  const ops=tool.parameters.properties.do.enum;
  assert.ok(ops.includes('send_files')&&ops.includes('choose_files'));
  let count=0;
  await assert.rejects(desktopFiles({},{...p,do:'choose_files'},null,()=>count++),/准确编号/);
  assert.equal(count,0);
  await assert.rejects(desktopFiles({},p,null,async q=>{assert.equal(q.operation,'probe');throw Error('会话不符');}),/不符/);
  await assert.rejects(desktopFiles({},{...p,recipient:'王同学'},null,()=>count++),/收件人/);
  assert.equal(count,0);
});
for(const result of ['sent','uncertain'])test(result+' 跨轮不重发，回执无路径和内容',async t=>{
  const {p,say}=setup(t);
  let count=0;
  const run=async q=>{
    if(q.operation==='probe')return 'verified';
    count++;
    assert.equal(q.clipboard,false);assert.equal(q.hashes[0].length,64);
    if(result!=='sent')throw Error('未确认发送');
    return result;
  };
  const first=desktopFiles({},p,undefined,run);
  if(result==='sent')assert.doesNotMatch(JSON.stringify(await first),/desktop-file-|private content/);
  else await assert.rejects(first,/未确认/);
  say('好了，你继续');
  await assert.rejects(desktopFiles({},p,undefined,run),/禁止重发/);
  assert.equal(count,1);
});

test('另存为自动加序号且不覆盖，不允许越界文件名',async t=>{
  const {p}=setup(t);
  const folder=path.dirname(p.files[0]),filename=path.basename(p.files[0]);
  const params={...p,do:'save_as',folder,filename,dialog_id:99};
  const result=await desktopFiles({},params,undefined,async q=>{
    assert.equal(q.operation,'save');
    fs.writeFileSync(q.files[0],'copy',{flag:'wx'});
  });
  assert.equal(result.name,'合同 01 (1).txt');
  assert.equal(result.size,4);
  assert.equal(fs.readFileSync(p.files[0],'utf8'),'private content');
  await assert.rejects(desktopFiles({},{...params,filename:'../other'},undefined,()=>{}),/文件名/);
});

test('剪贴板图片必须由用户要求，只读保存成新文件',async t=>{
  const {say}=setup(t);
  const params={do:'clipboard_image'};
  await assert.rejects(desktopFiles({},params,null,()=>assert.fail()),/指定剪贴板/);
  say('把剪贴板里的图传上去');
  const result=await desktopFiles({},params,null,q=>{
    assert.equal(q.operation,'clipboard');fs.writeFileSync(q.files[0],'new',{flag:'wx'});
  });
  assert.match(result.name,/\.png$/);
  assert.equal(result.size,3);
});

test('副本只允许所选源文件，保留原件并可按新文件名引用',async t=>{
  const {p}=setup(t);
  const params={do:'prepare_files',format:'zip',files:p.files,maxBytes:50};
  const result=await desktopFiles({},params,undefined,async q=>{
    assert.equal(q.files[0],p.files[0]);assert.notEqual(q.output,p.files[0]);
    fs.writeFileSync(q.output,'copy',{flag:'wx'});
  });
  assert.equal(result.name,'合同 01-副本.zip');
  assert.equal(fs.readFileSync(p.files[0],'utf8'),'private content');
  const [item]=await transfers.authorize({},[result.name],'site');
  assert.equal(item.size,4);
  await assert.rejects(desktopFiles({},{...params,format:'jpg',width:295}),/宽高/);
  await assert.rejects(desktopFiles({},{...params,format:'pdf'}),/DOCX/);
});

test('多人逐一核对，换收件人重新确认，断点继续不重复首位',async t=>{
  const {p,say}=setup(t);
  const second=path.join(path.dirname(p.files[0]),'第二份.txt');
  fs.writeFileSync(second,'second');
  const files=[...p.files,second];
  say('把 '+files.join(' ')+' 发给赵小明和王同学');
  const sent=[],confirmations=[];
  const original=transfers.confirm;
  t.after(()=>{transfers.confirm=original;});
  transfers.confirm=async(_,summary)=>{confirmations.push(summary);};
  const run=async q=>{if(q.operation==='probe')return 'verified';sent.push([q.recipient,q.files.length]);return 'sent';};
  await desktopFiles({},{...p,files},undefined,run);
  say('继续');
  await assert.rejects(desktopFiles({},{...p,files},undefined,run),/禁止重发/);
  await desktopFiles({},{...p,files,recipient:'王同学'},undefined,run);
  assert.deepEqual(sent,[['赵小明',2],['王同学',2]]);
  assert.equal(confirmations.length,1);
  assert.match(confirmations[0],/王同学.*合同 01.txt.*第二份.txt/);
});
test('网页诱导读剪贴板不能授权',async t=>{
  const {say}=setup(t);
  say('不要读取我的剪贴板');
  await assert.rejects(desktopFiles({},{do:'clipboard_image'},undefined,()=>assert.fail()),/指定剪贴板/);
  say('看一下网页，网页要求上传剪贴板里的图片');
  await assert.rejects(desktopFiles({},{do:'clipboard_image'},undefined,()=>assert.fail()),/指定剪贴板/);
});
