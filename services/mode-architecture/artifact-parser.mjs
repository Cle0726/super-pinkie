// Worker-only parsers. Input is an indexed version supplied by the store, never a client path.
import {parentPort, workerData} from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {inflateRawSync, gunzipSync, crc32, deflateSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';

const MB=1024*1024, MAX=8*MB;
const fail=(why='文件已损坏，或内容与类型不符')=>{throw new Error(why)};
const text=(data,lang='')=>({type:'text',data:data.slice(0,250000),lang});
const binary=(bytes,mime)=>({type:'binary',data:bytes.toString('base64'),mime});
const extOf=name=>path.extname(name).slice(1).toLowerCase();
const media={mkv:'video/x-matroska',avi:'video/x-msvideo',flac:'audio/flac',ogg:'audio/ogg',aac:'audio/aac',mp3:'audio/mpeg',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm',m4a:'audio/mp4',wav:'audio/wav'};
const images={jpg:'jpeg',jpeg:'jpeg',png:'png',gif:'gif',webp:'webp',avif:'avif',ico:'x-icon',bmp:'bmp',heic:'heic',heif:'heif',tiff:'tiff',tif:'tiff'};
const safeName=name=>name && name.length<=512 && !/^[\\/\-]|[\\:*?"<>|\x00-\x1f]|(^|\/)\.\.?($|\/)/.test(name);
function add(files,name,size,read) {
  if(!safeName(name)||files.has(name)||files.size>=512||!Number.isSafeInteger(size)||size<0||size>MAX)fail('压缩包包含不安全路径、重复条目或过大文件');
  files.set(name,{size,read});
}
function zip(b) {
  const files=new Map();
  let end=b.lastIndexOf(Buffer.from([80,75,5,6]));
  if(end<0||end+22>b.length||end+22+b.readUInt16LE(end+20)!==b.length)fail();
  let cursor=b.readUInt32LE(end+16), total=0;
  const count=b.readUInt16LE(end+10);
  if(count>1024)fail('压缩包项目过多');
  for(let n=0;n<count;n++){
    const i=cursor;
    if(b.readUInt32LE(i)!==0x02014b50 || i+46>end)fail();
    const len=b.readUInt16LE(i+28), name=b.toString('utf8',i+46,i+46+len);
    cursor+=46+len+b.readUInt16LE(i+30)+b.readUInt16LE(i+32);
    if(cursor>end || !safeName(name))fail('压缩包路径无效');
    if(b.readUInt16LE(i+8)&1)fail('压缩包已加密');
    if((b.readUInt32LE(i+38)>>>28)===10)fail('不预览符号链接');
    if(name.endsWith('/'))continue;
    const method=b.readUInt16LE(i+10), compressed=b.readUInt32LE(i+20),size=b.readUInt32LE(i+24), off=b.readUInt32LE(i+42);
    if((total+=size)>48*MB || size>Math.max(1024*1024,compressed*200))fail('压缩包解压后过大');
    add(files,name,size,()=>{
      if(b.readUInt32LE(off)!==0x04034b50)fail();
      const from=off+30+b.readUInt16LE(off+26)+b.readUInt16LE(off+28);
      if(from+compressed>b.readUInt32LE(end+16))fail();
      const data=b.subarray(from,from+compressed);
      const raw=method===0?data:method===8?inflateRawSync(data,{maxOutputLength:MAX}):fail('不支持这种压缩方式');
      if(raw.length!==size||crc32(raw)!==b.readUInt32LE(i+16))fail();
      return raw;
    });
  }
  return files;
}
function tar(bytes) {
  const b=bytes[0]===31?gunzipSync(bytes,{maxOutputLength:32*MB}):bytes;
  const files=new Map();
  for(let i=0;i+512<=b.length&&b[i];){
    const str=(off,len)=>b.toString('utf8',i+off,i+off+len).split('\0')[0];
    const name=[str(345,155),str(0,100)].filter(Boolean).join('/').replace(/^\.\//,'');
    const size=parseInt(str(124,12),8), type=str(156,1);
    let sum=0;
    for(let j=0;j<512;j++)sum+=j>=148&&j<156?32:b[i+j];
    if(sum!==parseInt(str(148,8),8)||!Number.isSafeInteger(size)||size<0||size>b.length-i-512)fail();
    const start=i+512;
    if(!type||type==='0')add(files,name,size,()=>b.subarray(start,start+size));
    else if(type!=='5')fail('只支持普通文件和目录');
    i=start+Math.ceil(size/512)*512;
  }
  return files;
}
function nativeArchive(bytes) {
  const tool=process.platform==='win32'?path.join(workerData.systemRoot || 'C:\\Windows','System32','tar.exe'):'/usr/bin/tar';
  // libarchive needs random access for 7z and RAR. Pass a seekable, private
  // copy of the verified bytes and send only the selected member to stdout.
  const run=(args,limit)=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-archive-'));
    try{
      const copy=path.join(root,'archive');
      fs.writeFileSync(copy,bytes,{mode:0o600,flag:'wx'});
      return execFileSync(tool,args.map(arg=>arg==='-'?copy:arg),{timeout:2000,maxBuffer:limit,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{LANG:'C.UTF-8',SystemRoot:workerData.systemRoot}});
    }finally{fs.rmSync(root,{recursive:true,force:true});}
  };
  const files=new Map();
  let names;
  try { names=run(['-tf','-'],128*1024).toString().split(/\r?\n/).filter(Boolean); }
  catch { fail('系统解压工具无法读取，文件可能已加密或损坏'); }
  for(const name of names){
    if(!safeName(name)||/[\[\]]/.test(name))fail('压缩包路径无效');
    if(!name.endsWith('/'))add(files,name,0,()=>run(['-xOf','-','--',name],MAX));
  }
  return files;
}
function markup(source) {
  return source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'').replace(/<\/(?:\w+:)?(?:p|tr|table-row|h[1-6]|div|TextCode)>/gi,'\n').replace(/<[^>]{0,2048}>/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/[ \t]+/g,' ').trim();
}
function packed(b,ext,entry) {
  const files=b[0]===80?zip(b):['rar','7z'].includes(ext)?nativeArchive(b):tar(b);
  const names=[...files.keys()];
  if(!files.size)fail('压缩包为空或损坏');
  if(entry!==undefined) {
    const file=files.get(entry);
    if(!file)fail('没有这个文件');
    return decode(file.read(),extOf(entry),true);
  }
  if(['odt','ods','odp','epub','ofd'].includes(ext)){
    const parts=names.filter(n=>ext==='epub'?/\.x?html?$/i.test(n):ext==='ofd'?/Pages\/.*Content\.xml$/i.test(n):n==='content.xml').sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
    let body='';
    for(const n of parts.slice(0,80)){
      body+=markup(files.get(n).read().toString())+'\n';
      if(body.length>240000)break;
    }
    if(body.trim())return text(body);
    if(ext!=='ofd')fail('没有可读正文，文件可能已加密');
  }
  if(['sketch','xmind','ofd'].includes(ext)){
    const cover=names.find(n=>/(?:preview|thumbnail).*\.(png|jpe?g)$/i.test(n));
    if(cover)return decode(files.get(cover).read(),extOf(cover),true);
    if(ext==='xmind' && files.has('content.json')){
      const contents=JSON.parse(files.get('content.json').read().toString());
      const lines=[];
      function topic(node,depth){
        if(!node||depth>30||lines.length>3000)return;
        lines.push('  '.repeat(depth)+String(node.title||''));
        for(const child of node.children?.attached||[])topic(child,depth+1);
      }
      for(const sheet of contents)topic(sheet.rootTopic,0);
      if(lines.length)return text(lines.join('\n'));
    }
  }
  return {type:'directory',entries:names};
}
function png(width,height,pixels) {
  const head=Buffer.alloc(13);
  head.writeUInt32BE(width);head.writeUInt32BE(height,4);head[8]=8;head[9]=2;
  function chunk(tag,data){
    const out=Buffer.alloc(12+data.length);
    out.writeUInt32BE(data.length);out.write(tag,4);data.copy(out,8);
    out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
    return out;
  }
  return binary(Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]),'image/png');
}
function composite(b){
  const h=b.readUInt32BE(14),w=b.readUInt32BE(18),channels=b.readUInt16BE(12);
  if(!w||!h||w*h>3000000||b.readUInt16BE(22)!==8||b.readUInt16BE(24)!==3||channels<3||channels>56)fail('只支持 8 位 RGB 合成图，最多 300 万像素');
  let i=26;
  for(let j=0;j<3;j++)i+=4+b.readUInt32BE(i);
  const method=b.readUInt16BE(i);i+=2;
  if(method===1)i+=channels*h*2;
  if(method>1)fail('不支持这种合成图压缩方式');
  const pixels=Buffer.alloc(h*(w*3+1));
  for(let c=0;c<3;c++){
    let n=0;
    const put=v=>{if(v===undefined||n>=w*h)fail();pixels[1+Math.floor(n/w)+3*n+c]=v;n++};
    while(n<w*h){
      if(i>=b.length)fail();
      if(!method){put(b[i++]);continue;}
      const code=b.readInt8(i++);
      if(code>=0){for(let j=0;j<=code;j++)put(b[i++]);}
      else if(code!==-128){const value=b[i++];for(let j=0;j<1-code;j++)put(value);}
    }
  }
  return png(w,h,pixels);
}
function tiff(b){
  const le=b.toString('ascii',0,2)==='II';
  const u16=i=>le?b.readUInt16LE(i):b.readUInt16BE(i),u32=i=>le?b.readUInt32LE(i):b.readUInt32BE(i);
  const start=u32(4), fields={};
  for(let i=0;i<Math.min(256,u16(start));i++){
    const at=start+2+i*12,count=u32(at+4),stride=u16(at+2)===3?2:4;
    if(count>10000)fail();
    const from=count*stride<=4?at+8:u32(at+8);
    fields[u16(at)]=Array.from({length:count},(_,j)=>(stride===2?u16:u32)(from+j*stride));
  }
  const w=fields[256]?.[0],h=fields[257]?.[0],samples=fields[277]?.[0]||1;
  if(!w||!h||w*h>3000000||fields[259]?.[0]!==1||![1,3,4].includes(samples)||!fields[258]?.every(x=>x===8)||![1,2].includes(fields[262]?.[0]))fail('只支持未压缩的 8 位灰度和 RGB TIFF');
  const raw=Buffer.concat(fields[273].map((offset,n)=>{
    const size=fields[279][n];if(!size||offset+size>b.length)fail();return b.subarray(offset,offset+size);
  }),w*h*samples);
  const pixels=Buffer.alloc(h*(w*3+1));
  for(let n=0;n<w*h;n++)for(let c=0;c<3;c++)pixels[1+Math.floor(n/w)+n*3+c]=raw[n*samples+(samples===1?0:c)];
  return png(w,h,pixels);
}

