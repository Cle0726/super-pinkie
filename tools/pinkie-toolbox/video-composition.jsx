// Full-bleed photography or actual 3D frames, never a slide as a missing-plate fallback.
import React from 'react';
import {AbsoluteFill,Audio,Composition,Img,OffthreadVideo,Sequence,registerRoot,staticFile,useCurrentFrame,useVideoConfig} from 'remotion';
import film from './timeline.json';

const fill={width:'100%',height:'100%',objectFit:'cover'};
function Shot({shot,variant}) {
  const f=useCurrentFrame();
  const {width,height}=useVideoConfig();
  const unit=Math.min(width,height);
  const frame=String(shot.from+f).padStart(6,'0');
  const alternative=variant==='B' && shot.clipB;
  const source=alternative || shot.clip;
  return <AbsoluteFill style={{background:'#090a0e',color:'white',fontFamily:'Microsoft YaHei, PingFang SC, sans-serif'}}>
    {source ? <OffthreadVideo muted src={staticFile(source)} style={fill}/> :
      shot.image ? <Img src={staticFile(shot.image)} style={fill}/> :
      <Img src={staticFile('plates/'+variant+'/'+frame+'.png')} style={fill}/>}
    {shot.image && <div style={{position:'absolute',top:'6%',left:'5%',background:'#000a',padding:8,fontSize:unit*.036}}>静态分镜 · 非成片</div>}
    {shot.voice && <Audio src={staticFile(shot.voice)}/>}
    {shot.caption && <div style={{position:'absolute',bottom:'13%',left:'10%',right:'10%',fontSize:unit*.042,
      fontWeight:600,lineHeight:1.4,textAlign:'center',textShadow:'0 2px 5px #000,0 0 16px #000'}}>
      {shot.caption}
    </div>}
  </AbsoluteFill>;
}
function Movie({variant}) {
  return <AbsoluteFill>
    {film.score && <Audio src={staticFile(film.score)} volume={frame=>{
      const ramp=Math.max(1,Math.round(film.fps*.2));
      const duck=film.shots.reduce((m,s)=>s.voice?Math.max(m,1-Math.max(0,s.from-frame,frame-s.from-s.seconds*film.fps)/ramp):m,0);
      return .62-.44*Math.max(0,duck);
    }}/>}
    {film.shots.map(shot=><Sequence key={shot.id} from={shot.from} durationInFrames={shot.frames}>
      <Shot variant={variant} shot={shot}/>
    </Sequence>)}
    {film.shots.filter(s=>s.sound).map(s=><Sequence key={'cue'+s.id} from={s.from+s.hit}>
      <Audio src={staticFile(s.sound)}/>
    </Sequence>)}
  </AbsoluteFill>;
}
const Root=()=> <>{['A','B'].map(variant=><Composition key={variant} id={variant} component={Movie}
  durationInFrames={film.frames} fps={film.fps} width={film.width} height={film.height} defaultProps={{variant}}/>)}</>;
registerRoot(Root);
