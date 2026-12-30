import test from 'node:test';
import assert from 'node:assert/strict';
import {createCuaComputerTool, interruptComputer} from '../services/mode-architecture/computer-tool.mjs';
import {createWorker} from '../services/mode-architecture/live-worker.mjs';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';

const never = () => assert.fail('常驻执行器在时不该另起进程');
const tool = reply => { const jobs = []; const driver = {run: async (job, options) => { jobs.push({job, options}); return typeof reply === 'function' ? reply(job) : reply; }}; return {jobs, computer: createCuaComputerTool({}, never, {}, driver)}; };

test('Windows: any action goes to the resident driver; text and picture both come back', async () => {
  const {jobs, computer} = tool({text: '窗口 记事本', data: {tree_markdown: '[1] Button "保存"'}, images: [{mimeType: 'image/jpeg', data: 'AQID'}]});
  const result = await computer.execute('1', {action: 'get_window_state', arguments: {pid: 1, window_id: 2}, timeout_ms: 5000});
  assert.deepEqual(jobs, [{job: {op: 'tool', tool: 'get_window_state', args: {pid: 1, window_id: 2}}, options: {timeoutMs: 5000}}]);
  assert.equal(result.isError, false);
  assert.match(result.content[0].text, /记事本[\s\S]*保存/);
  assert.deepEqual(result.content[1], {type: 'image', data: 'AQID', mimeType: 'image/jpeg'});
  assert.match(computer.description, /不抢用户的鼠标和焦点/);
});

test('Windows: a refusal keeps the driver\'s own explanation so the next try can differ', async () => {
  const {computer} = tool({text: 'background_unavailable: use foreground', isError: true});
  const result = await computer.execute('1', {action: 'click',arguments:{pid:1,window_id:2}});
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /background_unavailable/);
});

test('Windows: a missing action and a dead driver are plain errors', async () => {
  assert.equal((await tool({}).computer.execute('1', {})).isError, true);
  const broken = tool(() => { throw new Error('画面组件意外退出，请重试。'); });
  const result = await broken.computer.execute('1', {action: 'click',arguments:{pid:1,window_id:2}});
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /意外退出/);
});

test('takeover stops the running batch and says why', async () => {
  const slot = {}, children = [];
  const forkImpl = () => { const child = {on() {}, send(_job, done) { done(null); }, kill() { child.killed = true; }}; children.push(child); return child; };
  slot[Symbol.for('pinkie.computerWorker')] = startWorker({root: 'x', forkImpl});
  const running = slot[Symbol.for('pinkie.computerWorker')].run({op: 'tool', tool: 'run_steps', args: {}});
  interruptComputer(slot);
  await assert.rejects(running, /用户接管了电脑/);
  assert.equal(children[0].killed, true);
  interruptComputer({});
});

test('worker: captures are capped for the conversation unless the model asks for a size', async () => {
  const seen = [], call = async () => ({data: {}});
  call.raw = async (name, args) => { seen.push([name, args]); return {text: 'ok', images: [{data: 'AA=='}]}; };
  const photon = {PhotonImage: {new_from_byteslice: () => ({get_bytes_jpeg: () => Buffer.from([1, 2, 3]), free() {}})}};
  const run = createWorker({call, photon});
  const result = await run({op: 'tool', tool: 'get_desktop_state', args: {}});
  assert.deepEqual(result.images, [{mimeType: 'image/jpeg', data: 'AQID'}]);
  await run({op: 'tool', tool: 'get_window_state', args: {max_image_dimension: 0}});
  await run({op: 'tool', tool: 'click', args: {x: 1}});
  const own = {session: '碧琪'}, pointer = seen.splice(0, 2);
  assert.deepEqual(pointer.map(([name, args]) => [name, args.session, args.enabled]), [['set_agent_cursor_enabled', '碧琪', true], ['set_agent_cursor_motion', '碧琪', undefined]], '先画出碧琪自己的鼠标，只画一次');
  assert.deepEqual(seen.map(([, args]) => args), [{max_image_dimension: 1366, ...own}, {max_image_dimension: 0, ...own}, {x: 1, ...own}]);
  await run({op: 'tool', tool: 'click', args: {x: 1, session: 'mine'}}); assert.deepEqual(seen.at(-1)[1], {x: 1, session: 'mine'});
});

