// Separate phases let a reviewer choose destinations from the exported preview.
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

if(process.platform!=='win32'||process.env.PINKIE_PC_DUET!=='1')throw Error('Windows test only');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-handles-'));
const dir=fileURLToPath(new URL('../../briefs/pc-hard-1228/handles/',import.meta.url));
const tool=createCuaComputerTool({workspaceDir:root,sessionKey:'isolated-review'},undefined,{},null);
fs.mkdirSync(dir,{recursive:true});
const count=10;
async function execute(name,steps,input_file){
  const response=await tool.execute(name,{action:'ppt',outputFile:name+'.pptx',arguments:{input_file,steps},timeout_ms:240000});
  if(!response.details.ok)console.log(name,response.details.step,response.details.move,response.details.error,response.details.line);
  return response;
}
function save(name,r){
  const {details:d,content}=r;
  assert.ok(d.ok&&d.engine==='PowerPoint');
  assert.equal(d.pages.length,count);
  assert.deepEqual(Buffer.from(content[1].data,'base64'),fs.readFileSync(path.join(root,d.previews[d.previewPage-1])));
  fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(d,null,1)+'\n');
  for(const suffix of ['.pptx','.pages'])fs.cpSync(path.join(root,name+suffix),path.join(dir,name+suffix),{recursive:true});
}
async function prepare(){
  const steps=[];
  const shape=(name,type,x,y,w,h,fill,rotation=0)=>({op:'shape',name,type,x,y,w,h,fill,rotation});
  for(let i=0;i<count;i++){
    steps.push({op:'slide',background:'#F5F3EA'},
      {op:'text',name:'heading',text:'形状练习     /     '+String(i+1).padStart(2,'0'),x:52,y:30,w:830,h:60,size:26,bold:true,color:'#163E42'},
      shape('panel',1,52,115,856,352,'#143F46'),
      shape('disc',9,106+i*5,164,106,106,'#FFA65D'),
      shape('bar',1,340,178,60+i,93,'#85D7BC',15+i),
      shape('needle',33,600,216,136,54,'#F7EFDE'),
      shape('cover',1,606,315,108,65,'#587C84'),
      shape('badge',9,628,300,74,74,'#EA7153'));
  }
  const r=await execute('before',steps);
  save('before',r);
  console.log(JSON.stringify(r.details.pages[0]));
}
async function edit(){
  const original=fs.readFileSync(path.join(dir,'before.pptx'));
  fs.writeFileSync(path.join(root,'source.pptx'),original);
  const src=JSON.parse(fs.readFileSync(path.join(dir,'before.json')));
  const moves=JSON.parse(fs.readFileSync(path.join(dir,'review.json')));
  const steps=src.pages.map(({frame,page})=>({op:'drag',frame,page,moves}));
  const r=await execute('after',steps,'source.pptx');
  const d=r.details;
  assert.ok(d.ok);
  const rows=d.pages.map((p,i)=>{
    const get=(page,id)=>page.objects.find(o=>o.name===id);
    const errors=moves.map(({id,handle,to})=>{
      const a=get(src.pages[i],id),b=get(p,id);
      const rad=b.rotation*Math.PI/180;
      const cx=b.x+b.w/2,cy=b.y+b.h/2;
      const dist=(x,y)=>Math.hypot(x*p.pixels[0]/d.width-to[0],y*p.pixels[1]/d.height-to[1]);
      if(handle==='move')return dist(cx,cy);
      if(handle==='layer')return Math.abs(b.z-to);
      if(handle==='rotate'){
        const deg=Math.atan2(to[0]*d.width/p.pixels[0]-cx,cy-to[1]*d.height/p.pixels[1])*180/Math.PI;
        return Math.abs((b.rotation-deg+540)%360-180);
      }
      const sx=handle.endsWith('e')?1:-1,sy=handle.startsWith('s')?1:-1;
      const corner=(o,sign)=>[o.x+o.w/2+sign*(sx*o.w*Math.cos(rad)-sy*o.h*Math.sin(rad))/2,
        o.y+o.h/2+sign*(sx*o.w*Math.sin(rad)+sy*o.h*Math.cos(rad))/2];
      const anchor=corner(a,-1),actual=corner(b,-1);
      return Math.max(dist(...corner(b,1)),Math.hypot(...anchor.map((x,j)=>(x-actual[j])*p.pixels[j]/[d.width,d.height][j])));
    });
    assert.ok(errors.every(e=>e<=.15),JSON.stringify(errors));
    return {page:p.page,errors};
  });
  assert.ok(original.equals(fs.readFileSync(path.join(root,'source.pptx'))));
  save('after',r);
  fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify({mode:'COM preview',sourceUnchanged:true,moves,rows},null,2)+'\n');
  console.log('Max errors',moves.map((_,i)=>Math.max(...rows.map(r=>r.errors[i]))));
}
async function stale(){
  fs.copyFileSync(path.join(dir,'before.pptx'),path.join(root,'source.pptx'));
  const {frame}=JSON.parse(fs.readFileSync(path.join(dir,'before.json'))).pages[0];
  const r=await execute('stale',[{op:'set',page:1,id:'disc',x:301},
    {op:'drag',frame,page:1,moves:[{id:'disc',handle:'move',to:[402,350]}]},{op:'delete',page:2}],'source.pptx');
  assert.equal(r.details.step,2);assert.equal(r.details.ok,false);
  assert.match(r.details.error,/预览已变化/);
  assert.ok(!fs.existsSync(path.join(root,'stale.pptx')));
  fs.writeFileSync(path.join(dir,'stale.json'),JSON.stringify(r.details,null,1)+'\n');
}
try{
  await ({prepare,edit,stale})[process.argv[2]]();
}finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3});}
