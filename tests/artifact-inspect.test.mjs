import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {crc32, deflateRawSync} from 'node:zlib';
import {ArtifactStore} from '../services/mode-architecture/artifacts.mjs';
import {createHash} from 'node:crypto';
import {inspectArtifact} from '../services/mode-architecture/artifact-inspect.mjs';

function fixture(t){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'chat-tabs-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=new ArtifactStore(path.join(dir,'index'));
  const record=(name,bytes)=>{
    const file=path.join(dir,name);
    fs.writeFileSync(file,bytes);
    return store.record({file,sessionKey:'agent:main:main',source:'delivery'});
  };
  return {store,record,dir};
}
function zip(name,raw,declared=raw.length){
  const b=Buffer.from(name), data=deflateRawSync(raw);
  const header=Buffer.alloc(30),center=Buffer.alloc(46),end=Buffer.alloc(22);
  header.writeUInt32LE(0x04034b50);
  header.writeUInt16LE(8,8);
  header.writeUInt32LE(crc32(raw),14);
  header.writeUInt32LE(data.length,18);
  header.writeUInt32LE(declared,22);
  header.writeUInt16LE(b.length,26);
  center.writeUInt32LE(0x02014b50);
  header.copy(center,6,4,30);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1,8); end.writeUInt16LE(1,10);
  end.writeUInt32LE(center.length+b.length,12);
  end.writeUInt32LE(header.length+b.length+data.length,16);
  return Buffer.concat([header,b,data,center,b,end]);
}
test('only a selected archive entry can be decoded and no files are extracted',async t=>{
  const {store,record,dir}=fixture(t);
  const {id}=record('garden.zip',zip('note/花.txt',Buffer.from('sunflower')));
  assert.deepEqual((await store.inspect({id})).entries,['note/花.txt']);
  assert.equal((await store.inspect({id,entry:'note/花.txt'})).data,'sunflower');
  assert.equal((await store.inspect({id,entry:'../fake.txt'})).ok,false);
  assert.deepEqual(fs.readdirSync(dir).sort(),['garden.zip','index']);
  for(const [name,size] of [['../a',1],['D:/bad',1],['/bad',1],['bad\\file',1],['huge',10000000]]){
    record('garden.zip',zip(name,Buffer.from('x'),size));
    assert.equal((await store.inspect({id})).ok,false,name);
  }
});
test('inspector preserves UTF-8 across pages and rejects stale, invented or unindexed paths',async t=>{
  const {store,record}=fixture(t);
  const input='春'.repeat(50000);
  const item=record('long.log',input);
  const id=item.id;
  const first=await store.inspect({id});
  assert.ok(first.next>0);
  assert.equal(first.data+(await store.inspect({id,offset:first.next})).data,input);
  await assert.rejects(store.inspect({id:'__proto__'}));
  await assert.rejects(store.inspect({id,offset:-1}));
  fs.writeFileSync(item.versions[0].snapshot,'坏'.repeat(50000));
  assert.equal((await store.inspect({id})).ok,false);
  assert.equal(store.rename(id,'花园').item.title,'花园');
  assert.throws(()=>store.rename(id,'\n'));
});
test('sniffs disguised files, limits previews and keeps mail strictly plain text',async t=>{
  const {store,record,dir}=fixture(t);
  const preview=(name,bytes)=>store.inspect({id:record(name,bytes).id});
  // 改了扩展名的程序看不了，作品库不收；解析器自己照样认得出来并拦下。
  const program=Buffer.from('4d5a9000','hex');
  assert.equal(record('program.log',program),null);
  assert.equal((await inspectArtifact({file:path.join(dir,'program.log'),ext:'log',size:program.length,sha256:createHash('sha256').update(program).digest('hex')})).type,'blocked');
  assert.equal((await preview('a.log',Buffer.from('89504e470d0a1a0a','hex'))).mime,'image/png');
  const mail=await preview('a.eml','From: A\r\nContent-Type: text/html\r\n\r\n<script>bad()</script><img src="https://example.invalid"><p>Hello</p>');
  assert.equal(mail.type,'text');
  assert.match(mail.data,/Hello/);
  assert.doesNotMatch(mail.data,/bad|https|script/);
  assert.equal((await preview('bad.glb','no geometry')).ok,false);
  assert.equal((await preview('a.obj','v 1 2 3\nf 1 2 3')).ok,false);
  assert.equal((await preview('a.obj','v 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3')).type,'mesh');
});
