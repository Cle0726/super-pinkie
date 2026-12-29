import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';

if(process.platform!=='win32'||process.env.PINKIE_PC_DUET!=='1')throw Error('Needs isolated Windows COM');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ppt-proof-'));
const proof=path.resolve(process.argv[3]||'briefs/pc-hard-1228/decks');
const tool=createCuaComputerTool({workspaceDir:root},undefined,{},null);
const ink='#123F3C',paper='#F8F6ED',green='#08685F',mint='#A8E2CA',amber='#FFB755',red='#DD5439';
const slide=(background=paper)=>({op:'slide',background});
const text=(name,value,x,y,w,h,size,color=ink,bold=false)=>({op:'text',name,text:value,x,y,w,h,size,font:'Microsoft YaHei',color,bold});
const box=(name,x,y,w,h,fill,type=1)=>({op:'shape',type,name,x,y,w,h,fill});
const heading=(n,title)=>[slide(),text('section','视觉传达实验室     /     信息设计',52,34,620,31,15,green,true),
  text('folio',n+'    /    06',808,34,120,30,15,green),box('rule',52,74,856,1,green),
  text('headline',title,52,94,855,64,34,ink,true)];
const note=t=>({op:'notes',text:t});
const palette={op:'palette',colors:[green,red,amber,mint,ink,'#A6B7A3']};
const hold=ms=>new Promise(r=>setTimeout(r,ms));
async function make(name,steps,input_file,pdf=false){
  const outputFile=name+'.pptx';
  const res=await tool.execute(name,{action:'ppt',outputFile,arguments:{steps,input_file,pdf},timeout_ms:300000});
  const r=res.details;
  if(!r.ok){console.error(name,r.step,steps[r.step-1]?.op,r.error,r.line);throw Error('COM failed');}
  assert.equal(r.engine,'PowerPoint');assert.equal(r.steps.length,steps.length);
  assert.equal(res.content[1].type,'image');
  console.log(name,r.pages.length,r.pages.map(p=>p.warnings));
  fs.writeFileSync(path.join(root,name+'.json'),JSON.stringify(r,null,1));
  await hold(1400);
  return r;
}
async function course(){
  await make('study',[slide(ink),box('sky',0,0,960,540,ink),
    ...Array.from({length:12},(_,i)=>box('disc'+i,34+i*68,117+65*Math.cos(i*.59),175,175,[green,mint,paper,amber,red][i%5],9)),
    ...Array.from({length:12},(_,i)=>box('sample'+i,34+i*68,422,52,12,[green,mint,paper,amber,red][i%5]))]);
  fs.copyFileSync(path.join(root,'study.pages','slide-1.png'),path.join(root,'study.png'));
  const result=await make('course',[
    slide(ink),palette,text('eyebrow','信息设计    /    课程实验报告                                      COLOR STUDY     01',52,40,870,32,16,mint,true),
    text('title','颜色如何引导视线？',52,108,880,98,55,paper,true),
    text('subtitle','用一次读图实验，比较三种强调方式',52,218,825,50,24,paper),
    {op:'picture',file:'study.png',name:'色彩习作',x:52,y:287,w:401,h:225},
    text('credit','视觉传达实验室',568,363,340,43,23,mint,true),
    text('scope','课堂示例数据  ·  每组 20 人',568,414,350,38,17,paper),
    note('样本和实验结果均为教学演示，不代表实际人群。'),
    ...heading('02','先看三秒，再指出最高的那根柱子'),
    ...['同色','单色强调','多色强调'].flatMap((t,i)=>[
      text('label'+i,t,52+i*296,196,256,51,24,green,true),
      ...[60,87,123,74,81].map((v,j)=>box('bar'+i+j,52+i*296+j*44,405-v,30,v,i===0?green:i===1?(j===2?red:'#A3BAB2'):[green,amber,red,'#7085BF',mint][j])),
      box('axis'+i,52+i*296,405,208,1,ink)]),
    text('instruction','三组看到的数据和排列完全相同，只有颜色不同。',52,450,853,50,19),
    ...heading('03','单色强调组答对了 18 次'),
    {op:'chart',name:'答对人数',type:51,x:52,y:182,w:525,h:294,categories:['同色','单色强调','多色强调'],series:[{name:'答对人数',values:[13,18,15],color:green}]},
    text('metric','90%',622,205,287,100,68,green,true),text('caption','单色强调组正确率',626,313,278,38,20,ink,true),
    text('comparison','比同色组高 25 个百分点。',626,371,284,75,18),
    ...heading('04','正确率提高，答题也更快'),
    {op:'table',name:'分组数据',x:52,y:185,w:856,h:212,rows:[['呈现方式','答对人数','正确率','用时中位数'],['同色','13 / 20','65%','4.8 秒'],['单色强调','18 / 20','90%','3.1 秒'],['多色强调','15 / 20','75%','4.2 秒']]},
    text('source','计时从图表出现开始，到参与者第一次作答为止。',52,442,855,46,18),
    ...heading('05','只给需要注意的部分上色'),
    {op:'picture',file:'study.png',name:'色序示例',x:52,y:188,w:465,h:262},
    text('first','01    先定问题',559,188,346,45,23,green,true),text('q','读者需要比较哪两个数？',559,241,346,53,18),
    text('second','02    再减颜色',559,314,346,45,23,green,true),text('tip','把次要信息调成灰色，\n为重点保留一种高对比色。',559,366,346,86,18),
    slide(ink),text('kicker','06    /    实验小结',52,50,725,36,18,mint,true),
    text('takeaway','一道问题，留一种强调色。',48,144,887,97,48,paper,true),
    box('accent',52,272,140,8,amber),
    text('next','下次实验把颜色换成标注和纹理，\n检查色觉差异是否会改变结果。',52,321,840,107,25,paper),
    note('每组只有二十人，结论只针对这次课堂模拟。')],undefined,true);
  assert.deepEqual(result.pages[2].objects.find(o=>o.name==='答对人数').series[0].values,[13,18,15]);
  assert.equal(result.pages.length,6);
  assert.ok(result.pages.every(p=>!p.warnings.length));
}
async function revise(){
  const old=await make('before',[slide(),text('topic','校园图书交换日',60,84,830,89,49,ink,true),
    text('sub','让闲置的书找到新读者',60,123,800,75,26,green),
    slide(),text('end','周五下午，图书馆见',60,164,855,118,45,ink,true),
    slide(),text('plan','带一本书，换一本书',60,95,855,91,42,ink,true),
    text('details','14:00    到入口登记，领取交换卡\n15:00    按书架分类自由交换\n16:00    分享新书，归还交换卡',62,217,845,200,25)]);
  assert(old.pages[0].warnings.some(w=>w.startsWith('overlap')));
  const original=fs.readFileSync(path.join(root,'before.pptx'));
  const steps=[{op:'palette',page:1,colors:['#573499','#D57021','#D3B9F0',mint,green,ink]},
    {op:'set',page:3,id:'details',x:60},{op:'set',page:1,id:'sub',y:211,color:'#573499'},{op:'order',page:3,to:2},
    ...['topic','plan','end'].flatMap((id,i)=>[{op:'set',page:i+1,id,color:'#38265F'},
      {...box('line',60,52,82,8,'#D57021'),page:i+1},{...text('section','BOOK SWAP    /    0'+(i+1),60,465,605,36,16,'#573499',true),page:i+1}])];
  const r=await make('revised',steps,'before.pptx');
  assert(original.equals(fs.readFileSync(path.join(root,'before.pptx'))));
  assert(r.pages[1].objects.some(o=>o.name==='plan'));
  assert(!r.pages.some(p=>p.warnings.length));
}
async function motion(){
  const r=await make('motion',[slide(ink),text('label','光线实验     /     01',58,45,760,53,19,mint),
    text('title','日出前，光先抵达山顶',54,122,855,85,39,paper,true),
    box('!!sun',116,342,106,106,amber,9),box('!!horizon',54,403,852,6,mint),
    {op:'animate',id:'title',effect:10,trigger:1,duration:.5},
    {op:'animate',id:'!!sun',effect:10,trigger:3,duration:.8},
    {op:'animate',id:'!!horizon',effect:22,trigger:2,duration:.8},
    note('单击显示标题。太阳随后淡入，地平线同步出现。'),{op:'duplicate',main_effects:false},
    {op:'set',id:'!!sun',x:700,y:221},{op:'set',id:'title',text:'太阳升起，阴影缩短'},
    {op:'set',id:'label',text:'光线实验     /     02'},{op:'transition',effect:3954,duration:1.8},
    note('从上一页切入，观察太阳的位置变化。')]);
  assert.deepEqual(r.pages[0].effects.map(e=>e.trigger),[1,3,2]);assert.equal(r.pages[1].transition,3954);
  assert.deepEqual(r.pages[1].effects,[]);
}
try{
  for(const fn of [course,revise,motion]){
    if(process.argv[2] && fn.name!==process.argv[2])continue;
    await fn();
    fs.mkdirSync(proof,{recursive:true});
    for(const name of fs.readdirSync(root)){
      if(name.startsWith('study')||fs.existsSync(path.join(proof,name)))continue;
      fs.cpSync(path.join(root,name),path.join(proof,name),{recursive:true,errorOnExist:true,force:false});
    }
  }
}finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3});}
