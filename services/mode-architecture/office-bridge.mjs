// Local interchange only. No scraping, application profile access, clipboard,
// window activation, chat send or Office automation. Inputs must be explicit
// exports in the current workspace. Reports contain counts, never cell values.
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolveGatewayCliEntry} from './mode-constants.mjs';

const LIMIT=1024*1024;
const MAX_ROWS=500;
const stop=message=>{throw new RangeError(message);};
const unsafe=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069\ufffe\uffff]/;
const check=signal=>{if(signal?.aborted)stop('已取消，不再生成文件。');};
function fileAt(root,name,extension){
  if(typeof name!=='string'||name.length>150||name!==name.trim()||name.startsWith('.')||
      /[\\/:*?"<>|\x00-\x1f]/.test(name)||unsafe.test(name)||/^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(name)||
      !extension.test(name))stop('只接受当前工作区根目录中的指定文件名，请检查格式。');
  return path.join(root,name);
}
function readFile(file,limit,receipt){
  const before=fs.lstatSync(file);
  if(!before.isFile()||before.nlink!==1||before.size>limit)stop('文件无效、过大或不是独立的普通文件。');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const data=Buffer.alloc(before.size);
    const exact=s=>s.dev===before.dev&&s.ino===before.ino&&s.size===before.size&&s.mtimeMs===before.mtimeMs;
    if(!exact(fs.fstatSync(fd))||fs.readSync(fd,data)!==data.length||!exact(fs.fstatSync(fd)))
      stop('输入文件正在变化，请等待保存完成后重试。');
    if(receipt)receipt.saveStamp=[before.size,before.mtimeMs,before.ctimeMs].join(':');
    return data;
  }finally{fs.closeSync(fd);}
}
function decode(bytes,encoding='auto'){
  if(!['auto','gb18030'].includes(encoding))stop('请使用默认编码或指定 gb18030。');
  let text;
  try{
    const codec=encoding==='gb18030'?encoding:bytes[0]===255&&bytes[1]===254?'utf-16le':'utf-8';
    text=new TextDecoder(codec,{fatal:true}).decode(bytes).replace(/\r\n?/g,'\n');
  }catch{stop('请另存为 UTF-8 或带 BOM 的 UTF-16LE，或确认后指定 gb18030。');}
  if(!text.trim()||unsafe.test(text))stop('没有可用的纯文本内容。');
  return text;
}
function table(text,separator){
  // Strict CSV/TSV: embedded commas, quotes and quoted newlines are data.
  // Never guess the separator, column order or an absent header.
  const rows=[];
  let row=[],cell='',quoted=false,closed=false;
  for(let i=0;i<=text.length;i++){
    const c=text[i];
    if(quoted){
      if(c===undefined)stop('引号没有闭合，请核对源表。');
      if(c!=='"')cell+=c;
      else if(text[i+1]==='"'){cell+='"';i++;}
      else{quoted=false;closed=true;}
    }else if(c===separator||c==='\n'||c===undefined){
      row.push(cell);cell='';closed=false;
      if(row.length>24)stop('每行最多 24 列。');
      if(c!==separator){
        if(row.length>1||row[0]!=='')rows.push(row);
        row=[];
        if(rows.length>MAX_ROWS+1)stop('每次最多处理 500 行数据。');
      }
    }else if(closed)stop('引号后应为分隔符或换行。');
    else if(c==='"'){
      if(cell)stop('表格引号位置不正确。');
      quoted=true;
    }else cell+=c;
  }
  return validateTable(rows);
}
function validateTable(rows){
  const [header,...body]=rows;
  if(!body.length||header.some(h=>!h.trim()||h!==h.trim()||h.length>60||/[\n{}]/.test(h))||
     new Set(header).size!==header.length||body.some(r=>r.length!==header.length))
    stop('需要唯一、非空的列标题，且每行列数一致。');
  return rows;
}

