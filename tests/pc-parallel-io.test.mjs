import test from 'node:test';
import assert from 'node:assert/strict';
import {dragPlan} from '../services/mode-architecture/path-drag.mjs';
import {controlHint} from '../services/mode-architecture/parallel-control.mjs';

test('parallel hints prefer file and page routes over background window messages',context=>{
  const previous=process.env.PINKIE_PC_DUET;
  context.after(()=>{if(previous===undefined)delete process.env.PINKIE_PC_DUET;else process.env.PINKIE_PC_DUET=previous;});
  const hint=prompt=>controlHint(prompt,'win32');
  process.env.PINKIE_PC_DUET='0';
  assert.equal(hint('在网页画布画线'),'');
  delete process.env.PINKIE_PC_DUET;
  assert.match(hint('在网页画布画线'),/app_browser/,'on by default');
  process.env.PINKIE_PC_DUET='1';
  assert.match(hint('在网页画布画线'),/app_browser.*via/);
  assert.match(hint('https://example.test/ 拖动时间轴'),/app_browser.*drag/);
  assert.match(hint('用网页快捷键全选'),/app_browser.*modifiers/);
  assert.match(hint('在遮挡的记事本输入文字'),/window_path_view/);
  assert.match(hint('在 data.xlsx 移动整行，拖动滑块'),/sheet_move/);
  assert.doesNotMatch(hint('不要在后台记事本输入文字'),/window_path/);
});

test('single-point window messages are bounded, never downgraded to physical input',()=>{
  const frame={width:80,height:80}, path=[{x:10,y:10}], expect={x:5,y:5,color:'#0080ff'};
  const plan=(input,extra={})=>dragPlan({path,input,...extra},frame);
  assert.equal(plan({kind:'text',text:'碧琪'}).content,'碧琪');
  assert.equal(plan({kind:'select',start:1,end:3}).last,3);
  assert.equal(plan({kind:'key',key:'ArrowLeft'}).vk,37);
  assert.equal(plan({kind:'click'},{expect,button:'right'}).right,true);
  assert.equal(plan({kind:'wheel',delta:-120},{expect}).delta,-120);
  for(const input of [{kind:'text',text:'a\rb'},{kind:'select',start:3,end:2},{kind:'key',key:'F4'},
    {kind:'click'},{kind:'wheel',delta:1},{kind:'key',key:'Enter'},{kind:'text',text:'a',vk:1}])
    assert.throws(()=>plan(input));
  for(const extra of [{borrow:true},{keys:['Ctrl']},{path:[...path,...path]},{control:{pattern:'move'}},{expect}])
    assert.throws(()=>plan({kind:'text',text:'abc'},extra));
});

import {createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';

test('independent browser actions require the switch and a session-owned Windows surface',async t=>{
  const calls=[],old=process.env.PINKIE_PC_DUET;
  t.after(()=>{if(old===undefined)delete process.env.PINKIE_PC_DUET;else process.env.PINKIE_PC_DUET=old;});
  const servers={environment:{PINKIE_BROWSER_DESK:'1'},systemBrowser:true,
    async request(action,p){calls.push(p);return {ok:true,result:{input:'cdp',verified:action==='type'}};}};
  const tool=createAppBrowserTool({sessionKey:'agent:main:test'},{servers});
  const valid={action:'drag',ref:'a',toRef:'b',via:[{x:25,y:19,pause:30}],modifiers:['Shift']};
  process.env.PINKIE_PC_DUET='0';
  assert.ok((await tool.execute('off',valid)).isError);
  process.env.PINKIE_PC_DUET='1';
  for(const bad of [{via:[{x:-1,y:5}]},{via:[]},{dragText:''},{modifiers:['Meta']},
    {via:Array(12).fill({x:2,y:4,pause:3000})},{action:'press',key:'v',modifiers:['Ctrl']}]){
    assert.ok((await tool.execute('bad',{action:'batch',steps:[{action:'click',ref:'a'},{...valid,...bad}]})).isError);
  }
  assert.equal(calls.length,0);
  for(const args of [valid,{action:'press',key:'a',modifiers:['Ctrl']},{action:'type',ref:'a',text:'abc',input:'native'}]){
    const r=await tool.execute('ok',args);
    assert.equal(r.isError,false,JSON.stringify(r.details));
    if(args.action!=='type')assert.match(r.details.message,/效果未核实/);
    assert.equal(calls.at(-1).focus,false);
    assert.equal(calls.at(-1).independentInput,true);
  }
});
