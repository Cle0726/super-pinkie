if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Actions only');
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compileHalo} from './cloud-halo.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
import {createHalo} from '../../services/mode-architecture/windows-halo.mjs';
import {checkDesktopFrame} from './duet-cloud-result.mjs';

mkdirSync('proof',{recursive:true});
const frames=[];
let renderer;
let halo;
const report={passed:false,frames};
try{
  const launch=compileHalo(mkdtempSync(join(tmpdir(),'duet-visual-')));
  halo=createHalo({launch,onReady:pid=>{renderer=pid;console.log('halo: ready');}});
  const photon=createRequire(process.env.PINKIE_PARALLEL_TEST_ROOT)('@silvia-odwyer/photon-node');
  if(!halo.acquire('cloud')||!await halo.whenVisible(30000))throw Error(renderer?'no visible indicator':'no renderer handshake');
  halo.cue('move',{x:400,y:300});
  await sleep(1400);
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-STA','-NonInteractive','-File',
    'tools/live-driver/cloud-display.ps1',String(renderer)],{windowsHide:true,timeout:120000});
  for(const line of stdout.trim().split(/\r?\n/)){
    const [name,layers]=line.trim().split(' ');
    if(!/^[01]-[01]-(32|236)-[0-5]$/.test(name))throw Error('unexpected frame');
    const [high,motion,bg]=name.split('-').map(Number);
    const image=photon.PhotonImage.new_from_byteslice(readFileSync('proof/'+name+'.png'));
    try{
      frames.push({name,high,motion,bg,...checkDesktopFrame(image.get_raw_pixels(),image.get_width(),image.get_height(),bg,high,+layers)});
    }finally{image.free();}
  }
  report.passed=new Set(frames.map(f=>f.name)).size===48&&frames.every(f=>f.passed);
  if(!report.passed)throw Error('missing, indistinct or duplicate pointer');
}catch(error){report.error=error.message;throw error;}
finally{halo?.close();writeFileSync('proof/display.json',JSON.stringify(report,null,2));}
