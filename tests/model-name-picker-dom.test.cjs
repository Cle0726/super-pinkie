const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const vm = require('node:vm');
const source = fs.readFileSync(process.env.PICKER_SOURCE || 'ui/injections/laolao-model-picker.js', 'utf8').replace(/\}\)\(\);\s*$/, 'window.testPicker = {repairModelName, repairOptionName, presentationModels, writeTriggerLabel};})();');
function boot() { const document = {addEventListener(){}, createElement(){return {className:'', textContent:'', setAttribute(){}}}}; const window = {addEventListener(){}, removeEventListener(){}}; vm.runInNewContext(source,{window,document,requestAnimationFrame(){}}); return window.testPicker; }
test('picker fixes catalog and native option text without removing binding markers', () => {
 const p=boot(), bad='DeepSeek V4.1 Flash \u00c2\u00b7 WB';
 assert.equal(p.presentationModels([{provider:'mm',id:'deepseek-v4.1-flash',name:bad}])[0].name,'DeepSeek V4.1 Flash');
 const marker={nodeType:8,data:'lit'}, text={nodeType:3,data:bad}; const title={childNodes:[marker,text]};
 p.repairOptionName({querySelector:()=>title}); assert.equal(text.data,'DeepSeek V4.1 Flash \u00b7 WB'); assert.equal(title.childNodes[0],marker);
 let owned; const label={textContent:bad,style:{setProperty(){}}, after(n){owned=n; n.replaceChildren=(...c)=>{n.children=c;}; n.querySelector=()=>null;}};
 p.writeTriggerLabel(label,p.repairModelName(bad),''); assert.equal(owned.children[0].textContent,'DeepSeek V4.1 Flash \u00b7 WB');
});
