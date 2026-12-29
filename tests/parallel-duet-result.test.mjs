import test from 'node:test';
import assert from 'node:assert/strict';
import {duetResult} from '../tools/live-driver/duet-result.mjs';

const mixed={mode:'human',state:'done',round:20,samples:429,clipboardChanged:false,layerGaps:0,
  badField:false,activated:false,rendererForeground:false,tipJumps:0,stillSamples:36,
  switches:4,firstSwitchRound:5,outsideRounds:8,moveSeconds:24,moveRounds:10,correct:true,
  digits:20,typingSeconds:10,typingRounds:7,mixedRounds:5,waitingMoves:36,roundsWithPoint:20,
  fieldBlur:true,deactivated:true,focusLoss:true};
test('mixed typing with an app switch is not uninterrupted input focus',()=>{
  const r=duetResult(mixed);
  assert.ok(r.fixtureOk&&r.humanOverlap&&r.mixedSwitching&&r.switching);
  assert.ok(!r.continuousFocus&&!r.mixedFocused&&!r.passed);
  const focus=duetResult({...mixed,focusLoss:false,deactivated:false,fieldBlur:false,
    switches:0,firstSwitchRound:-1,outsideRounds:0});
  assert.ok(focus.mixedFocused&&focus.passed&&!focus.switching&&!focus.mixedSwitching);
});
test('missing motion, repeated point, activation or clipboard drift cannot pass mixed typing',()=>{
  for(const bad of [{mixedRounds:0},{waitingMoves:0},{roundsWithPoint:19},{activated:true},
    {layerGaps:1},{tipJumps:1},{rendererForeground:true},{clipboardChanged:true},{state:'running'}]){
    const result=duetResult({...mixed,...bad});
    assert.ok(!result.humanOverlap&&!result.mixedSwitching&&!result.passed);
  }
});

test('gesture drill requires both scroll directions, both drag directions, fresh points, no focus, capture or selection loss',()=>{
  const input={...mixed,mode:'track',correct:null,digits:0,typingRounds:0,mixedRounds:0,typingSeconds:0,
    focusLoss:false,fieldBlur:false,deactivated:false,firstSwitchRound:-1,outsideRounds:0,switches:0,
    track:{up:3,down:4,left:2,right:3,wheelRounds:3,dragRounds:4,dropped:0,selectionErrors:0,
      scrolls:20,offset:0,samples:55,peak:1,invalid:0}};
  assert.equal(duetResult(input).passed,true);
  for(const bad of [{up:0},{down:0},{left:1},{right:0},{wheelRounds:0},{dragRounds:1},{dropped:1},
    {selectionErrors:1},{scrolls:19},{offset:1},{samples:0},{peak:3},{invalid:1}]){
    assert.equal(duetResult({...input,track:{...input.track,...bad}}).passed,false);
  }
  for(const bad of [{focusLoss:true},{roundsWithPoint:19},{fieldBlur:true},{switches:1},{activated:true}]){
    assert.equal(duetResult({...input,...bad}).passed,false);
  }
  const preflight=duetResult({...input,mode:'track-check',round:4,track:{scrolls:4,offset:0}});
  const long=duetResult({...input,mode:'track-check-long',track:{scrolls:20,offset:0}});
  assert.ok(long.passed&&long.scrollConfirmed&&!long.gestureOverlap&&!long.continuousFocus);
  assert.equal(duetResult({...input,mode:'track-check-long',round:4,track:{scrolls:4,offset:0}}).passed,false);
  assert.ok(preflight.passed && preflight.scrollConfirmed && !preflight.gestureOverlap);
});