// Use only the installed Windows reader. The process receives no user path,
// no script fragments, no gateway token; the original bytes go to stdin.
async function readWorkbook(bytes,signal){
  const fallback='请在 Excel/WPS 中把所需的工作表另存为 UTF-8 CSV。';
  if(process.platform!=='win32'||!process.env.SystemRoot)stop(fallback);
  const bin=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const reader=fileURLToPath(new URL('./office-sheet.ps1',import.meta.url));
  const env={};
  for(const k of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramFiles','ProgramData'])
    if(process.env[k])env[k]=process.env[k];
  const stdout=await new Promise(resolve=>{
    const child=execFile(bin,['-NoLogo','-NoProfile','-NonInteractive','-File',reader],
      {windowsHide:true,cwd:path.dirname(reader),signal,timeout:12000,maxBuffer:4*LIMIT,encoding:'utf8',env},
      (err,out)=>resolve(err&&!/^(?:hidden|complex|size|sheet|shape)$/.test(out)?'':out));
    child.stdin?.on('error',()=>{});
    child.stdin?.end(bytes.toString('base64')+'\n');
  });
  check(signal);
  const reasons={sheet:'请先指定一张可见的工作表。',hidden:'发现隐藏内容，请先核对实际参与人员。',
    complex:'存在公式、格式化数字、合并区域等复杂内容，请先核对显示值。',
    size:'工作表为空或超过单表处理上限。',shape:'表格结构不连续或有复杂排版。'};
  if(!stdout.startsWith('['))stop((Object.hasOwn(reasons,stdout)?reasons[stdout]:'表格未能安全读取。')+fallback);
  const rows=JSON.parse(stdout);
  if(!Array.isArray(rows)||rows.length>MAX_ROWS+1||rows.some(row=>!Array.isArray(row)||row.length>24||
      row.some(v=>v!==null&&(typeof v!=='string'||unsafe.test(v)))))stop(fallback);
  return validateTable(rows.map(row=>row.map(v=>(v??'').replace(/\r\n?/g,'\n'))));
}

function chat(text,channel,layout){
  if(!['wechat','qq'].includes(channel)||!['lines','timestamp'].includes(layout))
    stop('请明确提供来源 channel 和聊天文本排版 layout。');
  const result=[['来源','时间原文','发言人','消息']];
  const stamp='(\\d{4}[-/]\\d{1,2}[-/]\\d{1,2} +\\d{1,2}:\\d{2}(?::\\d{2})?)';
  const header=new RegExp('^(.{1,64}?) +'+stamp+'$');
  const inline=new RegExp('^\\['+stamp+'\\] +([^:：]{1,64})[:：] *(.*)$');
  const add=(who,time,body)=>{
    if(!who.trim()||result.length>MAX_ROWS)stop('发言人为空或超过 500 条。');
    result.push([channel==='qq'?'QQ':'微信',time,who.trim(),body]);
  };
  for(const line of text.split('\n')){
    if(!line.trim())continue;
    if(line.length>8200)stop('消息过长，请分段。');
    if(layout==='lines'){
      if(header.test(line)||inline.test(line))stop('发现时间戳，请明确指定时间戳格式。');
      const m=line.match(/^([^:：]{1,64})[:：] *(.*)$/);
      if(!m||!m[2].trim())stop('无法识别某行，请使用“姓名：消息”或切换时间戳格式。');
      add(m[1],'',m[2]);
    }else{
      const m=line.match(header),one=line.match(inline);
      if(one)add(one[2],one[1],one[3]);
      else if(m&&!/[:：]/.test(m[1]))add(m[1],m[2],'');
      else if(result.length===1||/^\[\d{4}[-/]/.test(line))stop('时间戳或发言人无法识别，不猜测消息归属。');
      else {
        const r=result.at(-1);
        r[3]+=(r[3]?'\n':'')+line;
      }
    }
  }
  if(result.length<2 || result.some(r=>!r[3].trim()))stop('存在空消息，请核对文本排版。');
  return result;
}

function renderDrafts(rows,{channel,recipient,template}){
  if(!['wechat','qq'].includes(channel)||typeof template!=='string'||!template.trim()||
     template.length>800||unsafe.test(template)||/\r/.test(template))stop('请指定渠道、收件人列和简短模板。');
  const [header,...body]=rows;
  const column=header.indexOf(recipient);
  const token=/\{\{([^{}\n]+)\}\}/g;
  const refs=[...template.matchAll(token)].map(m=>header.indexOf(m[1]));
  if(column<0||!refs.length||refs.length>20||refs.includes(-1)||/[{}]/.test(template.replace(token,'')))
    stop('找不到模板列或收件人列，请核对 {{列名}}。');
  const names=new Set(),out=[];
  let length=0;
  for(const [i,row] of body.entries()){
    const name=row[column].trim();
    if(!name||name.length>80||/[\n\t]/.test(name)||names.has(name.normalize('NFKC').toLowerCase()))
      stop('第 '+(i+2)+' 行的收件人为空、过长或重名，需先区分对象。');
    names.add(name.normalize('NFKC').toLowerCase());
    if(refs.some(n=>!row[n].trim()||row[n].length>1000))
      stop('第 '+(i+2)+' 行存在空字段或过长内容。');
    const message=template.replace(token,(_,key)=>row[header.indexOf(key)]);
    if(message.length>2000||(length+=message.length)>200000)stop('草稿过长，请拆分。');
    out.push('【'+(channel==='qq'?'QQ':'微信')+'草稿 '+(i+1)+' · 未发送】 '+name+'\n'+message);
  }
  return Buffer.from('\ufeff'+out.join('\n\n')+'\n');
}

function zipRuntime(){
  const entry=resolveGatewayCliEntry();
  if(!entry)stop('表格组件不可用。请更新内核。');
  try{return createRequire(entry)('jszip');}catch{stop('缺少内核表格组件，请检查安装。');}
}
function xml(s){
  // Excel treats _xNNNN_ as an escaped code point even in plain strings.
  return s.replace(/_x[\da-f]{4}_/gi,m=>'_x005F_'+m.slice(1))
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}
async function workbook(rows){
  const Zip=zipRuntime();
  const zip=new Zip();
  const add=(name,body)=>zip.file(name,'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+body,
    {createFolders:false,date:new Date('2000-01-01T00:00:00Z')});
  const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const sheet='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel='http://schemas.openxmlformats.org/package/2006/relationships';
  const content='application/vnd.openxmlformats-officedocument.spreadsheetml.';
  add('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="'+content+'sheet.main+xml"/>'+
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+content+'worksheet+xml"/></Types>');
  const link=(type,target)=>'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+office+'/'+type+'" Target="'+target+'"/></Relationships>';
  add('_rels/.rels',link('officeDocument','xl/workbook.xml'));
  add('xl/_rels/workbook.xml.rels',link('worksheet','worksheets/sheet1.xml'));
  add('xl/workbook.xml','<workbook xmlns="'+sheet+'" xmlns:r="'+office+'"><sheets><sheet name="整理结果" sheetId="1" r:id="rId1"/></sheets></workbook>');
  const body=rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((value,n)=>{
    if(value.length>8000)stop('单元格过长，请分段。');
    // Always inline strings: no inferred numbers, hyperlinks or formulas.
    return '<c r="'+String.fromCharCode(65+n)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>';
  }).join('')+'</row>').join('');
  const cols=rows[0].map((_,i)=>{
    const width=Math.min(64,Math.max(14,...rows.map(r=>r[i].replace(/[^\x00-\xff]/g,'aa').length+3)));
    return '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+width+'" customWidth="1"/>';
  }).join('');
  add('xl/worksheets/sheet1.xml','<worksheet xmlns="'+sheet+'"><sheetViews><sheetView workbookViewId="0">'+
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'+
    '<cols>'+cols+'</cols><sheetData>'+body+'</sheetData><autoFilter ref="A1:'+String.fromCharCode(64+rows[0].length)+rows.length+'"/></worksheet>');
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}

// Publish by create-only link, never replace an existing target. Reading back
// identical bytes makes a repeated request a no-op, including after reconnect.
function publish(file,data,signal){
  const tmp=path.join(path.dirname(file),'.duet-'+randomUUID()+'.tmp');
  check(signal);
  let fd;
  try{
    fd=fs.openSync(tmp,'wx',0o600);
    fs.writeFileSync(fd,data);
    fs.fsyncSync(fd);
    check(signal);
    try{fs.linkSync(tmp,file);}
    catch(error){
      if(error.code!=='EEXIST')throw error;
      if(!readFile(file,2*LIMIT).equals(data))stop('同名文件已有其他内容，不覆盖，请使用新名称。');
      return false;
    }
  }finally{
    if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(tmp);}
  }
  const receipt={};
  if(!readFile(file,2*LIMIT,receipt).equals(data))stop('输出回读不一致，先核对现有文件，勿重复生成。');
  return receipt.saveStamp;
}
export async function officeBridge(params,workspaceDir,signal){
  try{
    check(signal);
    const {action,arguments:args,outputFile}=params;
    const toSheet=action==='chat_sheet';
    if(!toSheet&&action!=='sheet_drafts')stop('未知的文件操作。');
    const keys=toSheet?['input_file','channel','layout']:['input_file','recipient','template','channel'];
    keys.push('encoding');
    if(!args||typeof args!=='object'||Object.keys(args).some(k=>!keys.includes(k))||
       typeof workspaceDir!=='string'||!path.isAbsolute(workspaceDir))stop('需要当前工作区和明确的转档参数。');
    const root=fs.realpathSync(workspaceDir);
    const input=fileAt(root,args.input_file,toSheet?/\.txt$/i:/\.(?:csv|tsv|txt|xlsx)$/i);
    const output=fileAt(root,outputFile,toSheet?/\.xlsx$/i:/\.txt$/i);
    const data=readFile(input,LIMIT);
    if(!toSheet&&/\.txt$/i.test(input)&&!(data[0]===255&&data[1]===254))
      stop('表格 .txt 只接受 Excel 导出的 Unicode 制表符文本。');
    let rows;
    if(!toSheet&&/\.xlsx$/i.test(input)){
      if(args.encoding!==undefined)stop('工作簿不需要指定文本编码。');
      rows=await readWorkbook(data,signal);
    }else{
      const text=decode(data,args.encoding);
      rows=toSheet?chat(text,args.channel,args.layout):table(text,/\.csv$/i.test(input)?',':'\t');
    }
    const content=toSheet?await workbook(rows):renderDrafts(rows,args);
    if(!readFile(input,LIMIT).equals(data))stop('来源文件有变化，停止生成。');
    const saveStamp=publish(output,content,signal);
    const created=Boolean(saveStamp);
    return {ok:true,action,created,saveStamp:saveStamp||'',verified:true,count:rows.length-1,sent:0,
      note:created?'已生成并回读文件，未打开软件、未发送消息。':'文件内容一致，未重复写入或发送。'};
  }catch(e){
    return {ok:false,error:e instanceof RangeError && /^[\u4e00-\u9fff]/.test(e.message)?e.message:
      '输入或输出不可用，请检查工作区文件、占用状态和权限。未发送任何消息。'};
  }
}