test('Windows batch checks only a fresh static label on the same window, never replays an unconfirmed click', async () => {
  for (const [pid,tree,expected] of [[1,'- Text "已保存" [id=34]','label_seen'],[2,'- Text "已保存"','unconfirmed'],[1,'- [1] Edit "已保存"','unconfirmed'],[1,'- Text "未保存"','unconfirmed']]) {
    const {jobs, computer}=tool(job=>job.tool==='run_steps' ? {text:'已保存'} : {data:{pid,window_id:2,tree_markdown:tree}});
    const stages=[];
    const result=await computer.execute('abc',{action:'run_steps',arguments:{pid:1,window_id:2,steps:[{tool:'click'}],expect_label:'已保存'}},undefined,u=>stages.push(u.details.stage));
    assert.deepEqual(stages,['executing','verifying']);
    assert.deepEqual(jobs.map(x=>x.job.tool),['run_steps','get_window_state']);
    assert.equal(jobs[0].job.args.expect_label,undefined);
    assert.equal(jobs[1].job.args.include_screenshot,false);
    assert.equal(result.details.verification,expected);
    if(expected==='unconfirmed') assert.match(result.content[0].text,/禁止重复/);
  }
});
test('Cancellation during a batch suppresses both reread and replay', async()=>{
  const abort=new AbortController();
  const {computer,jobs}=tool(()=>{abort.abort();return {text:'clicked'};});
  const result=await computer.execute('abc',{action:'run_steps',arguments:{pid:1,window_id:2,steps:[{tool:'click'}],expect_label:'done'}},abort.signal);
  assert.equal(jobs.length,1);
  assert.equal(result.details.verification,'unconfirmed');
});

test('Windows: exact title binds one read to a unique window, never guesses when ambiguous',async()=>{
  const item={pid:44,window_id:88,title:'Draft'};
  for(const list of [[item],[item,item],[{...item,title:'Draft 2'}]]){
    const {jobs,computer}=tool(({tool})=>tool==='list_windows'?{data:{windows:list}}:{data:{...item,tree_markdown:'text'}});
    const out=await computer.execute('t',{action:'get_window_state',arguments:{window_title:'Draft'}});
    if(list.length===1 && list[0]===item){
      assert.deepEqual(jobs[1].job.args,{pid:44,window_id:88,include_screenshot:false});
      assert.match(out.content[0].text,/pid=44 window_id=88/);
    }else{
      assert.equal(out.isError,true);
      assert.equal(jobs.length,1);
    }
  }
});
test('Windows: a stale handle cannot deliver a different window to the planner',async()=>{
  const {computer}=tool(({tool})=>tool==='list_windows'?{data:{windows:[{pid:1,window_id:2,title:'Draft'}]}}:
    {data:{pid:1,window_id:3,tree_markdown:'wrong window'}});
  const out=await computer.execute('a',{action:'get_window_state',arguments:{window_title:'Draft'}});
  assert.equal(out.isError,true);
  assert.doesNotMatch(out.content[0].text,/wrong window/);
});

test('Windows: run_steps defaults observe.include_screenshot to false and strips unlabeled UIA noise containers', async () => {
  const {jobs, computer} = tool({
    text: 'done',
    data: {tree_markdown: [
      '- Pane "" [id=1]',
      '  - Pane "" [bounds=1,2,3,4]',
      '  - Custom "" [clickable]',
      '  - Thumb "" [5]',
      '  - Group ""',
      '  - Custom "" [bounds=0,0,10,10]',
      '  - [4] Button "保存草稿"',
      '  - Text "已保存 1 次"',
    ].join('\n')},
  });
  const out = await computer.execute('b1', {
    action: 'run_steps',
    arguments: {pid: 1, window_id: 2, steps: [{tool: 'click'}], observe: {}},
  });
  assert.equal(jobs[0].job.args.observe.include_screenshot, false);
  assert.match(out.content[0].text, /\[4\] Button "保存草稿"/);
  assert.match(out.content[0].text, /Text "已保存 1 次"/);
  assert.doesNotMatch(out.content[0].text, /Pane "" \[bounds|Group ""/);
  for (const control of ['Pane "" [id=1]', 'Custom "" [clickable]', 'Thumb "" [5]', 'Custom "" [bounds=0,0,10,10]']) {
    assert.ok(out.content[0].text.includes(control));
  }

  // Explicit include_screenshot: true is always preserved
  await computer.execute('b2', {
    action: 'run_steps',
    arguments: {pid: 1, window_id: 2, steps: [{tool: 'click'}], observe: {include_screenshot: true}},
  });
  assert.equal(jobs[1].job.args.observe.include_screenshot, true);
});

test('Mac: a screenshot comes back as a picture, not as pages of base64 text', {skip: process.platform === 'win32'}, async () => {
  const environment = {OPENCLAW_CUA_DRIVER_ENDPOINT: JSON.stringify({binaryPath: '/x/cua-driver', socketPath: '/x/cua.sock'})};
  const png = 'iVBORw0KGgo' + 'A'.repeat(4000);
  const computer = createCuaComputerTool({}, async () => ({stdout: JSON.stringify({screenshot_png_b64: png, screenshot_width: 10})}), environment, null);
  const result = await computer.execute('1', {action: 'get_desktop_state'});
  assert.equal(result.isError, false);
  assert.ok(result.content[0].text.length < 200, result.content[0].text.slice(0, 200));
  assert.deepEqual(result.content[1], {type: 'image', data: png, mimeType: 'image/png'});
});
