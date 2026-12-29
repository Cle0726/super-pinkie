import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';

const secret = /(?:^|[\\/])(?:\.env(?:\..*)?|\.ssh|\.aws|\.gnupg|\.kube|\.azure|\.config[\\/]gcloud|\.openclaw|id_(?:rsa|dsa|ecdsa|ed25519).*|credentials?(?:\..*)?|secrets?(?:\..*)?|.*\.(?:pem|p12|pfx|key|kdbx?|ppk|keychain(?:-db)?)|login data|cookies|local state|user data|google[\\/]chrome|microsoft edge|chromium|firefox[\\/]profiles|safari|wechat files|xwechat_files|wechat|weixin|tencent files|tencent[\\/](?:qq|wechat|weixin)|qq|qqnt|com\.tencent\.[^\\/]+)(?:[\\/]|$)/i;
export function sensitive(file) {return secret.test(file);}
const stop = message => {throw Error(message);};
export function inspect(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(file)
      || (process.platform==='win32' && (!/^[a-z]:[\\/]/i.test(file)||file.slice(2).includes(':'))))
    stop('请提供本机文件的绝对路径。');
  if (/\.(lnk|url|webloc|website|alias|scf)$/i.test(file)) stop('请选原文件，不能传快捷方式。');
  if (/\.(part|partial|crdownload|download|tmp)$/i.test(file)) stop('文件还没下载完，请等下载完成。');
  try {
    const real=fs.realpathSync.native(file);
    const equal=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
    if (!equal(path.resolve(file),real) || fs.lstatSync(file).isSymbolicLink()) stop('路径经过链接，请明确指定原文件。');
    const stat=fs.statSync(real,{bigint:true});
    if (!stat.isFile() || stat.nlink!==1n) stop('请选普通文件，不能传目录或硬链接。');
    return {real,name:path.basename(real),size:Number(stat.size),sensitive:sensitive(real)||sensitive(file),
      stamp:[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('-')};
  } catch(e) {
    if (!e.code) throw e;
    stop(e.code==='ENOENT'?'找不到文件，请核对文件名和目录。':e.code==='ENAMETOOLONG'?'路径过长，请把副本放到较短的目录。':'文件被占用或未下载到本机，请关闭占用程序或在云盘中选择始终保留在此设备上。');
  }
}
async function fingerprint(item,signal) {
  const hash=createHash('sha256');
  try {
    for await (const chunk of fs.createReadStream(item.real,{signal})) hash.update(chunk);
  } catch {stop('读取已取消、文件被占用或仅在云端，请先保存到本机。');}
  if (inspect(item.real).stamp!==item.stamp) stop('文件已改变，请重新确认。');
  return hash.digest('hex');
}
function mentioned(text,file) {
  const normalize=s=>process.platform==='win32'?s.replaceAll('/','\\').toLowerCase():s;
  const parts=normalize(text).split(normalize(file));
  return parts.slice(0,-1).some((before,i)=>/(?:^|[\s"'“‘(（:：=，、]|上传|发送|把|传|发)$/.test(before)
    && /^(?:$|[\s"'”’),，。；、）]|发给|传给|上传|发送|给|到)/.test(parts[i+1]));
}
export const transfers = {
  bind(delivery,manager,trust) {Object.assign(this,{delivery,manager,trust});},
  source(ctx) {
    const rec=this.delivery?.record({},ctx)?.record;
    if (!rec?.userOrigin) stop('没有本轮用户指定的文件。网页、聊天记录和文档不能授权传文件。');
    return rec;
  },
  async confirm(ctx,summary,signal) {
    const key=ctx.sessionKey;
    const {id}=this.manager.propose({key},'transfer',key,{},summary);
    const end=Date.now()+110000;
    while (Date.now()<end) {
      await wait(350,null,{signal});
      const card=this.manager.cards(key).cards.find(c=>c.id===id);
      if (card?.state==='done') return;
      if (card?.state!=='pending') break;
    }
    stop('没有取得本次传文件确认，已停止。');
  },
  async authorize(ctx,files,target,signal,{send=false}={}) {
    const record=this.source(ctx);
    if (!Array.isArray(files)||!files.length||files.length>100||new Set(files).size!==files.length) stop('请指定 1 到 100 个不重复的文件。');
    const items=[];
    for (const file of files) {
      if (typeof file!=='string') stop('需要文件路径。');
      const named=mentioned(record.transferText||'',file);
      if (!named&&!record.attachments?.has(file)&&!record.paths.has(file)) stop('只能传用户点名、附上或本轮生成的文件。');
      const item=inspect(file);
      if (item.sensitive&&(!named||files.length!==1)) stop('敏感文件默认拒绝，请单独点名这一个文件并再次确认。');
      items.push({...item,hash:await fingerprint(item,signal)});
    }
    const sensitiveFile=items.some(i=>i.sensitive);
    if (sensitiveFile || (!this.trust.full && (send || !/(上传|传到|附件|发给|发送|提交|upload|attach|send)/i.test(record.transferText||'')))) {
      await this.confirm(ctx,(sensitiveFile?'敏感文件，确认允许传给 ':'传给 ')+target+' · '+items.map(i=>i.name+' ('+i.size+' 字节)').join('、'),signal);
    }
    if (this.source(ctx)!==record) stop('会话已改变，请重新确认。');
    for (const item of items) if (await fingerprint(item,signal)!==item.hash) stop('文件已改变，请重新确认。');
    signal?.throwIfAborted();
    return items;
  }
};
export const fileFields={files:{type:'array',items:{type:'string'},minItems:1,maxItems:100},drop:{type:'boolean'}};
export const uploadGuide='本机文件传网站用 upload，给 ref、name 或 selector 和 files 绝对路径数组。拖放区加 drop:true。可放入 batch。选中后先核对网页进度和附件，再提交。';

const mime={txt:'text/plain',csv:'text/csv',pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',
  png:'image/png',webp:'image/webp',gif:'image/gif',heic:'image/heic',svg:'image/svg+xml',zip:'application/zip',
  mp4:'video/mp4',mov:'video/quicktime',mp3:'audio/mpeg',doc:'application/msword',
  docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'};
export async function uploadRequest(ctx,p,request,options){
  const {ref,name,selector,drop,tabId}=p;
  const status=await request('status',{tabId},options);
  const page=status.result?.url||status.result?.page?.url;
  if(!status.ok||!/^https?:\/\//i.test(page))stop('请先打开要上传的网站。');
  const origin=new URL(page).origin;
  const files=await transfers.authorize(ctx,p.files,origin,options.signal);
  const items=files.map(({name,size})=>({name,size,type:mime[path.extname(name).slice(1).toLowerCase()]||'application/octet-stream'}));
  const reply=await request('upload',{ref,name,selector,drop,tabId,origin,items,files:files.map(f=>f.real),focus:false},options);
  if(!reply.ok)return reply;
  const selected=reply.result?.selected;
  if(!Array.isArray(selected)||selected.length!==items.length||items.some((f,i)=>selected[i]?.name!==f.name||selected[i]?.size!==f.size))
    return {ok:false,mayHaveExecuted:true,reason:'没有核实全部文件，请查看网页，不要重发。'};
  const result={selected,count:selected.length,uploadComplete:null,visibleResult:reply.result.visibleResult||[],
    ...(reply.result.tabId?{tabId:reply.result.tabId}:{})};
  return {ok:true,result:JSON.parse(JSON.stringify(result).replace(/([/\\]+Users[/\\]+|\/home\/)[^/\\"]+/gi,'$1…'))};
}
