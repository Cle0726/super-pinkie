if (import.meta.main && (process.env.GITHUB_ACTIONS!=='true' || process.env.RUNNER_ENVIRONMENT!=='github-hosted')) throw Error('Hosted Actions only');
import {duetResult} from './duet-result.mjs';

export function cloudResult(stats,sent,received,drag){
  const report=duetResult({...stats,mode:'track'});
  const lines=sent.trim().split(/\r?\n/),actual=received.trim().split(/\r?\n/);
  const expected=lines.filter(s=>s.startsWith('move '));
  const pathOk=expected.length>=500&&expected.length===actual.length&&expected.every((s,i)=>
    s===actual[i]&&s.startsWith('move '+(i+1)+' '));
  const actions=[];
  for(let r=1;r<=20;r++){
    const n=(r-1)%5+1;
    actions.push('round '+r,'key '+n+' 0','key '+n+' 2','button 2048 '+(r%2?120:-120),'button 2 0','button 4 0');
  }
  const inputOk=actions.join('\n')===lines.filter(s=>!s.startsWith('move ')).join('\n')&&
    stats.correct===true&&stats.digits===20&&stats.mixedRounds>=3&&stats.waitingMoves>0&&
    stats.track.up===10&&stats.track.down===10&&stats.track.left===10&&stats.track.right===10;
  return {...report,simulated:true,humanOverlap:false,pathOk,inputOk,points:expected.length,received:actual.length,
    drag,passed:report.passed&&inputOk&&pathOk&&drag?.verified===true};
}

// 去掉边框和提示条占用的区域，检查纯色桌面上唯一的热点及远处残影。
export function checkDesktopFrame(pixels,width,height,bg,high,layers){
  let ink=0,far=0,near=Infinity,black=0,white=0,pink=0;
  for(let y=115;y<height-100;y++)for(let x=100;x<width-100;x++){
    const i=(y*width+x)*4,r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    const d=Math.max(Math.abs(x-400),Math.abs(y-300));
    if(d<32){
      if(Math.max(r,g,b)<20)black++;
      if(Math.min(r,g,b)>248)white++;
      if(r-g>45&&b-g>12)pink++;
    }
    if(Math.max(Math.abs(r-bg),Math.abs(g-bg),Math.abs(b-bg))<52)continue;
    ink++;near=Math.min(near,d);
    if(d>32)far++;
  }
  return {ink,near,far,black,white,pink,layers,
    passed:layers===1&&ink>=18&&near<=4&&far===0&&(high?black>6&&white>6:pink>6)};
}
