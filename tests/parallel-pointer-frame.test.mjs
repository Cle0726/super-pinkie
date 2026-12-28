import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {writeFileSync} from 'node:fs';
import {createWorker} from '../services/mode-architecture/live-worker.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
test('phone JPEG: keep a single visible hotspot at all four corners, including cropped windows',
 {skip:!root,timeout:30000},async t=>{
  const photon=createRequire(root)('@silvia-odwyer/photon-node');
  let count=0;
  const evidence=[];
  // Never capture a monitor: both inputs are in-memory solids.
  for(const bg of [0,64,128,192,255]){
    const rgba=new Uint8Array(640*360*4).fill(bg);
    for(let i=3;i<rgba.length;i+=4)rgba[i]=255;
    const src=new photon.PhotonImage(rgba,640,360);
    const image=Buffer.from(src.get_bytes()).toString('base64');
    src.free();
    let bounds;
    const call=async()=>({image,data:{screen_width:1280,screen_height:720}});
    const win={pid:7,window_id:1,window_title:'fixture'};
    call.raw=async()=>({images:[{data:image}],data:{...win,window_bounds:bounds}});
    const run=createWorker({photon,call});
    for(const focus of [false,true]){
      const x=focus?-420:0,y=focus?-120:0;
      bounds={x,y,width:1280,height:720};
      for(const maxEdge of [320,480,640]){
        const frame=(pointer,opts={})=>run({op:'frame',maxEdge,quality:55,pointer,...(focus?{window:win,strict:true}:{}),...opts});
        const plain=await frame();
        assert.equal(plain.source,focus?'window':'desktop');
        assert.equal(plain.width,maxEdge);
        assert.notEqual((await frame(null,{quality:70,seen:plain.hash})).hash,plain.hash);
        const first=await frame({x,y});
        for(const right of [false,true])for(const bottom of [false,true]){
          const pointer={x:x+(right?1279:0),y:y+(bottom?719:0)};
          const got=await frame(pointer);
          assert.notEqual(got.hash,plain.hash);
          assert.ok((await frame(pointer,{seen:got.hash})).same);
          const decoded=photon.PhotonImage.new_from_byteslice(Buffer.from(got.data,'base64'));
          const pixels=decoded.get_raw_pixels();
          decoded.free();
          let visible=0,near=Infinity,far=0;
          for(let i=0;i<pixels.length;i+=4){
            if(Math.max(Math.abs(pixels[i]-bg),Math.abs(pixels[i+1]-bg),Math.abs(pixels[i+2]-bg))<55)continue;
            const u=(i/4)%got.width,v=Math.floor(i/4/got.width);
            const dist=Math.max(right?got.width-1-u:u,bottom?got.height-1-v:v);
            visible++;near=Math.min(near,dist);far=Math.max(far,dist);
          }
          const label=JSON.stringify({bg,focus,maxEdge,right,bottom,visible,near,far});
          if(process.env.DUET_FRAME_PROOF==='1'&&process.env.GITHUB_ACTIONS==='true'){
            const file='projection-'+count+'.jpg';
            writeFileSync('proof/'+file,Buffer.from(got.data,'base64'));
            evidence.push({file,bg,focus,maxEdge,right,bottom,visible,near,far});
            writeFileSync('proof/projections.json',JSON.stringify(evidence,null,2));
          }
          assert.ok(visible>=20&&near<=3&&far<=23,label);
          count++;
        }
        assert.equal((await frame({x,y})).data,first.data,'reset both mirror axes after bottom-right corner');
        assert.equal((await frame({x:x-1,y})).hash,plain.hash);
        if(focus){
          const good=bounds;
          for(const bad of [{x,y},{...good,height:0},{...good,width:Infinity},{...good,x:NaN}]){
            bounds=bad;
            assert.equal((await frame({x:x+5,y:y+5})).data,plain.data,'unverified geometry');
          }
          bounds=good;
        }
      }
    }
  }
  t.diagnostic('verified '+count+' decoded JPEG frames: five backgrounds, focus/full, three sizes, four corners');
});
