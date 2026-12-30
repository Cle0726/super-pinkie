import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {normalizeSteps, fillVars, macCombo, FlowStore, formatRun, createDeskTool, deskHintBlock, desktopAllowed, DESK_OPS} from '../services/mode-architecture/desk.mjs';
import {listPhonePlaybooks,phonePlaybookBlock} from '../services/mode-architecture/phone-playbooks.mjs';
import {comboToVk, DESK_PS1} from '../services/mode-architecture/desk-win.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));

test('keys: Windows virtual keys and Mac combos, unknown keys are refused', () => {
  assert.deepEqual(comboToVk('ctrl+shift+s'), [0x11, 0x10, 0x53]);
  assert.deepEqual(comboToVk('enter'), [0x0D]);
  assert.deepEqual(comboToVk('f5'), [0x74]);
  assert.throws(() => comboToVk('ctrl+banana'), /不认识的按键/);
  assert.deepEqual(macCombo('cmd+shift+s'), {key: 's', using: ['command down', 'shift down']});
  assert.deepEqual(macCombo('enter'), {code: 36, using: []});
  assert.throws(() => macCombo('cmd+shift'), /主键/);
});
test('normalizeSteps validates ops, required params and platform differences', () => {
  const win = normalizeSteps([{op: 'open_app', name: '记事本'}, {op: 'keys', keys: 'ctrl+a ctrl+c'}, {op: 'screenshot'}], {platform: 'win32', shotDir: '/x', now: 1});
  assert.deepEqual(win[1].vk, [[0x11, 0x41], [0x11, 0x43]]);
  assert.equal(win[2].path, path.join('/x', 'shot-1-3.png'));
  assert.throws(() => normalizeSteps([{op: 'fly'}]), /不认识/);
  assert.throws(() => normalizeSteps([{op: 'ui_click', window: 'a'}]), /缺参数 name/);
  assert.throws(() => normalizeSteps([{op: 'menu', app: 'a', path: ['文件']}], {platform: 'win32'}), /ui_click/);
  assert.throws(() => normalizeSteps([{op: 'click', x: 1, y: 2}], {platform: 'darwin'}), /computer/);
  assert.deepEqual(normalizeSteps([{op: 'menu', app: 'a', path: '文件 > 导出'}], {platform: 'darwin'})[0].path, ['文件', '导出']);
  assert.throws(() => normalizeSteps([]), /至少有一步/);
});
test('fillVars fills placeholders everywhere and names the missing one', () => {
  assert.deepEqual(fillVars([{op: 'type', text: '你好 {{名字}}'}], {名字: '小王'}), [{op: 'type', text: '你好 小王'}]);
  assert.throws(() => fillVars([{op: 'type', text: '{{内容}}'}], {}), /变量「内容」/);
});
test('the PowerShell script is ASCII only and covers every op it should', () => {
  assert.ok(/^[\x00-\x7F]*$/.test(DESK_PS1), 'non-ASCII characters break Windows PowerShell 5.1 without a BOM');
  assert.doesNotMatch(DESK_PS1, /\?\?|\? .* : /, 'no PowerShell 7 only syntax');
  for (const op of DESK_OPS.filter(name => name !== 'menu')) assert.ok(DESK_PS1.includes(`'${op}'`), op);
  const opens = (DESK_PS1.match(/\{/g) || []).length, closes = (DESK_PS1.match(/\}/g) || []).length;
  assert.equal(opens, closes, 'balanced braces');
});
test('flows: save, list, replay with vars, failures are counted', async () => {
  const store = new FlowStore(path.join(tmp(), 'flows.json'));
  const calls = [];
  const runner = async steps => { calls.push(steps); return {results: steps.map(step => ({op: step.op, ok: true})), foreground: '微信'}; };
  const tool = createDeskTool({}, {store, platform: 'win32', runner});
  let r = await tool.execute('1', {do: 'flows'});
  assert.match(r.content[0].text, /还没有存过/);
  const steps = [{op: 'windows'}, {op: 'wait_window', window: '微信'}, {op: 'ui_set', window: '微信', name: '搜索', value: '{{联系人}}'}, {op: 'ui_click', window:'微信', name:'{{联系人}}'}, {op: 'ui_set', window:'微信', name:'消息', value: '{{内容}}'}];
  assert.equal((await tool.execute('before',{do:'save_flow',name:'微信找人',steps})).isError,true);
  const original=fillVars(steps,{联系人:'测试',内容:'本地草稿'});
  assert.equal((await tool.execute('run',{do:'run',steps:original})).details.ok,true);
  calls.length=0;
  assert.equal((await tool.execute('literal',{do:'save_flow',name:'微信找人',steps:original})).isError,true);
  r = await tool.execute('2', {do: 'save_flow', name: '微信找人', steps, note: '打开微信找到联系人并填好内容，不发送'});
  assert.deepEqual(r.details.vars, ['联系人', '内容']);
  r = await tool.execute('3', {do: 'run_flow', name: '微信找人', vars: {联系人: '妈妈', 内容: '到家了'}});
  assert.equal(r.details.ok, true); assert.equal(calls[0][2].value, '妈妈'); assert.equal(calls[0][4].value, '到家了');
  r = await tool.execute('4', {do: 'run_flow', name: '微信找人', vars: {联系人: '妈妈'}});
  assert.equal(r.isError, true); assert.match(r.content[0].text, /变量「内容」/);
  assert.equal(store.list({platform: 'win32'})[0].runs, 1);
  assert.equal(store.list({platform: 'darwin'}).length, 0, 'flows are per platform');
  const hint = deskHintBlock('帮我发个微信给妈妈', {mode: 'chat', store, platform: 'win32'});
  assert.match(hint, /微信找人/); assert.match(hint, /变量：联系人、内容/);
  assert.equal(deskHintBlock('今天天气怎么样', {mode: 'chat', store}), '');
  assert.equal(deskHintBlock('打开微信', {mode: 'none', store}), '');
  for(let i=0;i<3;i++) store.mark('微信找人',false);
  const before=calls.length;
  r=await tool.execute('old',{do:'run_flow',name:'微信找人',vars:{联系人:'测试',内容:'草稿'}});
  assert.match(r.content[0].text,/只读/);assert.equal(calls.length,before);
  assert.doesNotMatch(deskHintBlock('打开微信',{mode:'chat',store,platform:'win32'}),/微信找人/);
  r = await tool.execute('5', {do: 'delete_flow', name: '微信找人'});
  assert.equal(store.list({platform: 'win32'}).length, 0);
});
test('a failed step stops the run and tells what to do next', async () => {
  const runner = async steps => ({results: [{op: 'windows', ok: true, windows: []}, {op: 'ui_click', ok: false, error: "NO_ELEMENT: nothing named '保存'"}], foreground: '记事本'});
  const tool = createDeskTool({}, {store: new FlowStore(path.join(tmp(), 'f.json')), platform: 'win32', runner});
  const r = await tool.execute('1', {steps: [{op: 'windows'}, {op: 'ui_click', window: '记事本', name: '保存'}, {op: 'ui', window:'记事本'}]});
  assert.equal(r.isError, true); assert.equal(r.details.done, 1);
  assert.match(r.content[0].text, /后面 1 步没有执行/); assert.match(r.content[0].text, /先发一步/); assert.match(r.content[0].text, /现在最前面的窗口：记事本/);
});
test('formatRun lists controls by their real names', () => {
  const text = formatRun({results: [{op: 'ui', ok: true, window: '记事本', total: 2, elements: [{name: '文件', type: 'MenuItem', id: ''}, {name: '保存', type: 'Button', id: 'save', enabled: false}]}], foreground: ''}, 1);
  assert.match(text, /MenuItem「文件」/); assert.match(text, /Button「保存」 id=save（不可用）/);
});

