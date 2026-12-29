import {requireDuet, disablePcDuet} from './pc-duet.mjs';
// Local interchange only. No scraping, application profile access, clipboard,
// window activation, chat send or Office automation. Inputs must be explicit
// exports in the current workspace. Reports contain counts, never cell values.
import {presentation} from './presentation.mjs';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolveGatewayCliEntry} from './mode-constants.mjs';

export const SHEET_TOOLS=Object.freeze(['sheet_compare','sheet_fill','sheet_move']);
export const OFFICE_TOOLS=Object.freeze(['chat_sheet','sheet_drafts',...SHEET_TOOLS,'ppt']);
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
  if(!entry){disablePcDuet();stop('表格组件不可用。已退回常规工具，请更新内核。');}
  try{return createRequire(entry)('jszip');}catch{disablePcDuet();stop('缺少内核表格组件，已退回常规工具，请检查安装。');}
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
async function sheetRows(file,data,encoding,signal) {
  if(/\.xlsx$/i.test(file)){
    if(encoding!==undefined)stop('工作簿不需要指定文本编码。');
    return readWorkbook(data,signal);
  }
  if(/\.txt$/i.test(file)&&!(data[0]===255&&data[1]===254))
    stop('表格 .txt 只接受 Excel 导出的 Unicode 制表符文本。');
  return table(decode(data,encoding),/\.csv$/i.test(file)?',':'\t');
}

