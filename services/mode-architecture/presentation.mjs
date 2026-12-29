import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {requireDuet} from './pc-duet.mjs';

const limit=96*1024*1024;
function ensure(ok,message){if(!ok)throw new RangeError(message);}
function local(root,name,ext){
  ensure(typeof name==='string' && name===name.trim() && name.length<=140 && !name.startsWith('.') &&
    !/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name) && !/^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(name)
    && ext.test(name),'文件需为工作区根目录内的有效文件名。');
  return path.join(root,name);
}
function snapshot(file){
  const a=fs.lstatSync(file);
  ensure(a.isFile() && a.nlink===1 && a.size<=limit,'输入必须是独立普通文件且不超过 96 MB。');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const data=fs.readFileSync(fd),b=fs.fstatSync(fd);
    ensure(a.ino===b.ino && a.dev===b.dev && a.mtimeMs===b.mtimeMs && a.size===data.length,'输入已改变。');
    return data;
  }finally{fs.closeSync(fd);}
}
const types={picture:/\.(png|jpe?g|bmp)$/i,replace:/\.(png|jpe?g|bmp)$/i,media:/\.(mp4|wav|mp3|m4a)$/i,theme:/\.thmx$/i};
const rect='name x y w h';
const style=rect+' rotation fill line text font size color bold align after';
const fields={
  slide:'background layout',delete:'',duplicate:'main_effects',order:'to',layout:'layout',master:'design',
  placeholder:'index '+style,text:style,shape:'type '+style,set:'id '+style,remove:'id',
  picture:'file '+rect+' rotation',replace:'file id',crop:'id left top right bottom',
  align:'ids mode',distribute:'ids mode',layer:'id mode',group:'ids name',ungroup:'id',merge:'ids mode',
  connector:rect+' from to',table:rect+' rows size',chart:rect+' type categories series',
  data:'id type categories series',smartart:rect+' id layout labels',theme:'file',palette:'colors',
  animate:'id effect order duration trigger click',transition:'effect duration',notes:'text',
  link:'id url',media:'file '+rect,inspect:'',drag:'frame moves',
};
function validateStep(s){
  ensure(typeof s?.op==='string' && Object.hasOwn(fields,s.op),'未知操作。');
  const allowed=new Set(['op','page',...fields[s.op].split(' ')]);
  ensure(Object.keys(s).every(k=>allowed.has(k)),'本步含不支持的参数。');
  const number=['x','y','w','h','rotation','size','duration','left','right','top','bottom','after'];
  for(const key of number)if(s[key]!==undefined)ensure(Number.isFinite(s[key]),'请使用数值尺寸或时长。');
  for(const key of ['layout','design','mode','effect','trigger','index','order','type'])
    if(allowed.has(key) && !(key==='layout' && (s.op==='slide'||s.id!==undefined)) && key!=='order')
      ensure(Number.isInteger(s[key]),'请提供对应的 Office 枚举或索引。');
  if(s.op==='order')ensure(Number.isInteger(s.to)&&s.to>0,'请提供目标页码。');
  if(s.op==='duplicate')ensure(s.main_effects===undefined||typeof s.main_effects==='boolean','main_effects 请填布尔值。');
  if(s.op==='drag'){
    ensure(typeof s.frame==='string'&&/^[a-f0-9]{64}$/i.test(s.frame)&&Array.isArray(s.moves)&&
      s.moves.length>0&&s.moves.length<=64,'请用上一份预览的 frame 和 1–64 个 moves。');
    for(const m of s.moves){
      ensure(m&&Object.keys(m).every(k=>['id','handle','to'].includes(k))&&
        (typeof m.id==='string'?m.id.trim():Number.isInteger(m.id)&&m.id>0)&&
        ['move','rotate','nw','ne','sw','se','layer'].includes(m.handle),'请核对对象编号和拖动手柄。');
      ensure(m.handle==='layer'?Number.isInteger(m.to)&&m.to>=1:
        Array.isArray(m.to)&&m.to.length===2&&m.to.every(n=>Number.isFinite(n)&&n>=0),
        'to 填预览像素 [x,y]，层级从底层 1 开始。');
    }
  }
  if(s.op==='animate'){
    ensure(s.order===undefined||Number.isInteger(s.order)&&s.order>0,'动画序号从 1 起。');
    if(s.trigger===4)ensure((typeof s.click==='string'?s.click.trim():Number.isInteger(s.click)&&s.click>0)&&s.order===undefined,
      '对象触发请指定 click 对象，不传主序号。');
    else ensure([1,2,3].includes(s.trigger)&&s.click===undefined,'触发方式请选 1–3，点击指定对象用 4。');
  }
  if(s.op==='set')ensure(Object.keys(s).some(k=>!['op','page','id'].includes(k)),'请指定修改内容。');
  if(s.op==='crop')ensure(['left','right','top','bottom'].some(k=>s[k]!==undefined),'请指定裁剪量。');
  if(s.op==='palette')ensure(Array.isArray(s.colors)&&s.colors.length>=1&&s.colors.length<=6,'请指定 1–6 个强调色。');
  if(s.op==='smartart'){
    ensure(Array.isArray(s.labels)&&s.labels.length>0&&s.labels.length<=200&&
      s.labels.every(t=>typeof t==='string'&&t.trim()),'请指定 1–200 个非空节点文字。');
    if(s.id===undefined)ensure(s.layout>0&&s.w>0&&s.h>0,'新图示需要版式和宽高。');
    else ensure((typeof s.id==='string'?s.id.trim():Number.isInteger(s.id)&&s.id>0)&&
      !['layout','x','y','w','h'].some(k=>Object.hasOwn(s,k)),'已有图示按编号改文字，位置和大小用 set。');
  }
  if(s.op==='chart'||s.op==='data'){
    ensure([4,5,51].includes(s.type) && Array.isArray(s.categories) && s.categories.length>0 &&
      Array.isArray(s.series) && s.series.length>0 && s.series.every(row=>Array.isArray(row?.values) &&
        row.values.length===s.categories.length && row.values.every(Number.isFinite)),'图表需要有效类型、分类和等长的数值数组。');
  }
}
function run(dir,signal,end){
  ensure(process.platform==='win32','演示文稿接口需要 Windows。');
  const file=fileURLToPath(new URL('./presentation.ps1',import.meta.url));
  const bin=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject)=>{
    // Cooperative stop between COM calls. Killing PowerShell would bypass Close/Quit.
    const cancel=()=>fs.writeFileSync(path.join(dir,'stop'),'');
    const timer=setTimeout(cancel,Math.max(1,end-Date.now()));
    signal?.addEventListener('abort',cancel,{once:true});
    execFile(bin,['-NoLogo','-NoProfile','-NonInteractive','-STA','-File',file,dir],
      {windowsHide:true,cwd:dir,maxBuffer:1024*1024},(err)=>{
        clearTimeout(timer);signal?.removeEventListener('abort',cancel);
        try{
          if(err)throw err;
          resolve(JSON.parse(fs.readFileSync(path.join(dir,'receipt.json'),'utf8').replace(/^\uFEFF/,'')));
        }catch{reject(new RangeError('演示程序没有回执，请检查安装和进程状态。'));}
      });
  });
}
export async function presentation(params,workspace,signal,execute=run){
  let dir,step=0;
  try{
    requireDuet();
    ensure(typeof workspace==='string' && path.isAbsolute(workspace),'需要工作区。');
    const root=fs.realpathSync(workspace);
    ensure(Object.keys(params.arguments||{}).every(k=>['input_file','steps','pdf','preview_page'].includes(k)),'演示文稿参数无效。');
    const {input_file,steps,pdf=false,preview_page}=params.arguments||{};
    ensure(Array.isArray(steps)&&steps.length>0&&steps.length<=200 && JSON.stringify(steps).length<=512000,'每批提交 1–200 步。');
    const requested=preview_page===undefined?[]:Array.isArray(preview_page)?preview_page:[preview_page];
    ensure(typeof pdf==='boolean' && (preview_page===undefined || requested.length>=1 && requested.length<=8 &&
      new Set(requested).size===requested.length && requested.every(n=>Number.isInteger(n)&&n>=1)),'预览请指定 1–8 个不同的正整数页码。');
    const output=local(root,params.outputFile,/\.pptx$/i);
    const stem=path.basename(output).slice(0,-5);
    const target=path.join(root,stem+'.pages');
    const pdfFile=path.join(root,stem+'.pdf');
    ensure(![output,target,...(pdf?[pdfFile]:[])].some(f=>fs.existsSync(f)),'同名文件或预览目录已存在，请换名。');
    const end=Date.now()+Math.min(600000,Math.max(1000,Number(params.timeout_ms)||180000));
    function check(){ensure(!signal?.aborted&&Date.now()<end,'已取消或超时，未交付。');}
    check();
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-ppt-'));
    const copies=new Map();
    function copy(name,ext){
      const file=local(root,name,ext);
      if(!copies.has(file)){
        const tmp=path.join(dir,'asset'+copies.size+path.extname(file));
        fs.writeFileSync(tmp,snapshot(file),{flag:'wx'});
        copies.set(file,tmp);
      }
      return copies.get(file);
    }
    const input=input_file===undefined?null:copy(input_file,/\.pptx$/i);
    const batch=steps.map((s,i)=>{
      step=i+1;
      validateStep(s);
      if(s.page!==undefined)ensure(Number.isInteger(s.page)&&s.page>0,'页码从 1 起。');
      if(['align','distribute','group','merge'].includes(s.op))
        ensure(Array.isArray(s.ids)&&s.ids.length>=2&&new Set(s.ids).size===s.ids.length,'需要不同的对象编号。');
      if(['remove','replace','set','crop','layer','ungroup','link','data','animate'].includes(s.op))
        ensure(typeof s.id==='string'?Boolean(s.id.trim()):Number.isInteger(s.id)&&s.id>0,'请传对象编号或名称。');
      ensure(s.op!=='link'||(typeof s.url==='string' && /^https:\/\/[^\s]+$/i.test(s.url)),'只可设置 HTTPS 链接。');
      const file=Object.hasOwn(types,s.op)?copy(s.file,types[s.op]):undefined;
      return {...s,file};
    });
    step=0;
    fs.writeFileSync(path.join(dir,'job.json'),JSON.stringify({input,steps:batch,pdf:pdf===true}));
    check();
    const receipt=await execute(dir,signal,end);
    if(!receipt.ok){
      const issue=receipt.error==='busy'||receipt.error==='user_instance'?'已有演示程序运行，为保护已打开的文件，本次停止。':
        receipt.error==='stale_preview'?'预览已变化，未拖动，请重新检查页面。':
        receipt.error==='smartart_layout_unavailable'?'隐藏实例不支持所选 SmartArt 版式。可用 layout 1 新建列表。':
        receipt.engine==='pptx'?'没有 PowerPoint 或 WPS，文件模式无法完成这一步。':receipt.error;
      return {...receipt,error:issue};
    }
    check();
    for(const [source,tmp] of copies)ensure(snapshot(source).equals(snapshot(tmp)),'来源文件已变化，停止交付。');
    const names=receipt.pages.map((_,i)=>'slide-'+(i+1)+'.png');
    const files=receipt.engine==='pptx'?[]:names;
    ensure(requested.every(n=>n<=names.length),'指定的预览页超出成品页数，未交付。');
    const last=receipt.steps?.at(-1)?.page;
    const previewPages=!files.length?[]:requested.length?requested:[files[last-1]?last:1];
    ensure(previewPages.reduce((size,n)=>size+fs.lstatSync(path.join(dir,files[n-1])).size,0)<=32*1024*1024,
      '预览合计超过 32 MB，请减少预览页。');
    const staged=fs.mkdtempSync(path.join(root,'.presentation-'));
    const links=[];
    try{
      for(const file of files)fs.writeFileSync(path.join(staged,file),snapshot(path.join(dir,file)),{flag:'wx'});
      const deliver=(from,to)=>{
        check();
        const data=snapshot(path.join(dir,from));
        const tmp=path.join(staged,from);
        fs.writeFileSync(tmp,data,{flag:'wx'});
        fs.linkSync(tmp,to);
        links.push([to,fs.statSync(tmp).ino]);
        fs.unlinkSync(tmp);
        ensure(snapshot(to).equals(data),'输出回读不一致。');
      };
      if(pdf)deliver('result.pdf',pdfFile);
      deliver('result.pptx',output);
      const stat=fs.statSync(output);
      const [image,...moreImages]=previewPages.map(n=>snapshot(path.join(staged,files[n-1])).toString('base64'));
      check();
      if(files.length){
        fs.mkdirSync(target);
        const folder=fs.lstatSync(target);
        try{
          for(const name of files){
            check();
            const file=path.join(target,name);
            fs.linkSync(path.join(staged,name),file);
            links.push([file,fs.statSync(path.join(staged,name)).ino]);
          }
        }catch(e){
          for(const [f,ino] of links)if(fs.lstatSync(f).ino===ino)fs.unlinkSync(f);
          links.length=0;
          if(fs.lstatSync(target).ino===folder.ino)fs.rmdirSync(target);
          throw e;
        }
      }
      return {...receipt,...(receipt.engine==='WPS'?{note:'未安装 PowerPoint，已用 WPS 接口。'}:{}),action:'ppt',image,created:true,verified:true,saveStamp:[stat.size,stat.mtimeMs,stat.ctimeMs].join(':'),
        previewPage:previewPages[0],previewPages,moreImages,previews:files.map(n=>path.join(stem+'.pages',n)),pdf:pdf?path.basename(pdfFile):undefined};
    }catch(e){
      for(const [f,ino] of links)if(fs.existsSync(f)&&fs.lstatSync(f).ino===ino)fs.unlinkSync(f);
      throw e;
    }finally{fs.rmSync(staged,{recursive:true,force:true});}
  }catch(e){
    return {ok:false,step,error:e instanceof RangeError?e.message:'无法读取或安全另存，请核对文件名、占用和可用空间。'};
  }finally{if(dir)fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});}
}
