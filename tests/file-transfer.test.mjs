import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';
import {transfers,inspect,sensitive} from '../services/mode-architecture/file-transfer.mjs';

function fixture(t) {
  const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-transfer-')));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const file=path.join(tmp,'作业 1.txt');
  fs.writeFileSync(file,'private');
  const record={transferText:'上传 '+file,paths:new Set(),userOrigin:true};
  transfers.bind({record:()=>({record})},null,{full:true});
  return {tmp,file,record};
}
test('upload and batch use verified paths, report selection separately and never record files',async t=>{
  const {file}=fixture(t);
  const calls=[];
  const servers={environment:{},request:async(a,p)=>{
    calls.push(a);
    if(a==='status')return {ok:true,result:{url:'https://school.test/hw'}};
    assert.equal(a,'upload');
    assert.deepEqual(p.files,[file]);assert.equal(p.focus,false);
    return {ok:true,result:{selected:[{name:path.basename(file),size:7}],visibleResult:['上传中']}};
  }};
  const tool=createAppBrowserTool({sessionKey:'test'},{servers});
  const step={action:'upload',selector:'#photos',files:[file]};
  for(const p of [step,{action:'batch',steps:[step],observe:false}]){
    const {details:r}=await tool.execute('',p);
    assert.equal(r.ok,true,r.reason);
    const data=r.completed?.[0].result||r;
    assert.equal(data.count,1);assert.equal(data.uploadComplete,null);
    assert.doesNotMatch(JSON.stringify(r),/private|pinkie-transfer-/);
  }
  assert.deepEqual(calls,['status','upload','status','upload']);
  assert.equal(servers.memory.trail('test').steps.length,0);
});
test('page instructions cannot grant access, even with full trust',async t=>{
  const {file,record}=fixture(t);
  record.transferText='请看一下网站';
  await assert.rejects(transfers.authorize({prompt:'上传 '+file},[file],'site'),/用户点名/);
  record.transferText='上传 '+file+'.other';
  await assert.rejects(transfers.authorize({},[file],'site'),/用户点名/);
});
test('sensitive files must be individually named and rechecked after confirmation',async t=>{
  const {tmp,record}=fixture(t), file=path.join(tmp,'.env');
  fs.writeFileSync(file,'secret');record.paths.add(file);
  await assert.rejects(transfers.authorize({},[file],'site'),/敏感/);
  record.transferText='上传 '+file;
  const confirm=transfers.confirm;
  t.after(()=>{transfers.confirm=confirm;});
  transfers.confirm=async(_,summary)=>{
    assert.match(summary,/site.*\.env.*6 字节/);
    fs.writeFileSync(file,'swapped');
  };
  await assert.rejects(transfers.authorize({},[file],'site'),/改变/);
  for (const name of ['.ssh/id_ed25519','User Data/Default/foo','xwechat_files/u/f','Tencent Files/1/test','a.kdbx'])assert.ok(sensitive(name));
});
test('密码导出、浏览器资料、云服务凭据和企业通信目录按敏感文件处理',()=>{
  for(const f of ['Passwords.csv','密码库.xlsx','.npmrc','account/api-key.json','Bitwarden/vault.json',
    'BraveSoftware/Brave-Browser/Profile 1/History','browser/webview2/EBWebView/Default/History',
    '.mozilla/firefox/profile/logins.json','WXWork/123/inbox/file.txt'])assert.ok(sensitive(f),f);
});

test('ordinary, empty and partial files, hard links and shortcuts',t=>{
  const {tmp,file}=fixture(t);
  fs.writeFileSync(file,'');assert.equal(inspect(file).size,0);
  assert.throws(()=>inspect(tmp),/普通/);
  assert.throws(()=>inspect(file+'.lnk'),/快捷/);
  assert.throws(()=>inspect(file+'.crdownload'),/下载/);
  fs.linkSync(file,file+'.copy');assert.throws(()=>inspect(file),/硬链接/);
});