function mesh(b,ext){
  const points=[],faces=[];
  const vertex=(x,y,z)=>{
    if(points.length>=30000 || ![x,y,z].every(Number.isFinite) || Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>1e12)fail('模型坐标无效或顶点过多');
    points.push([x,y,z]);
  };
  const face=(a,b,c)=>{
    if(faces.length>=15000 || ![a,b,c].every(i=>Number.isInteger(i)&&points[i]))fail('模型索引无效或面数过多');
    faces.push([a,b,c]);
  };
  if(ext==='glb'){
    if(b.toString('ascii',0,4)!=='glTF'||b.readUInt32LE(4)!==2||b.readUInt32LE(8)!==b.length)fail();
    const end=20+b.readUInt32LE(12);
    if(end>MB)fail();
    const gltf=JSON.parse(b.toString('utf8',20,end));
    const read=(index,fn)=>{
      const a=gltf.accessors[index],v=gltf.bufferViews[a.bufferView], count=a.count;
      if(v.buffer!==0||!Number.isInteger(count)||count<0||count>45000||a.sparse)fail();
      const start=end+8+(v.byteOffset||0)+(a.byteOffset||0);
      if(fn===vertex && (a.type!=='VEC3'||a.componentType!==5126))fail();
      const stride=v.byteStride || (fn===vertex?12:({5121:1,5123:2,5125:4})[a.componentType]);
      if(!stride||stride>252)fail();
      for(let i=0;i<count;i++){
        const at=start+i*stride;
        if(fn===vertex)fn(b.readFloatLE(at),b.readFloatLE(at+4),b.readFloatLE(at+8));
        else fn(b.readUIntLE(at,stride));
      }
    };
    for(const model of gltf.meshes)for(const p of model.primitives){
      if((p.mode??4)!==4)continue;
      const base=points.length;
      read(p.attributes.POSITION,vertex);
      const ids=[];
      if(p.indices!==undefined)read(p.indices,index=>ids.push(base+index));
      else for(let i=base;i<points.length;i++)ids.push(i);
      for(let n=0;n<ids.length;n+=3)face(...ids.slice(n,n+3));
    }
  }else if(ext==='stl'&&b.length>=84&&b.readUInt32LE(80)*50+84===b.length){
    for(let at=84;at<b.length;at+=50)for(let i=at+12;i<at+48;i+=12)vertex(b.readFloatLE(i),b.readFloatLE(i+4),b.readFloatLE(i+8));
  }else{
    if(b.length>3*MB)fail('模型文件过大');
    for(const line of b.toString().split('\n')){
      const [op,...vals]=line.trim().split(/\s+/);
      if(op===(ext==='obj'?'v':'vertex'))vertex(...vals.slice(0,3).map(Number));
      if(op==='f'&&ext==='obj'){
        const ids=vals.map(x=>{const n=Number(x.split('/')[0]);return n<0?points.length+n:n-1});
        for(let i=2;i<ids.length;i++)face(ids[0],ids[i-1],ids[i]);
      }
    }
  }
  if(ext==='stl')for(let n=0;n<points.length;n+=3)face(n,n+1,n+2);
  if(!faces.length)fail();
  return {type:'mesh',points,faces};
}
function email(source) {
  const split=source.search(/\r?\n\r?\n/);
  if(split<0 || split>64000)fail();
  const header=source.slice(0,split).replace(/\r?\n[ \t]/g,' ');
  if(!/^(from|subject|to|date):/im.test(header))fail();
  const lines=header.split(/\r?\n/).filter(line=>/^(from|subject|to|date):/i.test(line));
  const sep=header.match(/boundary="?([^";\s]+)/i)?.[1];
  let body=source.slice(split).trim(), meta=header;
  if(sep){
    const parts=body.split('--'+sep).slice(1,65).filter(p=>!/content-disposition:\s*attachment/i.test(p));
    const part=parts.find(p=>/content-type:\s*text\/plain/i.test(p))||parts.find(p=>/content-type:\s*text\/html/i.test(p))||'';
    const i=part.search(/\r?\n\r?\n/);meta=part.slice(0,i);body=part.slice(i).trim();
  }
  if(/content-transfer-encoding:\s*base64/i.test(meta))body=Buffer.from(body,'base64').toString();
  else if(/content-transfer-encoding:\s*quoted-printable/i.test(meta))body=Buffer.from(body.replace(/=\r?\n/g,'').replace(/=([a-f0-9]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16))),'latin1').toString();
  return text(lines.join('\n')+'\n\n'+(/text\/html/i.test(meta)?markup(body):body));
}
function legacy(b,ext){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-read-'));
  try{
    const sheet=['xls','et'].includes(ext);
    const input=path.join(root,'copy.'+ext);
    let pdf=path.join(root,'copy.pdf');
    fs.writeFileSync(input,b,{mode:0o600});
    const options={cwd:root,windowsHide:true,timeout:14500,maxBuffer:16384,stdio:'pipe'};
    const soffice=['/Applications/LibreOffice.app/Contents/MacOS/soffice','/usr/bin/soffice',path.join(workerData.programFiles||'C:\\Program Files','LibreOffice','program','soffice.com')].find(file=>fs.existsSync(file));
    if(soffice){
      const profile=path.join(root,'profile');
      fs.mkdirSync(path.join(profile,'user'),{recursive:true});
      fs.writeFileSync(path.join(profile,'user','registrymodifications.xcu'),'<oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>');
      execFileSync(soffice,['-env:UserInstallation='+pathToFileURL(profile).href,'--headless','--norestore','--convert-to','pdf','--outdir',root,input],options);
    } else if(process.platform==='win32'){
      // Excel's PDF export requires a default printer even when unattended.
      if (sheet) pdf=path.join(root,'copy.xlsx');
      // The file and output names are data, not interpolated into a command.
      const script=[
        "$ErrorActionPreference='Stop'; $app=$null; $doc=$null",
        "$src=$env:PINKIE_PREVIEW_SRC; $dest=$env:PINKIE_PREVIEW_DEST; $kind=$env:PINKIE_PREVIEW_KIND",
        "$busy=switch ($kind) { 'word' {'WINWORD';'wps'} 'sheet' {'EXCEL';'et'} 'slides' {'POWERPNT';'wpp'} }",
        "if(Get-Process -Name $busy -ErrorAction SilentlyContinue){exit 4}",
        "$ids=switch ($kind) { 'word' {'Word.Application';'KWPS.Application'} 'sheet' {'Excel.Application';'KET.Application'} 'slides' {'PowerPoint.Application';'KWPP.Application'} }",
        "try {foreach($id in $ids){try{$app=New-Object -ComObject $id;break}catch{}}; if(!$app){exit 2}",
        "$app.AutomationSecurity=3; if($app.AutomationSecurity -ne 3){exit 3}",
        "switch ($kind) {",
        "'word' {$app.Visible=$false; $app.DisplayAlerts=0; $doc=$app.Documents.Open($src,$false,$true,$false,'NoInteractivePassword'); $doc.ExportAsFixedFormat($dest,17)}",
        "'sheet' {$app.Visible=$false; $app.DisplayAlerts=$false; $app.EnableEvents=$false; $doc=$app.Workbooks.Open($src,0,$true,5,'','',$true,1,'',$false,$false,0,$false,$false); $doc.SaveAs($dest,51)}",
        "'slides' {$app.DisplayAlerts=1; $doc=$app.Presentations.Open($src,-1,0,0); $doc.SaveAs($dest,32)}",
        "}} finally {if($doc){if($kind -eq 'slides'){$doc.Close()}else{$doc.Close(0)}};if($app){$app.Quit()}}"
      ].join('\n');
      const exe=path.join(workerData.systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
      execFileSync(exe,['-NoProfile','-NonInteractive','-Command',script],{...options,env:{...process.env,PINKIE_PREVIEW_SRC:input,PINKIE_PREVIEW_DEST:pdf,PINKIE_PREVIEW_KIND:['doc','wps'].includes(ext)?'word':['ppt','dps'].includes(ext)?'slides':'sheet'}});
    }
    if(!fs.existsSync(pdf)||fs.statSync(pdf).size>MAX)fail();
    const bytes=fs.readFileSync(pdf);
    if(sheet && pdf.endsWith('.xlsx') && bytes.readUInt32LE(0)===0x04034b50)return binary(bytes,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    if(bytes.toString('ascii',0,5)!=='%PDF-')fail();
    return binary(bytes,'application/pdf');
  }catch{fail('本机没有可用的 Office、WPS 或 LibreOffice，或副本转换失败');}
  finally{fs.rmSync(root,{recursive:true,force:true});}
}
function decode(b,ext,nested=false){
  if(!b.length)fail('文件为空');
  const sig=b.subarray(0,32).toString('hex'),start=b.toString('latin1',0,64);
  if(/^4d5a|^7f454c46|^cffaedfe|^feedfacf/.test(sig)||/^(exe|com|bat|cmd|ps1|msi|scr|lnk)$/.test(ext))return {type:'blocked',reason:'可执行文件仅显示信息，不会运行'};
  if(start.startsWith('%PDF-'))return binary(b,'application/pdf');
  if(start.startsWith('8BPS'))return composite(b);
  if(/^(49492a00|4d4d002a)/.test(sig))return tiff(b);
  const magic=[
    ['png',/^89504e470d0a1a0a/],['jpg',/^ffd8ff/],['gif',/^47494638/],['ico',/^00000100/],['bmp',/^424d/],
    ['webp',/^52494646.{8}57454250/],['avi',/^52494646.{8}41564920/],['wav',/^52494646.{8}57415645/],['flac',/^664c6143/],['ogg',/^4f676753/],['aac',/^fff[19]/],['mp3',/^(494433|fffb|fff3|fff2)/],['mkv',/^1a45dfa3/],
  ].find(([,re])=>re.test(sig))?.[0];
  if(magic)return binary(b,images[magic]?'image/'+images[magic]:media[magic]);
  if(start.slice(4,8)==='ftyp'){
    const brand=start.slice(8,12);
    if(/^(heic|heix|mif1|heif|avif)/.test(brand))return binary(b,brand==='avif'?'image/avif':'image/heic');
    return binary(b,media[ext]||'video/mp4');
  }
  if(['doc','xls','ppt','wps','et','dps'].includes(ext)){
    if(['VBA','_VBA_PROJECT','Macros','_VBA_PROJECT_CUR'].some(name=>b.includes(Buffer.from(name+'\0','utf16le'))))fail('为安全起见，含宏的旧文档不能自动转换');
    if(nested || !sig.startsWith('d0cf11e0a1b11ae1'))fail();
    if(b.includes(Buffer.from('EncryptedPackage','utf16le')))fail('文件已加密');
    return legacy(b,ext);
  }
  if(['odt','ods','odp','epub','ofd','zip','7z','rar','tar','tgz','gz','sketch','xmind'].includes(ext)||sig.startsWith('504b0304')){
    if(nested)fail('不递归解压，请单独打开这个压缩包');
    return packed(b,ext,workerData.entry);
  }
  if(ext==='dwg'||ext==='ai'){
    if(ext==='dwg'&&!/^AC10\d\d/.test(start))fail();
    const at=b.indexOf(Buffer.from('89504e470d0a1a0a','hex')),end=b.indexOf('IEND',at);
    if(at>=0&&end>at)return binary(b.subarray(at,end+8),'image/png');
    const jpg=b.indexOf(Buffer.from('ffd8ff','hex')),last=b.indexOf(Buffer.from('ffd9','hex'),jpg+3);
    if(jpg>=0&&last>jpg)return binary(b.subarray(jpg,last+2),'image/jpeg');
    fail('文件内没有可用的预览图');
  }
  if(['stl','obj','glb'].includes(ext))return mesh(b,ext);
  if(/^(00010000|4f54544f|774f4646|774f4632)/.test(sig))return binary(b,'font/'+(sig.startsWith('0001')?'ttf':sig.startsWith('4f54')?'otf':sig.startsWith('774f4632')?'woff2':'woff'));
  if(ext==='msg'){
    if(!sig.startsWith('d0cf11e0a1b11ae1'))fail();
    const strings=b.toString('utf16le').match(/[\p{L}\p{N} \p{P}]{5,}/gu)||[];
    const body=strings.filter(s=>!/^(__|Root Entry|Microsoft|IPM\.)/.test(s)).slice(0,200).join('\n');
    if(!body)fail('未找到可读邮件内容');return text(body);
  }
  if(images[ext]||media[ext]||/^(ttf|otf|woff2?)$/.test(ext))fail();
  const source=b.toString('utf8');
  if(source.includes('\0'))fail();
  if(ext==='eml')return email(source);
  if(ext==='rtf'){
    if(!/^\{\\rtf/.test(source))fail();
    return text(source.replace(/\\(par|line)\b/g,'\n').replace(/\\u(-?\d+)\??/g,(_,v)=>String.fromCharCode(Number(v))).replace(/\\[a-z]+-?\d* ?|[{}]/gi,''));
  }
  if(ext==='ics'||ext==='vcf'){
    if(!/^BEGIN:(VCALENDAR|VCARD)/im.test(source))fail();
    return text(source.replace(/\r?\n[ \t]/g,'').split(/\r?\n/).filter(line=>/^(SUMMARY|DTSTART|DTEND|LOCATION|DESCRIPTION|FN|ORG|EMAIL|ADR|TEL|URL|NOTE)[:;]/i.test(line)).join('\n'));
  }
  if(ext==='ipynb'){
    const doc=JSON.parse(source);
    return text(doc.cells.slice(0,300).map(c=>(Array.isArray(c.source)?c.source.join(''):String(c.source||''))).join('\n\n'),'py');
  }
  if(['drawio','mm'].includes(ext)){
    const labels=Array.from(source.matchAll(/(?:value|TEXT)="([^"]{1,2048})"/g),m=>m[1]);
    if(!labels.length)fail('图形文件没有可读节点');return text(labels.join('\n'));
  }
  if(['mermaid','mmd','mindmap'].includes(ext))return {type:'diagram',data:source.slice(0,16000)};
  return text(source,ext);
}
function inspect({file,ext,size,sha256,offset=0}){
  if(size>64*MB)fail('文件超过 64 MB，无法在这里预览');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const stat=fs.fstatSync(fd);
    if(!stat.isFile()||stat.size!==size)fail('文件已变化，请重新打开');
    const paged=/^(log|txt|text|jsonl?|json|xml|ya?ml|sql|diff|patch|[cm]?js|tsx?|jsx|java|go|rs|swift|py|css|cpp|c|h|kt|rb|php|bash|sh|srt|vtt)$/.test(ext);
    if(offset>=size||(!paged&&offset))fail();
    if(!paged&&size>16*MB)fail('该格式超过 16 MB 的预览上限');
    const b=Buffer.alloc(paged?Math.min(size-offset,128*1024):size);
    if(fs.readSync(fd,b,0,b.length,offset)!==b.length)fail();
    const hash=createHash('sha256');
    if(b.length===size)hash.update(b);
    else {
      const chunk=Buffer.allocUnsafe(256*1024);
      for(let pos=0;pos<size;){
        const count=fs.readSync(fd,chunk,0,Math.min(size-pos,chunk.length),pos);
        if(!count)fail('文件已变化，请重新打开');
        hash.update(chunk.subarray(0,count));
        pos+=count;
      }
    }
    if(hash.digest('hex')!==sha256)fail('文件内容已变化，请重新打开');
    const result=offset ? text(b.toString('utf8'),ext) : decode(b,ext);
    if(paged&&offset+b.length<size&&result.type==='text'){
      let end=b.length;
      while(end>b.length-4 && b.toString('utf8',0,end).endsWith('\ufffd'))end--;
      result.data=b.toString('utf8',0,end);result.next=offset+end;
    }
    return {ok:true,...result,size,ext};
  }finally{fs.closeSync(fd);}
}
try {parentPort.postMessage(inspect(workerData));}
catch(error){parentPort.postMessage({ok:false,error:/^[\u4e00-\u9fff]/.test(error.message)?error.message:'文件已损坏、加密或不支持这种编码'});}
