import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import test from 'node:test'; import assert from 'node:assert/strict';
import {repairStoredModelNames} from '../services/mode-architecture/config-floor.mjs';
test('repairs only stored model names, leaves other data intact and is idempotent', t => {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-model-names-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const files=[path.join(dir,'openclaw.json'),path.join(dir,'agents/main/agent/models.json'),path.join(dir,'agents/other/agent/models.json')];
 const input={models:{providers:{test:{models:[{id:'x',name:'DeepSeek Â· WB', extra:'Â·'},{id:'y',name:'正常 · WB'}]}}}, untouched:{name:'Â·'}};
 const agent={providers:input.models.providers, untouched:input.untouched};
 for (const [i,f] of files.entries()) {fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(i?agent:input));}
 assert.equal(repairStoredModelNames(files[0],dir),3);
 for (const [i,f] of files.entries()) {const actual=JSON.parse(fs.readFileSync(f));const expected=structuredClone(i?agent:input);(i?expected.providers:expected.models.providers).test.models[0].name='DeepSeek · WB';assert.deepEqual(actual,expected);fs.utimesSync(f,1000000000,1000000000);}
 assert.equal(repairStoredModelNames(files[0],dir),0); for(const f of files) assert.equal(fs.statSync(f).mtimeMs,1000000000000);
});
