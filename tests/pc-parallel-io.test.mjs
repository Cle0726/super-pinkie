import test from 'node:test';
import assert from 'node:assert/strict';
import {dragPlan} from '../services/mode-architecture/path-drag.mjs';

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