test('an upgraded app quarantines stale saved steps after the first mismatch on both phone and desktop',async t=>{
  const dir=tmp();t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=new FlowStore(path.join(dir,'flows.json'));
  const platform='win32',opts={store,platform,isPhone:true};
  const name='旧版清单样例';
  const steps=[{op:'ui_set',window:'Roster',name:'Subject',value:'{{标题}}'},
    {op:'ui_click',window:'Roster',name:'Missing'}];
  store.save(name,steps,{platform});
  assert.equal(listPhonePlaybooks(opts).savedCount,1);
  let attempts=0;
  const tool=createDeskTool({}, {...opts,runner:async()=>{
    attempts++;
    return {results:[{op:'ui_set',ok:true},{op:'ui_click',ok:false,error:'NO_ELEMENT: renamed'}]};
  }});
  const replay=()=>tool.execute('r',{do:'run_flow',name,vars:{标题:'只留本地'}});
  const r=await replay();
  assert.equal(r.details.done,1);
  assert.deepEqual([r.details.recovery.step,r.details.recovery.replay],[2,false]);
  assert.equal(store.get(name).review,true);
  assert.equal(listPhonePlaybooks(opts).savedCount,0);
  assert.doesNotMatch(deskHintBlock('打开微信',opts),/旧版清单样例/);
  assert.doesNotMatch(phonePlaybookBlock('打开微信',opts),/旧版清单样例/);
  assert.match((await tool.execute('l',{do:'flows'})).content[0].text,/待复核/);
  assert.equal((await replay()).isError,true);
  assert.equal(attempts,1);
  assert.doesNotMatch(JSON.stringify(store.read()),/只留本地/);
  assert.deepEqual(store.get(name).steps,steps);
  store.save(name,[{op:'ui',window:'Roster'}],{platform});
  assert.equal(listPhonePlaybooks(opts).savedCount,1);
  for(let i=0;i<3;i++)store.mark(name,false);
  assert.equal(listPhonePlaybooks(opts).savedCount,0);
});

test('提示跟着权限档位走：没有电脑工具的两档不再叫她去用', () => {
  const chat = {tools: {profile: 'minimal', alsoAllow: ['pinkie_mode_ask']}};
  const work = {tools: {profile: 'coding', alsoAllow: ['pinkie_model_capability']}, agents: {list: [{id: 'main', tools: {deny: ['skill_workshop']}}]}};
  for (const config of [chat, work]) {
    assert.equal(desktopAllowed(config), false);
    assert.equal(deskHintBlock('打开微信', {mode: 'chat', platform: 'win32', store: new FlowStore(path.join(tmp(), 'flows.json')), config}), '');
  }
  assert.equal(desktopAllowed({}), true);
  assert.equal(desktopAllowed({tools: {profile: 'full'}}), true);
  assert.equal(desktopAllowed({tools: {profile: 'coding', alsoAllow: ['computer']}}), true);
  assert.equal(desktopAllowed({tools: {profile: 'coding'}, agents: {entries: {project: {tools: {profile: 'full'}}}}}), true);
  assert.equal(desktopAllowed({tools: {profile: 'minimal'}, agents: {list: [{id: 'phone', tools: {allow: ['computer_flow']}}]}}), true);
});

test('通用操作的临时提示和手册一致：用 computer_flow；只有独有模板才用 computer', () => {
  const general = deskHintBlock('打开记事本写一段话', {mode: 'chat', platform: 'win32', store: new FlowStore(path.join(tmp(), 'flows.json')), config: {}});
  assert.match(general, /按手册用 computer_flow/);
  assert.doesNotMatch(general, /优先 computer，/);
});
