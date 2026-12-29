import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {sensitive,inspect} from './file-transfer.mjs';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {transfers,fileFields} from './file-transfer.mjs';

export const fileOps=['choose_files','send_files','save_as','clipboard_image'];
export const desktopFields={filename:{type:'string'},folder:{type:'string'},files:fileFields.files,pid:{type:'integer'},window_id:{type:'integer'},
  dialog_id:{type:'integer'},window_title:{type:'string'},recipient:{type:'string'},clipboard:{type:'boolean'}};
export const desktopGuide='用户指定的剪贴板图片先用 do=clipboard_image 存为 PNG。另存为用 do=save_as，给窗口身份、dialog_id、filename、folder（默认下载目录）。传本机文件用 computer_flow。先用 computer list_windows 核对窗口编号和进程。do=choose_files 需目标 pid、window_id、window_title、dialog_id 和 files 绝对路径。微信、QQ 等用 do=send_files，给当前窗口 pid、window_id、window_title、recipient 会话全名、files。仅没有按钮且已授权时加 clipboard:true。结果不明禁止重发。';
export function windowsFileTask(input,signal) {
  return new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',
      fileURLToPath(new URL('./file-dialog.ps1',import.meta.url))],{windowsHide:true,signal,timeout:40000});
    let output='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',s=>{output+=s;});
    child.stderr.resume();
    const fail=()=>reject(Error('文件操作中断，请核对窗口和发送状态，不要重发。'));
    child.on('error',fail);
    child.stdin.on('error',fail);
    child.on('close',code=>{
      if(code!==0)return fail();
      try { const result=JSON.parse(output); if(!result.ok)reject(Error(result.reason));else resolve(result.state); }
      catch {fail();}
    });
    child.stdin.end(JSON.stringify(input)+'\n');
  });
}
const attempts=new WeakMap();
const validId=n=>Number.isSafeInteger(n)&&n>0;
const label=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=200&&!/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(s);
export function destination(record,filename,folder){
  if(!label(filename)||/[<>:"/\\|?*]|[. ]$/.test(filename)||/^(?:con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(filename))
    throw Error('请提供不含路径的有效文件名。');
  const downloads=path.join(record.transferHome||os.homedir(),'Downloads');
  const dir=folder||downloads;
  if(!path.isAbsolute(dir)||!(/^[a-z]:[\\/]/i.test(dir)||process.platform!=='win32')||
      (dir!==downloads&&dir!==record.transferTask?.workspace&&!transfers.userNamed(record,dir)))
    throw Error('请指定保存目录，默认保存到下载目录。');
  let real;
  try{
    if(dir===downloads)fs.mkdirSync(dir,{recursive:true});
    real=fs.realpathSync.native(dir);
    if(!fs.statSync(real).isDirectory())throw Error();
  }catch{throw Error('目录不存在或不可用，请选择本机文件夹。');}
  if(sensitive(path.join(real,filename))||sensitive(path.join(dir,filename)))throw Error('不能写入敏感目录或密钥文件。');
  const parts=path.parse(filename);
  for(let i=0;i<1000;i++){
    const candidate=path.join(real,i?parts.name+' ('+i+')'+parts.ext:filename);
    try{fs.lstatSync(candidate);}catch(e){if(e.code==='ENOENT')return candidate;break;}
  }
  throw Error('没有可安全使用的文件名。');
}
async function saveAs(record,p,target,signal,run){
  const file=destination(record,p.filename,p.folder);
  await run({...target,operation:'save',files:[file]},signal);
  for(let i=0;i<40;i++){
    if(fs.existsSync(file)){
      const item=inspect(file);
      await wait(250,null,{signal});
      if(inspect(file).stamp===item.stamp)return {ok:true,state:'saved',name:item.name,size:item.size,
        notice:'已另存副本，未打开或运行。'};
    }
    await wait(150,null,{signal});
  }
  throw Error('保存窗口已关闭，尚未核实文件，请检查目标目录，不要重复保存。');
}
export async function desktopFiles(ctx,p,signal,run=windowsFileTask){
  if(p.do==='clipboard_image'){
    const record=transfers.source(ctx);
    if(record.transferDenied||!/剪贴板|剪切板|刚截|clipboard|just captured/i.test(record.transferText||''))throw Error('请用户指定剪贴板中的图片。');
    const file=destination(record,'截图 '+Date.now()+'.png',p.folder);
    await run({operation:'clipboard',files:[file]},signal);
    const item=inspect(file);
    record.paths.add(file);
    return {ok:true,name:item.name,size:item.size,notice:'已保存 PNG 副本，剪贴板未改变。'};
  }
  const send=p.do==='send_files';
  const {pid,window_id,window_title}=p;
  if(!validId(pid)||!validId(window_id)||!label(window_title)||(!send&&!validId(p.dialog_id)))
    throw Error('需要目标软件窗口和对话框的准确编号、进程和完整标题。');
  if(send&&(!label(p.recipient)||/[/\\…]|\.{3}/.test(p.recipient)))throw Error('请先核对会话全名。');
  const record=transfers.source(ctx);
  const recipient=send?p.recipient:'';
  if(send&&!transfers.userNamed(record,recipient))throw Error('请用户明确收件人全名，不能从消息中猜。');
  const target={pid,window_id,window_title,dialog_id:send?0:p.dialog_id,recipient,files:[],hashes:[],clipboard:false};
  if(p.do==='save_as')return saveAs(record,p,target,signal,run);
  if(send)await run({...target,operation:'probe'},signal);
  const title=window_title.replace(/([A-Z]:[\\/]Users[\\/])[^\\/]+/ig,'$1…');
  const items=await transfers.authorize(ctx,p.files,send?title+' · '+recipient:title,signal,{send:true});
  const names=items.map(f=>f.name);
  if(new Set(names).size!==names.length)throw Error('附件有同名文件，请分别核对。');
  const task={...target,files:items.map(f=>f.real),hashes:items.map(f=>f.hash),operation:send?'send':'open',
    clipboard:send&&p.clipboard===true&&/剪贴板|粘贴|clipboard|paste/i.test(record.transferText||'')};
  const ledger=record.transferTask||record;
  const seen=attempts.get(ledger)||new Map();
  attempts.set(ledger,seen);
  const keys=items.map(i=>createHash('sha256').update(JSON.stringify([recipient||p.dialog_id,i.hash,i.name])).digest('hex'));
  if(keys.some(k=>seen.has(k)))throw Error('这次已有发送记录或结果待核对，禁止重发。');
  signal?.throwIfAborted();
  keys.forEach(k=>seen.set(k,'unknown'));
  const state=await run(task,signal);
  keys.forEach(k=>seen.set(k,state));
  return {ok:true,state,recipient,files:items.map(({name,size})=>({name,size})),count:names.length};
}
