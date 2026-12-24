const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');

test('typed chat does not snapshot or clone assistant history for voice', {timeout:120_000}, async t=>{
  const {verifyNativeLiveVoice}=await import('./helpers/live-voice-native.mjs');
  await verifyNativeLiveVoice(t);
});

test('phrase localization scans body only at startup and observes app-local changes',()=>{
  const source=read('ui/injections/laolao-phrases.js');
  assert.equal((source.match(/localizeTree\(document\.body\)/g)||[]).length,1);
  assert.doesNotMatch(source,/fullScanScheduled|scheduleFullScan/);
  assert.doesNotMatch(source,/\.observe\(document\.body,/);
  assert.match(source,/document\.querySelector\("openclaw-app"\)/);
  assert.match(source,/localizeAddedSubtree\(node\)/);
  assert.match(source,/syncBrandTitle\(\)/);
});

test('stream cursor is owned by the native boot, with observer behavior checked in the browser',()=>{
  // stream-fx-retirement-real.test.mjs instruments real MutationObservers and
  // proves cleanup both on finish and removal, plus no idle mutation loop.
  assert.doesNotMatch(read('ui/injections/laolao-head.fragment.html'),/laolao-stream-fx\.js/);
  assert.doesNotMatch(read('ui/injections/regions.json'),/laolao-stream-fx\.js/);
});
