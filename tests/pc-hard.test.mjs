import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {dragPlan,pathDrag} from '../services/mode-architecture/path-drag.mjs';
import {presentation} from '../services/mode-architecture/presentation.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {controlHint} from '../services/mode-architecture/parallel-control.mjs';
import {routeSkills} from '../services/mode-architecture/skill-routes.mjs';

const a={pid:23,window_id:32,window_title:'Board'};
const b={...a,window_id:44};
const frame={width:100,height:120,left:-1050,top:40,digest:'abc',data:'png'};
const points=[{x:2,y:10,pause:500},{x:40,y:80,ms:900,pause:320},{x:90,y:79}];
const out='final.pptx';
function folder(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pc-hard-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('default off covers file, capture, gesture, hints and skills',async()=>{
  const tool=createCuaComputerTool({},undefined,{},null);
  delete process.env.PINKIE_PC_DUET;
  try{
    for(const action of ['window_path','window_path_view','ppt']){
      const r=await tool.execute('x',{action});
      assert.equal(r.isError,true);
      assert.match(JSON.stringify(r),/未开启/);
    }
    assert.doesNotMatch(tool.description,/window_path|action=ppt/);
    assert.equal(controlHint('做一份 PPT','win32'),'');
    assert.ok(!routeSkills(['document'],'做一份 PPT').some(r=>r.skill==='pinkie-desktop'));
  }finally{process.env.PINKIE_PC_DUET='1';}
  assert.match(controlHint('做一份 PPT','win32'),/ppt/);
  assert.match(controlHint('拖动时间轴片段','win32'),/window_path/);
  assert.ok(routeSkills(['document'],'做一份 PPT').some(r=>r.skill==='pinkie-desktop'));
});
test('bounded, physical multi-leg plan preserves modifiers, pauses and target pixels',()=>{
  const args={path:points,button:'right',keys:['Ctrl','Shift','Alt'],expect:{x:1,y:2,color:'#FF1005'}};
  const job=dragPlan(args,frame);
  assert.deepEqual(job.keys,[17,16,18]);assert.equal(job.right,true);
  assert.equal(job.expect.rgb,0xff1005);assert.equal(job.duration,2120);assert.equal(job.borrow,false);
  for(const bad of [{keys:['F4']},{borrow:1,path:[]},{path:[points[0],{x:100,y:2}]},
    {path:[points[0],{x:1,y:-1}]},{path:[points[0],{x:1,y:1,ms:1e9}]},{button:'middle'},
    {path:[points[0],{x:1,y:1,target:true}]},{undo:true},{control:{id:'x',pattern:'click'}},
    {borrow:'true'},{path:[points[0],{x:1,y:1,target:'false'}]}])
    assert.throws(()=>dragPlan({...args,...bad},frame));
  for(const control of [{pattern:'scroll',value:101},{pattern:'message',value:1.5}])
    assert.throws(()=>dragPlan({path:points,control},frame));
  assert.equal(dragPlan({borrow:true,undo:true},frame).undo,true);
  assert.equal(dragPlan({path:points,control:{id:'Zoom',pattern:'range',value:70}},frame).value,70);
});
test('moving a window requires explicit background scope, no replay or colour proof',()=>{
  const args={path:points.slice(0,2),control:{window:true,pattern:'move'}};
  assert.equal(dragPlan(args,frame).windowTransform,true);
  for(const opts of [{borrow:true},{expect:{x:0,y:0,color:'#ffffff'}},{path:points},
    {control:{window:true,id:'x',pattern:'move'}},{control:{window:true,pattern:'rotate',value:24}}])
    assert.throws(()=>dragPlan({...args,...opts},frame));
});
test('virtual desktop normalization round-trips negative origins and very wide displays',
  {skip:process.platform!=='win32'},()=>{
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
      $ErrorActionPreference='Stop'
      Add-Type -Path ./services/mode-architecture/PathDrag.cs -ReferencedAssemblies System.Windows.Forms,System.Drawing,UIAutomationClient,UIAutomationTypes,WindowsBase
      foreach($width in 1920,7680,49152,65536){
        $desktop=[Drawing.Rectangle]::new(-3840,-2160,$width,4320)
        foreach($x in 0,1,8,907,($width-1)){
          $p=[Drawing.Point]::new(($x-3840),-204)
          $v=[PathDrag]::Absolute($p,$desktop)
          if([Math]::Floor($v.X*$width/65536) -ne $x -or [Math]::Floor($v.Y*4320/65536) -ne 1956){throw 'roundtrip'}
        }
      }`],{windowsHide:true});
  });
test('receipts expire on replacement, session change, interruption and first attempted write',async()=>{
  const owner={driver:{epoch:1},sessionKey:'one'};
  const log=[];
  const send=async job=>{log.push(job);return job.view?frame:{sent:true,confirmed:false,changed:true};};
  const call=(action,args,who=owner)=>pathDrag({},action,args,who,Date.now()+30000,send);
  const view=async args=>(await call('window_path_view',args)).capture_id;
  const drag=(capture_id,extra={},who)=>call('window_path',{capture_id,path:points,...extra},who);
  await assert.rejects(view({...a,window_title:'密码'}));assert.equal(log.length,0);
  const old=await view(a),next=await view(a);
  await assert.rejects(drag(old));await assert.rejects(drag(next,{}, {...owner,sessionKey:'two'}));
  owner.driver.epoch++;await assert.rejects(drag(next));
  const src=await view(a),dst=await view(b);
  const reply=await drag(src,{destination_id:dst,path:[points[0],{...points[1],target:true}]});
  assert.equal(reply.ok,false);assert.equal(log.at(-1).source.left,-1050);
  assert.equal(log.at(-1).destination.window_id,44);
  await assert.rejects(drag(src));await assert.rejects(drag(dst));
  assert.equal(log.filter(j=>!j.view).length,1);
});
test('post-drag preview must match the exact target digest, never retry uncertain input',async()=>{
  const owner={driver:{epoch:1},sessionKey:'one'};
  for(const change of [false,true]){
    let writes=0,views=0;
    const data=Buffer.from('png').toString('base64');
    const digest=createHash('sha256').update('png').digest('base64');
    const send=async job=>{
      if(job.view){views++;return frame;}
      assert.equal(job.preview,true);
      return {sent:++writes>0,confirmed:false,changed:true,data,after:change?'different':digest};
    };
    const call=(action,args)=>pathDrag({},action,args,owner,Date.now()+30000,send);
    const {capture_id}=await call('window_path_view',a);
    const r=await call('window_path',{capture_id,path:points});
    assert.equal(r.image?.data,change?undefined:data);assert.equal(writes,1);assert.equal(r.ok,false);
    assert.equal(views,1);assert.equal(r.data,undefined);
  }
});
test('PPT bridge refuses aliases, unsafe media, invalid steps, cancellation and output races',async t=>{
  const dir=folder(t);
  const input=path.join(dir,'source.pptx');
  fs.writeFileSync(input,'original');
  const base={outputFile:out,arguments:{input_file:'source.pptx',steps:[{op:'inspect'}]}};
  let runs=0;
  const invoke=(args,execute=async()=>{runs++;throw Error();},signal)=>presentation(args,dir,signal,execute);
  for(const outputFile of ['source.pptx','..\\evil.pptx','bad.pdf','C:foo.pptx'])
    assert.equal((await invoke({...base,outputFile})).ok,false);
  for(const bad of [{op:'link',id:1,url:'file://anything'},{op:'media',file:'../test.wav'},{op:'unknown'},{op:'set'},{op:'set',id:1,misspelled:2},{op:'chart',type:51,series:[]},{op:'order',to:0},{op:'merge',ids:[1,1]},
    {op:'smartart',layout:1,labels:['A']},{op:'smartart',id:1,labels:[true]},{op:'smartart',id:1,layout:1,labels:['B']},
    {op:'animate',id:1,effect:10,trigger:4},{op:'animate',id:1,effect:10,trigger:1,click:2},
    {op:'duplicate',main_effects:'false'}])
    assert.equal((await invoke({...base,arguments:{steps:[{op:'slide'},bad]}})).step,2);
  assert.equal((await invoke(base,undefined,AbortSignal.abort())).ok,false);
  assert.equal(runs,0);
  const fake=async temp=>{
    const job=JSON.parse(fs.readFileSync(path.join(temp,'job.json')));
    assert.notEqual(job.input,input);assert.equal(fs.readFileSync(job.input,'utf8'),'original');
    fs.writeFileSync(path.join(temp,'result.pptx'),'new');
    fs.writeFileSync(path.join(temp,'slide-1.png'),'png');
    fs.writeFileSync(path.join(temp,'slide-2.png'),'second');
    return {engine:'PowerPoint',ok:true,pages:[{},{}],steps:[{page:2}]};
  };
  const result=await invoke(base,async tmp=>{
    fs.writeFileSync(path.join(dir,out),'competitor');
    return fake(tmp);
  });
  assert.equal(result.ok,false);assert.equal(fs.readFileSync(path.join(dir,out),'utf8'),'competitor');
  assert.equal(fs.existsSync(path.join(dir,'final.pages')),false);
  fs.unlinkSync(path.join(dir,out));
  const preview=preview_page=>invoke({...base,outputFile:'review.pptx',arguments:{...base.arguments,preview_page}},fake);
  for(const bad of [[],[1,1],[0,1],3,[1,2,3,4,5,6,7,8,9]]){
    assert.equal((await preview(bad)).ok,false);
    assert.equal(fs.existsSync(path.join(dir,'review.pptx')),false);
  }
  const review=await preview([2,1]);
  assert.deepEqual(review.previewPages,[2,1]);
  assert.deepEqual([review.image,...review.moreImages].map(data=>Buffer.from(data,'base64').toString()),['second','png']);
  const valid=await invoke(base,fake);
  assert.equal(valid.verified,true);assert.equal(valid.previews.length,2);assert.equal(valid.previewPage,2);
  assert.equal(Buffer.from(valid.image,'base64').toString(),'second');
  assert.equal(fs.readFileSync(input,'utf8'),'original');
  assert.equal(fs.readFileSync(path.join(dir,out),'utf8'),'new');
});
test('file-only fallback reads its own new and edited slides, fails unsupported work at correct step',
  {skip:process.platform!=='win32'},t=>{
    const dir=folder(t);
    const run=steps=>{
      fs.writeFileSync(path.join(dir,'job.json'),JSON.stringify({steps}));
      return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; & ./services/mode-architecture/pptx-file.ps1 $env:TEST_SLIDE | ConvertTo-Json -Depth 8 -Compress'],
        {env:{...process.env,TEST_SLIDE:dir},windowsHide:true,encoding:'utf8'}).replace(/^\uFEFF/,''));
    };
    const r=run([{op:'slide'},{op:'text',name:'note',text:'初稿',x:5,y:10,w:320,h:60},{op:'set',id:'note',text:'修订 & 核验'}]);
    assert.equal(r.pages[0].objects[0].text,'修订 & 核验');
    // A deck without a master and layout can parse locally but fails in PowerPoint.
    const inspect=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead((Join-Path $env:TEST_SLIDE result.pptx)); try{$z.Entries.FullName}finally{$z.Dispose()}'],
      {env:{...process.env,TEST_SLIDE:dir},windowsHide:true,encoding:'utf8'});
    for(const part of ['slideLayouts/slideLayout1.xml','slideMasters/slideMaster1.xml','theme/theme1.xml','slides/_rels/'])
      assert.ok(inspect.includes('ppt/'+part));
    fs.unlinkSync(path.join(dir,'result.pptx'));
    assert.equal(run([{op:'slide'},{op:'animate'}]).step,2);
  });
test('file-only page edits retain independent copies, transforms, layer order and step receipts',
  {skip:process.platform!=='win32'},t=>{
    const dir=folder(t);
    const script=new URL('../tools/pc-hard/file-check.ps1',import.meta.url);
    const result=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',
      decodeURIComponent(script.pathname.slice(1)),dir],{windowsHide:true,encoding:'utf8'});
    const r=JSON.parse(result.replace(/^\uFEFF/,''));
    assert.equal(r.ok,true,JSON.stringify(r));
    assert.equal(r.steps.length,11);
    assert.deepEqual(r.steps[7].read.objects.map(s=>s.name),['dot','headline']);
    assert.equal(r.pages.length,2);
    assert.equal(r.pages[0].objects[0].rotation,23);
    assert.equal(r.pages[0].objects[0].x,490);
    assert.equal(r.pages[0].objects[1].text,'修订页');
    assert.equal(r.pages[1].objects[0].text,'初稿页');
    assert.equal(r.pages[1].objects[1].rotation,0);
  });
test('preview edits reject bad frame, corner, ordinal or coordinates before launching Office',async t=>{
  const dir=folder(t);
  const move={id:'disc',handle:'move',to:[150,200]};
  const op={op:'drag',page:1,frame:'a'.repeat(64),moves:[move]};
  let calls=0;
  for(const change of [{frame:''},{moves:[]},{moves:[{...move,to:[-1,0]}]},
    {moves:[{...move,handle:'layer'}]},{moves:[{...move,handle:'west'}]},
    {moves:[{...move,to:[1,NaN]}]},{moves:[{...move,id:''}]}]){
    const reply=await presentation({outputFile:out,arguments:{steps:[{...op,...change}]}},dir,null,async()=>{calls++;});
    assert.equal(reply.step,1);
    assert.equal(reply.ok,false);
  }
  assert.equal(calls,0);
});
test('PowerPoint preview edits retain frame identity, rotated anchors and layer order after reopen',()=>{
  const read=name=>fs.readFileSync(new URL('../briefs/pc-hard-1228/handles/'+name,import.meta.url));
  const result=JSON.parse(read('result.json'));
  assert.equal(result.rows.length,10);
  assert.ok(result.sourceUnchanged);
  for(const name of ['before','after']){
    const pages=JSON.parse(read(name+'.json')).pages;
    assert.equal(pages.length,10);
    for(const p of pages){
      assert.equal(p.frame,createHash('sha256').update(read(name+'.pages/slide-'+p.page+'.png')).digest('hex').toUpperCase());
      assert.deepEqual(p.pixels,[1280,720]);
      assert.equal(p.objects.find(o=>o.name==='badge').z,name==='before'?7:6);
    }
  }
  assert.ok(result.rows.every(r=>r.errors.length===4&&r.errors.every(e=>e>=0&&e<.001)));
  const stale=JSON.parse(read('stale.json'));
  assert.equal(stale.step,2);assert.equal(stale.ok,false);assert.equal(stale.steps.length,1);
});
test('PowerPoint receipts reflect persisted values, fixed overlap and animation triggers',()=>{
  const read=name=>JSON.parse(fs.readFileSync(new URL('../briefs/pc-hard-1228/decks/'+name+'.json',import.meta.url),'utf8'));
  const course=read('course'),motion=read('motion');
  assert.equal(course.engine,'PowerPoint');assert.equal(course.pages.length,6);
  assert.deepEqual(course.pages[2].objects.find(o=>o.series).series[0].values,[13,18,15]);
  assert(read('before').pages[0].warnings.some(s=>s.startsWith('overlap/')));
  for(const deck of [course,read('revised'),motion])assert.ok(deck.pages.every(p=>!p.warnings.length));
  assert.deepEqual(motion.pages[0].effects.map(e=>e.trigger),[1,3,2]);
  assert.equal(motion.pages[1].transition,3954);
  assert.deepEqual(motion.pages[1].effects,[]);
  const diagram=read('../smartart');
  assert.deepEqual(diagram.steps[2].read.objects[0].labels,['A','B','C']);
  assert.equal(diagram.pages[0].objects[0].type,24);
  assert.deepEqual(diagram.pages[0].objects[0].labels,['提出问题','收集证据','复核结论']);
  const page=read('../interactive').pages[0];
  assert.deepEqual(page.interactive.find(e=>e.id===3),{id:3,click:2,effect:10,trigger:4});
  assert.ok(page.objects.some(o=>o.name==='video'&&o.type===16));
});