// Exact text identifiers only: "001" must never silently join to "1".
function indexSheet(rows,key){
  const [header,...body]=rows,at=header.indexOf(key),byKey=new Map();
  if(at<0)stop('未找到指定的唯一编号列，请核对列名。');
  for(const [i,row] of body.entries()){
    const id=row[at];
    if(!id||id!==id.trim()||id.length>128||/[\n\t]/.test(id)||byKey.has(id))
      stop('第 '+(i+2)+' 行编号缺失、含多余空白、过长或重复；未猜测对应关系。');
    byKey.set(id,row);
  }
  return {header,byKey};
}
function reorderSheet({header,byKey},{move_keys:keys,before_key:before,after_key:after}){
  if(!Array.isArray(keys)||!keys.length||keys.length>100||new Set(keys).size!==keys.length||
      (before===undefined)===(after===undefined)||!byKey.has(before??after)||
      keys.includes(before??after)||keys.some(k=>!byKey.has(k)))
    stop('请给出 1–100 个不重复的已有编号和一个不同的锚点：before_key 或 after_key。');
  const picked=new Set(keys);
  const order=[...byKey.keys()].filter(k=>!picked.has(k));
  order.splice(order.indexOf(before??after)+(after!==undefined?1:0),0,...keys);
  const previous=[...byKey.keys()];
  const changed=order.some((k,i)=>previous[i]!==k);
  return {rows:[header,...order.map(k=>byKey.get(k))],stats:{count:order.length,selected:keys.length,changed}};
}
function reconcile(left,right,args,fill){
  const columns=args.mapping;
  if(!Array.isArray(columns)||!columns.length||columns.length>12)stop('请明确指定 1–12 组核对列。');
  const used=new Set();
  const pairs=columns.map(m=>{
    if(!m||typeof m!=='object'||Object.keys(m).some(k=>k!=='from'&&k!=='to')||
        !right.header.includes(m.from)||!left.header.includes(m.to)||used.has(m.to)||
        m.from===args.other_key||m.to===args.key)stop('列不存在、映射目标重复或尝试改动编号列。');
    used.add(m.to);
    return [right.header.indexOf(m.from),left.header.indexOf(m.to)];
  });
  const stats={matchedRows:0,onlyMain:0,onlyOther:0,fillable:0,conflicts:0,sourceBlank:0};
  const rows=fill?[left.header]:[['编号','差异类型','主表列','主表内容','对照表列','对照表内容']];
  for(const [key,row] of left.byKey){
    const other=right.byKey.get(key),out=[...row];
    if(!other){
      stats.onlyMain++;
      if(!fill)rows.push([key,'仅主表','','','','']);
    }else{
      stats.matchedRows++;
      for(const [from,to] of pairs){
        const a=row[to],b=other[from];
        if(a===b)continue;
        let type='已有不同内容';
        if(!b.trim()){stats.sourceBlank++;type='对照为空';}
        else if(a===''){stats.fillable++;type='可补空白';out[to]=b;}
        else stats.conflicts++;
        if(!fill)rows.push([key,type,left.header[to],a,right.header[from],b]);
      }
    }
    if(fill)rows.push(out);
  }
  for(const key of right.byKey.keys())if(!left.byKey.has(key)){
    stats.onlyOther++;
    if(!fill)rows.push([key,'仅对照表','','','','']);
  }
  stats.count=rows.length-1;
  if(!fill&&stats.count===0)rows.push(['','未发现差异','','','','']);
  return {rows,stats};
}
async function tableOperation({action,arguments:args,outputFile},root,signal){
  const moving=action==='sheet_move',fill=action==='sheet_fill';
  const keys=['input_file','key','encoding','preview_only',...(moving?['move_keys','before_key','after_key']:
    ['other_file','other_key','other_encoding','mapping'])];
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!keys.includes(k))||
      (args.preview_only!==undefined&&typeof args.preview_only!=='boolean'))stop('表格操作参数不明确。');
  const preview=args.preview_only===true;
  if(preview&&outputFile!==undefined)stop('预检不允许指定输出文件。');
  const output=preview?null:fileAt(root,outputFile,/\.xlsx$/i);
  const inputs=[];
  async function load(name,key,encoding){
    const file=fileAt(root,name,/\.(?:csv|tsv|txt|xlsx)$/i);
    const norm=s=>s.normalize('NFC').toLowerCase();
    if((output&&norm(file)===norm(output))||inputs.some(i=>norm(i.file)===norm(file)))
      stop('主表、对照表和新副本必须是不同文件。');
    const data=readFile(file,LIMIT);
    inputs.push({file,data});
    return indexSheet(await sheetRows(file,data,encoding,signal),key);
  }
  const main=await load(args.input_file,args.key,args.encoding);
  const {rows,stats}=moving?reorderSheet(main,args):reconcile(main,
    await load(args.other_file,args.other_key,args.other_encoding),args,fill);
  const current=()=>{
    check(signal);
    if(!inputs.every(i=>readFile(i.file,LIMIT).equals(i.data)))stop('来源文件有变化，请重新核对。');
  };
  current();
  const result={action,...stats,preview,created:false,sent:0};
  if(preview)return {...result,ok:true,note:'仅本机核对计数，未生成或改动文件。'};
  if(fill&&(stats.conflicts||!stats.fillable))
    return {...result,ok:false,error:stats.conflicts?'已有不同内容，整批未写入。请先生成差异表核对。':'没有能按编号补齐的空单元格，未生成副本。'};
  if(rows.length>MAX_ROWS+1)stop('差异明细超过 500 行，请减少核对列或分批处理。');
  const bytes=await workbook(rows);
  if(bytes.length>LIMIT)stop('输出太大，请分批处理。');
  current();
  const saveStamp=publish(output,bytes,signal);
  return {...result,ok:true,verified:true,saveStamp:saveStamp||'',created:Boolean(saveStamp),
    ...(fill?{filled:stats.fillable}:{}),note:saveStamp?'已生成并回读新的纯文本数据工作簿；未修改原表。':'输出文件一致，未重复生成。'};
}
export async function officeBridge(params,workspaceDir,signal){
  try{
    requireDuet();
    check(signal);
    const {action,arguments:args,outputFile}=params;
    if(action==='ppt')return presentation(params,workspaceDir,signal);
    if(SHEET_TOOLS.includes(action)){
      if(typeof workspaceDir!=='string'||!path.isAbsolute(workspaceDir))stop('需要当前工作区。');
      return await tableOperation(params,fs.realpathSync(workspaceDir),signal);
    }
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
    const rows=toSheet?chat(decode(data,args.encoding),args.channel,args.layout):
      await sheetRows(input,data,args.encoding,signal);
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
