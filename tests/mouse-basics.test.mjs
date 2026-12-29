import test from 'node:test';
import assert from 'node:assert/strict';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {parallelArgs} from '../services/mode-architecture/parallel-control.mjs';
import {mouseArgs, mouseRun} from '../services/mode-architecture/mouse-basics.mjs';

const target={pid:42,window_id:7};
const frame=n=>({data:{...target,screenshot_width:800,screenshot_height:600},images:[{data:Buffer.from('f'+n).toString('base64'),mimeType:'image/jpeg'}]});
// 假驱动：works 决定动作会不会让画面变。
function fake({works=true,refuse=false}={}) {
  const sent=[]; let page=0;
  return {sent,async run({tool,args}) {
    if (tool==='get_window_state') return frame(page);
    sent.push({tool,args});
    if (refuse) return {isError:true,text:'background_unavailable: use foreground'};
    if (works) page++;
    return {text:'OK',data:{}};
  }};
}
const run=(driver,action,args)=>mouseRun({action,args:parallelArgs(action,{...target,...args}),settleMs:0,
  send:a=>driver.run({tool:action,args:a}),look:()=>driver.run({tool:'get_window_state'})});

test('drag in four directions becomes start and end points',()=>{
  const at={...target,x:300,y:200,distance:120};
  assert.deepEqual(['left','right','up','down'].map(direction=>{
    const a=mouseArgs('drag',{...at,direction}); return [a.from_x,a.from_y,a.to_x,a.to_y];
  }),[[300,200,180,200],[300,200,420,200],[300,200,300,80],[300,200,300,320]]);
  assert.equal(mouseArgs('drag',{...at,direction:'left'}).distance,undefined);
  for (const bad of [{direction:'diagonal'},{direction:'left',distance:0},{direction:'left',x:undefined},{direction:'up',to_x:3}])
    assert.throws(()=>mouseArgs('drag',{...at,...bad}),/未执行/);
  assert.throws(()=>parallelArgs('drag',{...at,direction:'left',distance:301}),/非负/,'a drag never leaves the window on the near side');
});

test('scroll needs a direction and sane steps',()=>{
  for (const direction of ['up','down','left','right']) assert.equal(parallelArgs('scroll',{...target,direction,amount:5}).delivery_mode,'background');
  for (const bad of [{},{direction:'forward'},{direction:'up',amount:51},{direction:'up',amount:1.5},{direction:'up',x:3}])
    assert.throws(()=>parallelArgs('scroll',{...target,...bad}),/未执行/);
});

test('a scroll that works comes back with the new picture',async()=>{
  const driver=fake(), r=await run(driver,'scroll',{direction:'down'});
  assert.equal(r.changed,true);
  assert.equal(r.after.images.length,1);
  assert.deepEqual(driver.sent.map(s=>s.args.delivery_mode),['background']);
});

test('no visible effect is said plainly and never repeated',async()=>{
  const driver=fake({works:false});
  assert.match((await run(driver,'scroll',{direction:'right'})).note,/滚动条/);
  const down=await run(driver,'scroll',{direction:'down'});
  assert.equal(down.changed,false); assert.doesNotMatch(down.note,/滚动条/);
  assert.match((await run(driver,'drag',{x:9,y:9,direction:'right',distance:20})).note,/拖不动/);
  assert.equal(driver.sent.length,3);
});

test('a refused action says what the software will not do',async()=>{
  for (const [action,args,word] of [['click',{x:5,y:6},'点不动'],['right_click',{x:5,y:6},'点不动'],['double_click',{x:5,y:6},'点不动'],['scroll',{direction:'up'},'滚不动']]) {
    const r=await run(fake({refuse:true}),action,args);
    assert.equal(r.refused,true); assert.ok(r.note.includes(word),r.note);
  }
});

test('the user\'s own mouse is never used and never mentioned',async()=>{
  const at={...target,x:1,y:1};
  for (const action of ['click','right_click','double_click','scroll','drag','type_text'])
    assert.throws(()=>parallelArgs(action,{...at,direction:'down',distance:5,text:'a',delivery_mode:'foreground'}),/不允许前台|background_unavailable/);
  assert.throws(()=>parallelArgs('run_steps',{...target,steps:[{tool:'click',args:{x:1,y:1,delivery_mode:'foreground'}}]}));
  const notes=[];
  for (const driver of [fake(),fake({works:false}),fake({refuse:true})]) for (const [action,args] of [['scroll',{direction:'left'}],['drag',{x:9,y:9,direction:'up',distance:5}],['click',{x:1,y:1}]])
    notes.push((await run(driver,action,args)).note||'');
  const guide=createCuaComputerTool({},undefined,{},{}).description;
  assert.doesNotMatch(notes.join('')+guide,/借|foreground/);
});

test('the computer tool returns the picture after a scroll, with and without the window tools',async t=>{
  const prior=process.env.PINKIE_PC_DUET;
  t.after(()=>{ if(prior===undefined)delete process.env.PINKIE_PC_DUET; else process.env.PINKIE_PC_DUET=prior; });
  for (const mode of ['1','0']) {
    process.env.PINKIE_PC_DUET=mode;
    const tool=createCuaComputerTool({},undefined,{},fake());
    assert.match(tool.description,/scroll/); assert.match(tool.description,/right_click/);
    const r=await tool.execute('x',{action:'scroll',arguments:{...target,direction:'down'}});
    assert.equal(r.isError,false,JSON.stringify(r));
    assert.equal(r.details.changed,true);
    assert.equal(r.content.filter(c=>c.type==='image').length,1);
  }
});
