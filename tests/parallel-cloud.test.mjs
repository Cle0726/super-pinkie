import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {cloudResult,checkDesktopFrame} from '../tools/live-driver/duet-cloud-result.mjs';

test('云端入口在普通机器上先拒绝，不能创建窗口或发送输入',()=>{
  const env={...process.env,GITHUB_ACTIONS:'false',RUNNER_ENVIRONMENT:'github-hosted'};
  for(const [file,...args] of [['duet-human.mjs','--cloud'],['cloud-visual.mjs'],['cloud-drag.mjs'],
    ['cloud-display.ps1'],['cloud-input.ps1']]){
    const ps=file.endsWith('ps1');
    if(ps&&process.platform!=='win32')continue;
    const r=spawnSync(ps?'powershell.exe':process.execPath,[...ps?['-NoProfile','-NonInteractive','-File']:[],
      'tools/live-driver/'+file,...args],{windowsHide:true,encoding:'utf8',env,timeout:10000});
    assert.equal(r.status,1);
    assert.match(r.stderr,/Hosted Actions only/);
  }
  const workflow=readFileSync('.github/workflows/pc-duet-desktop.yml','utf8');
  assert.match(workflow,/branches: \[feat\/pc-duet-1227\]/);
  assert.doesNotMatch(workflow,/secrets\.|pull_request|: write|self-hosted/);
});

test('独立路径丢点、偏移、错键、失焦、失选、少一次滚动或拖放必须失败',()=>{
  const stats={state:'done',round:20,samples:500,clipboardChanged:false,layerGaps:0,badField:false,
    activated:false,rendererForeground:false,tipJumps:0,stillSamples:40,switches:0,focusLoss:false,
    deactivated:false,fieldBlur:false,roundsWithPoint:20,correct:true,digits:20,mixedRounds:15,waitingMoves:10,
    track:{up:10,down:10,left:10,right:10,dragRounds:10,wheelRounds:10,selectionErrors:0,dropped:0,
      samples:450,peak:0,invalid:0,scrolls:20,offset:0}};
  const path=Array.from({length:500},(_,i)=>'move '+(i+1)+' '+i+' 8').join('\n');
  const lines=[path];
  for(let r=1;r<=20;r++){
    const n=1+(r-1)%5;
    lines.push('round '+r,'key '+n+' 0','key '+n+' 2','button 2048 '+(r%2?120:-120),'button 2 0','button 4 0');
  }
  const sent=lines.join('\n');
  const run=(s={},p=path,k=sent,verified=true)=>cloudResult({...stats,...s},k,p,{verified}).passed;
  assert.ok(run());
  for(const s of [{correct:false},{clipboardChanged:true},{fieldBlur:true},{layerGaps:1},{activated:true},
    {waitingMoves:0},{focusLoss:true},{badField:true},{roundsWithPoint:19}])assert.ok(!run(s));
  for(const g of [{down:9},{right:9},{selectionErrors:1},{scrolls:19}])assert.ok(!run({track:{...stats.track,...g}}));
  assert.ok(!run({},path.slice(1)));
  assert.ok(!run({},path.replace('move 1 0','move 1 1')));
  assert.ok(!run({},path,sent.replace('key 1','key 4')));
  assert.ok(!run({},path,sent,false));
});

test('逐帧排除缺失、双图层、残影和不正确的对比色',()=>{
  const image=new Uint8Array(800*600*4).fill(32);
  const check=(high=0,n=1)=>checkDesktopFrame(image,800,600,32,high,n).passed;
  assert.ok(!check());
  const point=(x,y,color)=>image.set(color,(800*y+x)*4);
  for(let i=0;i<48;i++)point(400+i%6,300+Math.floor(i/6),[252,55,167]);
  assert.ok(check()&&!check(1)&&!check(0,2));
  point(250,240,[255,255,255]);
  assert.ok(!check());
  point(250,240,[32,32,32]);
  for(let i=0;i<48;i++)point(400+i%6,300+Math.floor(i/6),Array(3).fill(i%2?255:0));
  assert.ok(check(1)&&!check());
});
