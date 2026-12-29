import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {sensitive,inspect,taskOutput,cancelled} from './file-transfer.mjs';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {transfers,fileFields,rememberSaved} from './file-transfer.mjs';

export const fileOps=['choose_files','send_files','save_as','save_attachment','clipboard_image','prepare_files'];
export const desktopFields={format:{type:'string',enum:['jpg','zip','pdf']},width:{type:'integer'},height:{type:'integer'},
  maxBytes:{type:'integer',minimum:1},filename:{type:'string'},folder:{type:'string'},files:fileFields.files,pid:{type:'integer'},window_id:{type:'integer'},
  dialog_id:{type:'integer'},window_title:{type:'string'},recipient:{type:'string'},clipboard:{type:'boolean'}};
export const desktopGuide='压缩或转换副本用 do=prepare_files，给 files、format=zip/jpg/pdf、maxBytes。报名照设 width、height，按中心裁切。用户指定的剪贴板图片先用 do=clipboard_image 存为 PNG。收到的附件用 do=save_attachment，给会话全名 recipient 和原文件名 filename。另存为用 do=save_as，给窗口身份、dialog_id、filename、folder（默认下载目录）。传本机文件用 computer_flow。先用 computer list_windows 核对窗口编号和进程。do=choose_files 需目标 pid、window_id、window_title、dialog_id 和 files 绝对路径。微信、QQ 等用 do=send_files，给当前窗口 pid、window_id、window_title、recipient 会话全名、files。仅没有按钮且已授权时加 clipboard:true。结果不明禁止重发。';
export function fileTaskHint(prompt,platform){
  const text=String(prompt||'');
  if(cancelled(text)||/只看|先看|仅检查|不要操作|怎么|如何|能不能|能否|只读|检查是否|只核对|只查|how (?:can|do)/i.test(text))return '';
  const item=/文件|附件|作业|照片|图片|截图|证件|简历|视频|报告|作品|(?:^|\b)(?:pdf|pptx?|docx?|xlsx?|zip|png|jpe?g|csv|mp4|file|photo|attachment)\b/i;
  const send=/发给|发到|发送|转发|交给|传给|发一下|发.{0,8}给|send\b|forward\b/i;
  const web=/上传|传上去|传到.{0,14}(?:网页|网站|邮箱|网盘)|upload\b|attach\b/i;
  const chat=/(?:微信|企业微信|钉钉|飞书|telegram|wechat|qq(?!\s*(?:邮箱|邮件|mail)))/i;
  if(platform==='win32'&&/(?:另存为|save as|(?:微信|qq|钉钉).{0,16}(?:收到|发来).{0,16}(?:保存|存到|另存))/i.test(text))
    return '【保存文件】computer_flow 用 save_as 核对保存窗口。聊天附件用 save_attachment 核对会话和文件名。同名另存。';
  if(platform==='win32'&&/(?:打开|选择)文件(?:框|窗口|对话框)|文件选择窗口/.test(text))
    return '【选择文件】computer_flow 用 choose_files，先核对软件窗口、进程和对话框编号。';
  if(platform==='win32'&&item.test(text)&&send.test(text)&&
      (chat.test(text)||!web.test(text)&&!/邮箱|邮件|网站|网页|网盘|mail/i.test(text)))
    return '【发文件】computer_flow 用 send_files。先核对会话全名、文件名和大小，按授权设置发送。回读消息，状态不明不重发。';
  if(web.test(text)||item.test(text)&&send.test(text)&&/邮箱|邮件|网页|mail/i.test(text))
    return '【网页附件】用 app_browser upload 选择用户指定的文件。upload_status 核对进度、附件和收件人。完成后按授权用 submit_files 提交一次。';
  if(/(?:从|在).{0,20}(?:网站|网页|网盘|浏览器).{0,20}下载|下载.{0,20}(?:附件|文件|回执|报告)/.test(text))
    return '【下载文件】用 app_browser download。查完成状态、文件名和大小。只保存，不运行。';
  return '';
}
export function windowsFileTask(input,signal) {
  return new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',
      fileURLToPath(new URL(input.operation==='copy'?'./file-copy.ps1':'./file-dialog.ps1',import.meta.url))],{windowsHide:true,signal,timeout:40000});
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
  if((sensitive(path.join(real,filename))||sensitive(path.join(dir,filename)))&&
      !taskOutput(record,path.join(dir,filename),path.join(real,filename)))throw Error('不能写入敏感目录或密钥文件。');
  const parts=path.parse(filename);
  for(let i=0;i<1000;i++){
    const candidate=path.join(real,i?parts.name+' ('+i+')'+parts.ext:filename);
    try{fs.lstatSync(candidate);}catch(e){if(e.code==='ENOENT')return candidate;break;}
  }
  throw Error('没有可安全使用的文件名。');
}
async function saveAs(record,p,target,signal,run){
  const file=destination(record,p.filename,p.folder);
  await run({...target,operation:p.do==='save_attachment'?'receive':'save',entry:p.filename,files:[file]},signal);
  for(let i=0;i<40;i++){
    if(fs.existsSync(file)){
      const item=inspect(file);
      await wait(250,null,{signal});
      if(inspect(file).stamp===item.stamp){
        rememberSaved(record,file,item.size);
        return {ok:true,state:'saved',name:item.name,size:item.size,notice:'已另存副本，未打开或运行。'};
      }
    }
    await wait(150,null,{signal});
  }
  throw Error('保存窗口已关闭，尚未核实文件，请检查目标目录，不要重复保存。');
}
export async function desktopFiles(ctx,p,signal,run=windowsFileTask){
  if(p.do==='prepare_files'){
    const {format,width,height,maxBytes}=p;
    const record=transfers.source(ctx);
    if(!['jpg','zip','pdf'].includes(format)||!Array.isArray(p.files)||format!=='zip'&&p.files.length!==1)
      throw Error('请给出 JPG、ZIP 或 PDF 副本格式；图片和文档每次选一个。');
    if((width!=null||height!=null)&&(format!=='jpg'||![width,height].every(n=>validId(n)&&n<=8192)))
      throw Error('图片宽高请同时给出，范围 1 到 8192 像素。');
    if(maxBytes!=null&&!validId(maxBytes))throw Error('大小上限需要正整数字节。');
    const items=await transfers.authorize(ctx,p.files,'本机副本',signal,{local:true});
    if(new Set(items.map(i=>i.name.toLowerCase())).size!==items.length)throw Error('压缩包内文件重名，请先分别改名。');
    if(items.some(i=>i.sensitive))throw Error('不自动转换敏感文件。');
    if(format==='pdf'&&!/\.(?:docx|xlsx|pptx)$/i.test(items[0].name))throw Error('转 PDF 只接受 DOCX、XLSX、PPTX。');
    if(format==='jpg'&&!/\.(?:heic|heif|jpg|jpeg|png|bmp|webp)$/i.test(items[0].name))throw Error('请选择可解码的照片，建议 PNG 或 JPG。');
    const output=destination(record,path.parse(items[0].name).name+'-副本.'+format,p.folder);
    await run({operation:'copy',files:items.map(i=>i.real),hashes:items.map(i=>i.hash),output,format,width,height,maxBytes},signal);
    const item=inspect(output);
    if(maxBytes&&item.size>maxBytes)throw Error('副本仍超出限制，未上传。');
    record.paths.add(output);
    return {ok:true,name:item.name,size:item.size,width,height,notice:'原件已保留。请向用户说明改用了副本，上传时选这个新文件名。'};
  }
  if(p.do==='clipboard_image'){
    const record=transfers.source(ctx);
    if(record.transferDenied||record.transferTask?.revoked||!['剪贴板','剪切板','刚截','clipboard','just captured'].some(word=>transfers.userNamed(record,word)))throw Error('请用户指定剪贴板中的图片。');
    const file=destination(record,'截图 '+Date.now()+'.png',p.folder);
    await run({operation:'clipboard',files:[file]},signal);
    const item=inspect(file);
    record.paths.add(file);
    return {ok:true,name:item.name,size:item.size,notice:'已保存 PNG 副本，剪贴板未改变。'};
  }
  const send=p.do==='send_files',receive=p.do==='save_attachment',chat=send||receive;
  const {pid,window_id,window_title}=p;
  if(!validId(pid)||!validId(window_id)||!label(window_title)||(!chat&&!validId(p.dialog_id)))
    throw Error('需要目标软件窗口和对话框的准确编号、进程和完整标题。');
  if(chat&&(!label(p.recipient)||/[/\\…]|\.{3}/.test(p.recipient)))throw Error('请先核对会话全名。');
  const record=transfers.source(ctx);
  const recipient=chat?p.recipient:'';
  if(chat&&!transfers.userNamed(record,recipient))throw Error('请用户明确收件人全名，不能从消息中猜。');
  const target={pid,window_id,window_title,dialog_id:chat?0:p.dialog_id,recipient,files:[],hashes:[],clipboard:false};
  if(receive&&!transfers.userNamed(record,p.filename))throw Error('请用户明确要保存的附件名。');
  if(receive||p.do==='save_as')return saveAs(record,p,target,signal,run);
  if(send)await run({...target,operation:'probe'},signal);
  const title=window_title.replace(/([A-Z]:[\\/]Users[\\/])[^\\/]+/ig,'$1…');
  const items=await transfers.authorize(ctx,p.files,send?title+' · '+recipient:title,signal,{send:true});
  const names=items.map(f=>f.name);
  if(new Set(names).size!==names.length)throw Error('附件有同名文件，请分别核对。');
  const task={...target,files:items.map(f=>f.real),hashes:items.map(f=>f.hash),operation:send?'send':'open',
    clipboard:send&&p.clipboard===true&&['剪贴板','粘贴','clipboard','paste'].some(word=>transfers.userNamed(record,word))};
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
