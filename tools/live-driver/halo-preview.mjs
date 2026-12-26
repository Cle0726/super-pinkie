// Desktop preview. No pointer injection, synthetic input or screenshots.
import {createHalo} from '../../services/mode-architecture/windows-halo.mjs';
import {setTimeout as wait} from 'node:timers/promises';
if(process.platform!=='win32')throw Error('Windows only');
const halo=createHalo({onReady:pid=>console.log('renderer ready',pid)});
try {
  halo.warm();
  for(let i=0;!halo.ready && i<100;i++)await wait(60);
  if(!halo.ready)throw Error('Overlay unavailable');
  for(const [event,x,y,ms] of [
    ['move',240,240,620],['click',545,357,900],['down',605,468,620],
    ['down',605,468,560],['up',605,468,660],['drag',350,274,640],['click',372,312,2150],
  ]) {halo.cue(event,{x,y});await wait(ms);}
  console.log('renderer still ready',halo.ready);
}finally{halo.close();}
