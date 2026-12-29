// Only for the Duet emulator. The Android debug viewer supplies the real
// status/frame requests. A separate emulator-side test sender submits just
// one named lab scenario; no app changes, chat login or desktop input.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';

export async function connectAndroid({t,rpc,relay,matches,batch}){
  const {PINKIE_DUET_ADB:adb,PINKIE_DUET_PROOF:proof}=process.env;
  const pkg='cv.cle0726.pinkie';
  const options={windowsHide:true,encoding:'buffer',timeout:18000,maxBuffer:8*1024*1024};
  const run=async(...args)=>(await promisify(execFile)(adb,['-s','emulator-5594',...args],options)).stdout;
  assert.match(String(await run('emu','avd','name')),/^Duet\s/);
  for(const prop of ['ro.kernel.qemu','sys.boot_completed'])assert.equal(String(await run('shell','getprop',prop)).trim(),'1');
  assert.equal(String(await run('shell','id','-u')).trim(),'0');
  assert.doesNotMatch(String(await run('reverse','--list')),/\btcp:35836\b/);
  const id=randomBytes(16).toString('hex'),clients=new Set();
  const sequence=batch?['start','review','resume']:['start'];
  const scenario=batch?'activity-v2':'notice-v1';
  let reversed=false,started=false,armed=null,frames=0,index=0;
  const bridge=createServer(socket=>{
    clients.add(socket);socket.on('close',()=>clients.delete(socket));socket.on('error',()=>{});
    socket.setEncoding('utf8');socket.setTimeout(38000,()=>socket.destroy());
    let data='',consumed=false;
    socket.on('data',chunk=>{
      if(consumed)return;
      data+=chunk;
      if(data.length>4096)return socket.destroy();
      const lines=data.split('\n');
      if(lines.length<4)return;
      consumed=true;
      const [key,method,body]=lines;
      if(armed&&key===armed.ticket&&method==='relay.'+armed.action&&body===scenario){
        const once=armed;
        armed=null;
        console.log('Android test sender -> one-use '+method+' accepted');
        socket.end('accepted\n');
        relay(once.extra).then(once.result.resolve,once.result.reject);
        return;
      }
      if(key!==id||!['pinkie.live.status','pinkie.live.frame'].includes(method))return socket.destroy();
      let p;
      try{p=JSON.parse(body);}catch{return socket.destroy();}
      if(method==='pinkie.live.frame'){
        if(p.source!=='desktop')return socket.destroy();
        frames++;
      }
      rpc(method,p).then(r=>socket.end(JSON.stringify(r)+'\n')).catch(()=>socket.destroy());
    });
  });
  t.after(async()=>{
    if(started)await run('shell','am','force-stop',pkg).catch(()=>{});
    if(reversed)await run('reverse','--remove','tcp:35836').catch(()=>{});
    for(const socket of clients)socket.destroy();
    bridge.close();
  });
  bridge.listen(0,'127.0.0.1');await once(bridge,'listening');
  await run('reverse','--no-rebind','tcp:35836','tcp:'+bridge.address().port);
  reversed=true;
  // A cold gateway can take longer than this test AVD's idle timeout.
  // Wake only the already verified emulator, never dismiss a lock screen.
  const power=async()=>/mWakefulness=(\w+)/.exec(String(await run('shell','dumpsys','power')))?.[1]||'unknown';
  const before=await power();
  if(before==='Asleep'||before==='Dozing')await run('shell','input','keyevent','KEYCODE_WAKEUP');
  console.log('Android display before viewer: '+before);
  const launch=String(await run('shell','am','start','-W','-n',pkg+'/ai.openclaw.app.DeskTestActivity',
    '--es','run',id,'--ez','watch','true'));
  started=true;
  assert.match(launch,/Status: ok/);
  return {
    async submit(action,extra){
      assert.equal(action,sequence.shift());
      assert.equal(armed,null);
      const ticket=randomBytes(16).toString('hex'),result=Promise.withResolvers();
      result.promise.catch(()=>{});
      armed={ticket,action,result,extra};
      // Android's built-in test client sends this over adb reverse. No
      // externally supplied command, window handle, token or real service.
      await new Promise((resolve,reject)=>{
        const sender=execFile(adb,['-s','emulator-5594','shell','-T','sh'],options,(err,stdout)=>{
          if(err||armed||!String(stdout).includes('accepted'))reject(Error('emulator did not submit lab task'));
          else resolve();
        });
        sender.stdin.on('error',reject);
        // adb reverse closes the host connection on input EOF. Keep the
        // sender open until the local adapter can return its acknowledgement.
        sender.stdin.end("(printf '%s\\n' '"+ticket+"' relay."+action+" "+scenario+"; sleep 1) | toybox nc 127.0.0.1 35836\n");
      });
      return result.promise;
    },
    async capture(name){
      for(let i=0;i<24;i++){
        await sleep(380);
        const image=await run('exec-out','screencap','-p');
        if(frames>0&&matches(image,name)){
          index++;
          if(proof)writeFileSync(join(proof,index+'-'+name+'.png'),image);
          console.log('Android verified '+index+': '+name+'; frame requests '+frames);
          return;
        }
      }
      throw Error('Android viewer mismatch: '+name+'; frame requests '+frames+'; display='+await power());
    }
  };
}
