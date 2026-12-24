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
  const result = await computer.execute('1', {action: 'click'});
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /background_unavailable/);
});

test('Windows: a missing action and a dead driver are plain errors', async () => {
  assert.equal((await tool({}).computer.execute('1', {})).isError, true);
  const broken = tool(() => { throw new Error('画面组件意外退出，请重试。'); });
  const result = await broken.computer.execute('1', {action: 'click'});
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
