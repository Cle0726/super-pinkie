// Edit the artwork before delivery. The same clock drives both style studies.
import React from 'react';
import {AbsoluteFill, Audio, Composition, Img, Sequence, interpolate, registerRoot, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import film from './timeline.json';

function Shot({shot, variant}) {
  const f = useCurrentFrame();
  const {fps,width,height} = useVideoConfig();
  const unit = Math.min(width,height);
  const p = f / Math.max(1,shot.frames - 1);
  const enter = 1 - Math.pow(1 - Math.min(1, (f+1)/Math.min(shot.frames, fps*.45)), 3);
  const beat = film.beats.findLast(frame => frame <= shot.from+f) ?? 0;
  const pulse = Math.exp(-9*(shot.from+f-beat)/fps);
  const paper = variant === 'A';
  const ink = paper ? '#17352e' : '#f5efe5';
  const accent = paper ? '#e5693b' : '#bee85b';
  const bg = paper ? '#f6f1e6' : '#101d27';
  const wide = width >= height;
  const zoom = shot.id % 2 ? 1.09 - .09*p : 1 + .10*p;
  const box = wide ? {top:'6%',left:'49%',width:'47%',height:'88%'}
    : {left:paper?'9%':'0%',top:paper?'10%':'0%',width:paper?'82%':'100%',height:paper?'49%':'58%'};
  return <AbsoluteFill style={{background:bg,color:ink,fontFamily:'Microsoft YaHei, PingFang SC, sans-serif',overflow:'hidden'}}>
    {shot.voice && <Audio src={staticFile(shot.voice)}/>}
    {shot.image ? <div style={{position:'absolute',...box,overflow:'hidden',borderRadius:paper?unit*.012:0}}>
      <Img src={staticFile(shot.image)} style={{width:'100%',height:'100%',objectFit:'cover',
        transform:'scale('+(paper?zoom:1.12+.03*pulse)+') translateX('+(paper?0:4*(p-.5))+'%)'}}/>
    </div> : <svg width={unit} height={unit} viewBox="0 0 600 600" style={{position:'absolute',left:wide?'49%':paper?'14%':'8%',top:paper?'7%':'4%'}}>
      {paper ? <g transform={'rotate('+(p*25-15)+' 300 300)'}>
        <circle cx={300} cy={260} r={164+8*pulse} fill={accent}/>
        <path d="M60 410 Q250 140 510 330 L510 540 H60Z" fill="#426655"/>
        <circle cx={245} cy={332} r={100+35*p} fill={bg}/>
      </g> : Array.from({length:24},(_,i)=>
        <ellipse key={i} cx={300} cy={300} rx={80+5*i+10*pulse} ry={160} stroke={accent}
          strokeWidth={1.5} fill="none" transform={'rotate('+(p*65+i*5)+' 300 300)'}/>)}
    </svg>}
    <div style={{position:'absolute',left:'8%',top:paper?'4%':'6%',padding:'2px 6px',color:ink,background:bg,fontSize:unit*.03,letterSpacing:3}}>
      {String(shot.id).padStart(2,'0')} / {film.shots.length}</div>
    <div style={{position:'absolute',left:'8%',right:wide?'55%':'10%',bottom:wide?'42%':'27%',fontWeight:700,fontSize:unit*.082,
      lineHeight:1.2,overflowWrap:'anywhere',transform:'translateY('+interpolate(enter,[0,1],[unit*.085,0])+'px)',
      opacity:enter,textShadow:'0 0 12px '+bg}}>{shot.title}</div>
    <div style={{position:'absolute',left:'8%',right:wide?'55%':'14%',bottom:'15%',fontSize:unit*.042,lineHeight:1.4,
      overflowWrap:'anywhere'}}>{shot.caption}</div>
  </AbsoluteFill>;
}
const Movie = ({variant}) => <AbsoluteFill>{film.shots.map(shot=>
  <Sequence key={shot.id} from={shot.from} durationInFrames={shot.frames}>
    <Shot variant={variant} shot={shot}/>
  </Sequence>
)}</AbsoluteFill>;
const Root = () => <>{['A','B'].map(variant=><Composition key={variant} id={variant} component={Movie}
  durationInFrames={film.frames} fps={film.fps} width={film.width} height={film.height} defaultProps={{variant}}/>)}</>;
registerRoot(Root);
