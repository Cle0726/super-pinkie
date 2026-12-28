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
