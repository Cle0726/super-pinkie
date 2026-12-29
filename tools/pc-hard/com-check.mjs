import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';

if(process.platform!=='win32'||process.env.PINKIE_PC_DUET!=='1')throw Error('Windows COM required');
const workspaceDir=fs.mkdtempSync(path.join(os.tmpdir(),'pc-hard-geometry-'));
const proof='briefs/pc-hard-1228/';
const tool=createCuaComputerTool({workspaceDir},undefined,{},null);
const slide={op:'slide'};
const shape=(name,x)=>({op:'shape',type:1,name,x,y:130,w:70,h:60,fill:'#1B746A'});
const inspect={op:'inspect'};
async function run(name,steps){
  const res=await tool.execute(name,{action:'ppt',outputFile:name+'.pptx',arguments:{steps},timeout_ms:270000});
  const r=res.details;
  if(!r.ok)console.log(name,r.step,steps[r.step-1],r.error,r.line);
  return r;
}
async function geometry(){
  const steps=[slide,shape('anchor',100),shape('block',200)];
  for(let i=0;i<10;i++){
    const id='block';
    steps.push({op:'set',id,x:300+i*12,y:140+i*3},inspect,
      {op:'set',id,w:80+i*5,h:65+i*2},inspect,
      {op:'set',id,rotation:12+i*7},inspect,
      {op:'layer',id,mode:i%2?0:1},inspect);
  }
  const r=await run('geometry',steps);
  assert.equal(r.engine,'PowerPoint');assert.equal(r.ok,true);
  const checks=r.steps.filter(s=>s.read).map(s=>s.read.objects.find(o=>o.name==='block'));
  const rows=Array.from({length:10},(_,i)=>{
    const [move,size,rotate,layer]=checks.slice(i*4,i*4+4);
    const errors=[move.x-300-i*12,move.y-140-i*3,size.w-80-i*5,size.h-65-i*2,rotate.rotation-12-i*7,layer.z-(i%2?2:1)];
    assert.ok(errors.every(d=>Math.abs(d)<.01),JSON.stringify(errors));
    return {round:i+1,x:move.x,y:move.y,w:size.w,h:size.h,rotation:rotate.rotation,z:layer.z,errors};
  });
  fs.writeFileSync(proof+'geometry.json',JSON.stringify({engine:r.engine,mode:'COM',rows},null,2)+'\n');
  console.log('40 COM changes read back');
}
async function features(){
  // Tiny, silent PCM file. Embed only, never play it.
  const wav=Buffer.alloc(8044);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  fs.writeFileSync(path.join(workspaceDir,'silent.wav'),wav);
  const ids=['a','b','c'];
  const r=await run('features',[{op:'slide',layout:1},{op:'master',design:1},{op:'layout',layout:1},
    {op:'placeholder',index:1,text:'示例',size:36},{op:'duplicate'},{op:'delete',page:2},
    slide,...ids.map((id,i)=>shape(id,80+i*140)),{op:'align',ids,mode:1},{op:'distribute',ids,mode:0},
    {op:'group',ids,name:'group'},{op:'ungroup',id:'group'},{op:'connector',from:'a',to:'c',name:'link',x:80,y:60,w:250,h:40},
    {op:'link',id:'a',url:'https://example.org/'},{op:'remove',id:'link'},
    {op:'picture',name:'image',file:'a.png',x:30,y:210,w:300,h:169},
    {op:'replace',id:'image',file:'b.png'},{op:'crop',id:'image',left:4,right:4},
    {op:'merge',ids:['a','b'],mode:1},{op:'media',name:'audio',file:'silent.wav',x:680,y:100,w:50,h:50},
    slide,{op:'chart',name:'chart',x:50,y:40,w:590,h:298,type:51,categories:['A','B'],series:[{name:'value',values:[2,4]}]},
    {op:'data',id:'chart',type:4,categories:['C','D'],series:[{name:'updated',values:[7,9]}]}]);
  assert.equal(r.ok,true);
  assert.ok(r.pages[1].objects.some(o=>o.type===16 && o.name==='audio'));
  assert.deepEqual(r.pages.at(-1).objects[0].series[0].values,[7,9]);
  fs.writeFileSync(proof+'features.json',JSON.stringify(r,null,1)+'\n');
  console.log('COM batch',r.steps.length);
}
async function smartart(){
  const labels=['提出问题','收集证据','复核结论'];
  const r=await run('smartart',[slide,{op:'smartart',name:'流程',layout:1,labels:['A','B','C'],x:100,y:100,w:650,h:180},
    inspect,{op:'smartart',id:'流程',labels}]);
  assert.equal(r.ok,true);
  assert.deepEqual(r.steps[2].read.objects[0].labels,['A','B','C']);
  assert.deepEqual(r.pages[0].objects[0].labels,labels);
  assert.equal(r.pages[0].objects[0].type,24);
  fs.writeFileSync(proof+'smartart.json',JSON.stringify(r,null,1)+'\n');
  fs.copyFileSync(path.join(workspaceDir,'smartart.pages/slide-1.png'),proof+'smartart.png');
  fs.copyFileSync(path.join(workspaceDir,'smartart.pptx'),proof+'smartart.pptx');
}
async function interactive(){
  // Generate a one-second silent test clip in the private workspace.
  execFileSync('python',['-c',`import cv2,numpy as np
out=cv2.VideoWriter('dot.mp4',cv2.VideoWriter_fourcc(*'mp4v'),12,(320,180))
assert out.isOpened()
for i in range(12):
    frame=np.full((180,320,3),(91,66,19),dtype=np.uint8)
    cv2.circle(frame,(40+20*i,90),22,(95,200,250),-1)
    out.write(frame)
out.release()`],{cwd:workspaceDir,windowsHide:true});
  const r=await run('interactive',[slide,
    {...shape('button',80),text:'单击',w:130,color:'#FFFFFF',size:22},
    {...shape('answer',300),text:'答案',w:130,color:'#FFFFFF',size:22},
    {op:'animate',id:'answer',trigger:4,click:'button',effect:10,duration:.5},
    {op:'media',file:'dot.mp4',name:'video',x:80,y:235,w:320,h:180}]);
  assert.equal(r.ok,true);
  const p=r.pages[0];
  assert.ok(p.objects.some(o=>o.name==='video'&&o.type===16));
  assert.deepEqual(p.interactive.find(e=>e.id===p.objects[1].id),
    {id:p.objects[1].id,click:p.objects[0].id,effect:10,trigger:4});
  assert.ok(p.interactive.some(e=>e.id===p.objects[2].id&&e.click===e.id&&e.trigger===4));
  fs.writeFileSync(proof+'interactive.json',JSON.stringify(r,null,1)+'\n');
  fs.copyFileSync(path.join(workspaceDir,'interactive.pptx'),proof+'interactive.pptx');
  fs.copyFileSync(path.join(workspaceDir,'interactive.pages/slide-1.png'),proof+'interactive.png');
}
async function fileEdits(){
  const script=path.resolve('tools/pc-hard/file-check.ps1');
  const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',script,workspaceDir],
    {cwd:workspaceDir,windowsHide:true,encoding:'utf8'});
  const fallback=JSON.parse(raw.replace(/^\uFEFF/,''));
  assert.ok(fallback.ok);
  const reply=await tool.execute('reopen',{action:'ppt',outputFile:'reopened.pptx',arguments:{
    input_file:'result.pptx',steps:[{op:'inspect',page:1},{op:'inspect',page:2}],preview_page:[1,2]}});
  const r=reply.details;
  assert.ok(r.ok&&r.engine==='PowerPoint',JSON.stringify(r));
  assert.equal(r.pages.length,2);
  for(const [i,p] of r.pages.entries()){
    assert.equal(p.objects.length,2);
    for(const [j,o] of p.objects.entries()){
      const expected=fallback.pages[i].objects[j];
      for(const key of ['name','z','text','rotation','x','y','w','h'])assert.equal(o[key],expected[key],key);
    }
  }
  const dir=path.join(proof,'file-edits');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'readback.json'),JSON.stringify({fallback,reopened:r.pages},null,1)+'\n');
  for(const file of ['result.pptx','reopened.pages'])
    fs.cpSync(path.join(workspaceDir,file),path.join(dir,file),{recursive:true});
}
async function theme(){
  // Author the test theme from scratch in a separate, hidden instance.
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-STA','-Command',`
    $ErrorActionPreference='Stop'
    if(Get-Process POWERPNT,wpp -ErrorAction SilentlyContinue){throw 'busy'}
    $p=New-Object -ComObject PowerPoint.Application
    if($p.Visible -ne 0 -or $p.Presentations.Count){throw 'busy'}
    try{
      $deck=$p.Presentations.Add(0)
      $slide=$deck.Slides.Add(1,12)
      $slide.Design.SlideMaster.Theme.ThemeColorScheme.Colors(5).RGB=0x5C4433
      $deck.SaveAs((Join-Path $PWD 'unique.thmx'),31)
    }finally{
      if($deck){$deck.Saved=-1;$deck.Close()}
      if(!$p.Visible -and !$p.Presentations.Count){$p.Quit()}
    }`],{cwd:workspaceDir,windowsHide:true});
  await new Promise(resolve=>setTimeout(resolve,2000));
  const r=await run('theme',[slide,{op:'theme',file:'unique.thmx'},shape('block',150)]);
  assert.equal(r.ok,true);
  const accent=execFileSync('python',['-c',`from zipfile import ZipFile
from xml.etree import ElementTree as ET
with ZipFile("theme.pptx") as z:
    root=ET.fromstring(z.read("ppt/theme/theme1.xml"))
    print(root.find(".//{*}accent1/{*}srgbClr").get("val"))`],{cwd:workspaceDir,windowsHide:true,encoding:'utf8'}).trim();
  assert.equal(accent,'33445C');
  fs.writeFileSync(proof+'theme.json',JSON.stringify({engine:r.engine,steps:r.steps,accent},null,2)+'\n');
}
async function previews(){
  const name='course.pptx',source=path.join(workspaceDir,name);
  fs.copyFileSync(proof+'decks/'+name,source);
  const before=fs.readFileSync(source);
  const pages=[1,2,3,4,5,6];
  const reply=await tool.execute('inspect-pages',{action:'ppt',outputFile:'proof.pptx',arguments:{
    input_file:name,preview_page:pages,steps:pages.map(page=>({...inspect,page}))}});
  assert.equal(reply.details.ok,true,reply.details.error);
  assert.equal(reply.details.engine,'PowerPoint');
  assert.deepEqual(reply.details.previewPages,pages);
  assert.equal(reply.content.length,7);
  assert.ok(!reply.content[0].text.includes('iVBORw0'));
  const verified=pages.map(n=>{
    const frame=reply.content[n];
    assert.equal(frame.type,'image');
    const png=fs.readFileSync(path.join(workspaceDir,reply.details.previews[n-1]));
    assert.ok(png.equals(Buffer.from(frame.data,'base64')));
    return {page:n,bytes:png.length,matched:true,warnings:reply.details.pages[n-1].warnings};
  });
  assert.ok(before.equals(fs.readFileSync(source)));
  fs.writeFileSync(proof+'previews.json',JSON.stringify({sourceUnchanged:true,engine:reply.details.engine,verified},null,2)+'\n');
}
async function failure(){
  const r=await run('failure',[slide,shape('x',50),{op:'set',id:'absent',x:100},{op:'delete'}]);
  assert.equal(r.ok,false);assert.equal(r.step,3);assert.equal(r.steps.length,2);
  assert.equal(fs.existsSync(path.join(workspaceDir,'failure.pptx')),false);
  fs.writeFileSync(proof+'failure.json',JSON.stringify(r,null,1)+'\n');
}
try{
  for(const [i,name] of ['a.png','b.png'].entries())fs.copyFileSync(proof+'decks/course.pages/slide-'+(i+1)+'.png',path.join(workspaceDir,name));
  for(const check of [geometry,failure,features,smartart,interactive,previews,theme,fileEdits]){
    if(!process.argv[2]||process.argv[2]===check.name){
      await check();
      await new Promise(resolve=>setTimeout(resolve,1600));
    }
  }
}finally{fs.rmSync(workspaceDir,{recursive:true,force:true,maxRetries:3});}
