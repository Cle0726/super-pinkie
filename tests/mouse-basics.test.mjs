import test from 'node:test';
import assert from 'node:assert/strict';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {parallelArgs} from '../services/mode-architecture/parallel-control.mjs';
import {mouseArgs, mouseRun} from '../services/mode-architecture/mouse-basics.mjs';

const target={pid:42,window_id:7};
const frame=n=>({data:{...target,screenshot_width:800,screenshot_height:600},images:[{data:Buffer.from('f'+n).toString('base64'),mimeType:'image/jpeg'}]});
// 假驱动：reacts 决定后台、前台的动作会不会让画面变。
function fake({background=true,foreground=true,refuse=false}={}) {
  const sent=[]; let page=0;
  return {sent,async run({tool,args}) {
    if (tool==='get_window_state') return frame(page);
    sent.push({tool,args});
    if (refuse && args.delivery_mode==='background') return {isError:true,text:'background_unavailable: use foreground'};
    if (args.delivery_mode==='foreground'?foreground:background) page++;
    return {text:'OK',data:{}};
  }};
}
const run=(driver,action,args,idle=async()=>true,web=async()=>false)=>mouseRun({owner:driver,action,args:parallelArgs(action,{...target,...args}),idle,web,settleMs:0,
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

test('a background scroll that works is reported with the new picture and never borrows the mouse',async()=>{
  const driver=fake(), r=await run(driver,'scroll',{direction:'down'});
  assert.equal(r.changed,true);
  assert.equal(r.after.images.length,1);
  assert.deepEqual(driver.sent.map(s=>s.args.delivery_mode),['background']);
});

test('no visible effect offers the mouse, and only then may it be borrowed',async()=>{
  const driver=fake({background:false});
  await assert.rejects(run(driver,'scroll',{direction:'down',delivery_mode:'foreground'}),/先在后台做一次/);
  assert.equal(driver.sent.length,0);
  const first=await run(driver,'scroll',{direction:'down'});
  assert.equal(first.changed,false); assert.match(first.note,/foreground/);
  await assert.rejects(run(driver,'drag',{x:9,y:9,direction:'right',distance:20,delivery_mode:'foreground'}),/先在后台做一次/,'another action needs its own attempt');
  const second=await run(driver,'scroll',{direction:'down',delivery_mode:'foreground'});
  assert.equal(second.changed,true);
  assert.deepEqual([driver.sent[1].args.x,driver.sent[1].args.y],[400,300],'the wheel turns over the middle of the window');
});

test('a drag on a web page is never sent as a pen stroke that would pan the page',async()=>{
  const driver=fake(), at={x:9,y:9,direction:'right',distance:20}, web=async()=>true, idle=async()=>true;
  const first=await run(driver,'drag',at,idle,web);
  assert.equal(first.refused,true); assert.match(first.note,/foreground/);
  assert.equal(driver.sent.length,0,'nothing reaches the page');
  assert.equal((await run(driver,'drag',{...at,delivery_mode:'foreground'},idle,web)).changed,true);
  assert.equal((await run(driver,'scroll',{direction:'down'},idle,web)).changed,true,'other actions still try the background first');
});

test('a pen drag that changed the picture still says it may have scrolled instead',async()=>{
  const driver=fake(), send=driver.run.bind(driver);
  driver.run=async job=>{ const r=await send(job); return job.tool==='drag'?{...r,text:'Sent drag via synthetic-pen injection'}:r; };
  const r=await run(driver,'drag',{x:9,y:9,direction:'right',distance:20});
  assert.equal(r.changed,true); assert.match(r.note,/滚动.*foreground/);
});

test('a sideways wheel that does nothing points at the scroll bar',async()=>{
  const driver=fake({background:false,foreground:false});
  await run(driver,'scroll',{direction:'right'});
  assert.match((await run(driver,'scroll',{direction:'right',delivery_mode:'foreground'})).note,/滚动条/);
  await run(driver,'scroll',{direction:'down'});
  assert.doesNotMatch((await run(driver,'scroll',{direction:'down',delivery_mode:'foreground'})).note,/滚动条/);
});

test('the mouse is never taken while the user is using it',async()=>{
  const driver=fake({background:false});
  await run(driver,'scroll',{direction:'up'});
  await assert.rejects(run(driver,'scroll',{direction:'up',delivery_mode:'foreground'},async()=>false),/用户正在用/);
  assert.equal(driver.sent.length,1);
});

test('left, right and double click: a refused background click can be repeated with the mouse',async()=>{
  for (const action of ['click','right_click','double_click']) {
    const driver=fake({refuse:true}), refused=await run(driver,action,{x:5,y:6});
    assert.equal(refused.refused,true); assert.match(refused.note,/foreground/);
    assert.equal((await run(driver,action,{x:5,y:6,delivery_mode:'foreground'})).reply.text,'OK');
  }
});

test('only a single mouse action may borrow the mouse',()=>{
  const args={...target,x:1,y:1,delivery_mode:'foreground'};
  assert.equal(parallelArgs('click',args).delivery_mode,'foreground');
  for (const action of ['type_text','press_key','set_value']) assert.throws(()=>parallelArgs(action,args),/前台/);
  assert.throws(()=>parallelArgs('run_steps',{...target,steps:[{tool:'click',args:{x:1,y:1,delivery_mode:'foreground'}}]}),/前台/);
  assert.throws(()=>parallelArgs('click',{...args,window_title:'付款确认'}),/敏感/);
  assert.throws(()=>parallelArgs('click',{...args,foreground_fallback:true}),/前台/);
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
