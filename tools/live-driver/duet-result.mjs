// Use only anonymous counters. A changed foreground does not tell us why it
// changed. Report that separately; never infer user intent or erase a blur.
export function duetResult(s) {
  const smoke=s.mode==='smoke',mouse=s.mode==='mouse';
  const rounds=smoke?3:20;
  const fixtureOk=s.state==='done' && s.round===rounds && s.samples>=20 &&
    s.clipboardChanged===false && s.layerGaps===0 && s.badField===false &&
    s.activated===false && s.rendererForeground===false && s.tipJumps===0 &&
    (smoke || s.stillSamples>=10);
  const switching=fixtureOk && s.switches>0 && s.firstSwitchRound>=0 && s.outsideRounds>=5 &&
    s.round-s.firstSwitchRound>=5;
  const continuousFocus=fixtureOk && s.mode==='human' && s.focusLoss===false &&
    s.deactivated===false && s.fieldBlur===false && s.switches===0;
  const moving=fixtureOk && s.moveSeconds>=6 && s.moveRounds>=5;
  const humanOverlap=moving && s.mode==='human' && s.correct===true && s.digits>=20 &&
    s.typingSeconds>=4 && s.typingRounds>=3 && s.mixedRounds>=3 && s.waitingMoves>0 && s.roundsWithPoint===rounds;
  const mixedSwitching=humanOverlap && switching;
  const mixedFocused=humanOverlap && continuousFocus;
  // A switching run is useful evidence but not a pass for --human's
  // continuous-focus requirement. Keep that stricter exit criterion.
  const passed=fixtureOk && (smoke || (mouse ? moving && switching : mixedFocused));
  return {fixtureOk,switching,humanOverlap,continuousFocus,mixedSwitching,mixedFocused,passed};
}
