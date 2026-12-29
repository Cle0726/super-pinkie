import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const script=fs.readFileSync(new URL('../desktop/macos/pinkie/Sources/BrowserControl.js',import.meta.url),'utf8');

function page(){
  const listeners=new Set();
  const document={location:{origin:'https://example.test'},querySelectorAll:()=>[],
    addEventListener:(name,fn)=>listeners.add(fn),removeEventListener:(name,fn)=>listeners.delete(fn)};
  const world={document,location:document.location,setTimeout(){}};
  vm.runInNewContext(script,world);
  const input={ownerDocument:document,matches:q=>q==='input[type=file]',accept:'.pdf,image/*',multiple:false};
  const args={origin:document.location.origin,items:[{name:'简历.pdf',size:24,type:'application/pdf'}]};
  return {control:world.__pinkieBrowserControl,input,args,listeners};
}
test('hidden input accepts PDF and image MIME, rejects wrong type, multiple files and origin changes before selection',()=>{
  const {control:c,input,args:p}=page();
  assert.equal(c.filePlan(input,p).mode,'input');
  assert.equal(c.filePlan(input,{...p,items:[{name:'img',type:'image/jpeg'}]}).mode,'input');
  assert.match(c.filePlan(input,{...p,items:[{name:'file.txt',type:'text/plain'}]}).reason,/格式/);
  assert.match(c.filePlan(input,{...p,items:[...p.items,...p.items]}).reason,/一个/);
  assert.match(c.filePlan(input,{...p,origin:'https://different.test'}).reason,/网站/);
});
test('receipt ignores unrelated file changes, retains a synchronous consumed selection, then detaches',()=>{
  const {control:c,input,args:p,listeners}=page();
  c.filePlan(input,p);
  for(const fn of listeners)fn({target:{files:p.items}});
  assert.equal(c.fileReceipt(input).count,0);
  c.filePlan(input,p);
  input.files=p.items;
  for(const fn of listeners)fn({target:input});
  input.files=[];
  const result=c.fileReceipt(input);
  assert.equal(result.count,1);
  assert.equal(result.uploadComplete,null);
  assert.equal(listeners.size,0);
  c.filePlan(input,p);
  assert.equal(c.fileReceipt(input).count,0);
});
