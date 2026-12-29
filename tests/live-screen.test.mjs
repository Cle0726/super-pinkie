import test from 'node:test';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createBrowserShot} from '../services/mode-architecture/official-service.mjs';
import {createLiveScreen, parseInput, registerLiveScreen, startWorker} from '../services/mode-architecture/live-screen.mjs';
import {cliDriver, createWorker} from '../services/mode-architecture/live-worker.mjs';

const phone = {who: 'phone-1', name: '我的手机'}, other = {who: 'phone-2', name: '平板'};
function rig(options = {}) {
  let screen = 'a', clock = 0;
  const jobs = [];
  const worker = {stop() {}, async run(job) {
    jobs.push(job);
    if (job.op !== 'frame') return {ok: true};
    return job.seen === screen ? {same: true, hash: screen} : {hash: screen, data: 'jpeg-' + screen, width: 640, height: 400, screenWidth: 2560, screenHeight: 1600};
  }};
  const live = createLiveScreen({worker, pollMs: 5, now: () => Date.now() + clock, ...options});
  return {live, jobs, show: next => { screen = next; }, skip: ms => { clock += ms; }};
}

test('frame: first frame, unchanged, then the next one as soon as the screen changes', async () => {
  const {live, show} = rig();
  const first = await live.frame({}, phone);
  assert.equal(first.data, 'jpeg-a');
  assert.deepEqual(await live.frame({after: first.id}, phone), {id: 'a', unchanged: true});
  const waiting = live.frame({after: first.id, waitMs: 2000}, phone);
  setTimeout(() => show('b'), 20);
  assert.equal((await waiting).data, 'jpeg-b');
});

test('frame: two phones share one capture; a late phone still gets the picture', async () => {
  const {live, jobs} = rig();
  const [one, two] = await Promise.all([live.frame({}, phone), live.frame({}, other)]);
  assert.equal(jobs.length, 1);
  assert.equal(one.data, two.data);
  assert.equal((await live.frame({}, {who: 'late', name: ''})).data, 'jpeg-a');
});

test('input needs control, and only one device holds it', async () => {
  const {live, jobs} = rig();
  await assert.rejects(live.input({kind: 'click', x: 0.5, y: 0.5}, phone), /先接管/);
  assert.equal(live.control({action: 'take'}, phone).control.mine, true);
  assert.throws(() => live.control({action: 'take'}, other), /我的手机/);
  assert.throws(() => live.control({action: 'release'}, other), /不在你手上/);
  await assert.rejects(live.input({kind: 'click', x: 0.5, y: 0.5}, other), /先接管/);
  await live.input({kind: 'click', x: 0.5, y: 0.25}, phone);
  assert.deepEqual(jobs, [{op: 'input', kind: 'click', x: 0.5, y: 0.25, button: 'left', count: 1}]);
});

test('takeover interrupts the running steps, holds the next one, and asks for a fresh look after hand-back', async () => {
  let interrupted = 0;
  const {live} = rig({interrupt: () => { interrupted += 1; }});
  assert.equal(await live.gate('computer_flow', {}, 's'), undefined);
  live.control({action: 'take'}, phone);
  assert.equal(interrupted, 1);
  let settled = false;
  const held = live.gate('computer_flow', {}, 's').then(reason => { settled = true; return reason; });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(settled, false);
  assert.equal(await live.gate('read', {}, 's'), undefined, '不动电脑的工具不受影响');
  live.control({action: 'release'}, phone);
  assert.match(await held, /已经交还/);
  assert.equal(await live.gate('computer_flow', {}, 's'), undefined, '只提醒一次');
});

test('hand-back between two steps is still noticed; looking at the screen is allowed at once', async () => {
  const {live} = rig();
  const visit = async () => { live.control({action: 'take'}, phone); await live.input({kind: 'text', text: 'x'}, phone); live.control({action: 'release'}, phone); };
  await visit();
  assert.match(await live.gate('computer', {action: 'click'}), /已经交还/);
  await visit();
  assert.equal(await live.gate('computer', {action: 'get_desktop_state'}), undefined);
  assert.equal(await live.gate('computer', {action: 'click'}), undefined);
});

test('a phone that vanishes while in control does not hand the computer back silently', async () => {
  const {live, skip} = rig({silentMs: 1000});
  live.control({action: 'take'}, phone);
  skip(1500);
  assert.match(await live.gate('computer_flow'), /离开了/);
  assert.equal((await live.status({}, other)).control, null);
});

test('status waits for a change and tells the phone when the computer is being used', async () => {
  const {live} = rig();
  const {rev} = await live.status({}, phone);
  const waiting = live.status({rev, waitMs: 2000}, phone);
  await live.gate('computer_flow', {}, 'agent:main:main');
  assert.deepEqual((({tool, session}) => ({tool, session}))((await waiting).working), {tool: 'computer_flow', session: 'agent:main:main'});
});

test('one continuous session keeps its window ID, but not its old step or a stale window on turn end', async () => {
  const {live, skip} = rig();
  const state = async () => (await live.status({}, phone)).working;
  for (const tool of ['get_guide', 'list_tools', 'describe_tool']) {
    await live.gate('computer', {action: tool}, 's');
    assert.equal(await state(), null);
  }
  await live.gate('computer_flow', {do: 'flows'}, 's');
  assert.equal(await state(), null);
  await live.gate('computer', {action: 'get_desktop_state'}, 's');
  const first = await state();
  live.finished('computer', 's');
  skip(200);
  await live.gate('computer_flow', {do: 'run_flow', name: '打开文件'}, 's');
  const second = await state();
  assert.equal(second.since, first.since);
  assert.notEqual(second.step, first.step);
  live.turnEnded('other');
  assert.deepEqual(await state(), second);
  live.turnEnded('s');
  assert.equal(await state(), null);
  skip(200);
  await live.gate('computer', {action: 'get_window_state'}, 's');
  assert.notEqual((await state()).since, first.since);
  skip(200);
  await live.gate('app_browser', {action: 'open'}, 'other');
  live.turnEnded('s');
  assert.equal((await state()).session, 'other');
});

test('switched off: no picture, no takeover', async () => {
  const {live} = rig({allowed: () => false});
  await assert.rejects(live.frame({}, phone), /没有开放/);
  assert.throws(() => live.control({action: 'take'}, phone), /没有开放/);
});

test('input is validated before it reaches the computer', () => {
  assert.deepEqual(parseInput({kind: 'key', keys: 'Ctrl+C'}), {kind: 'key', keys: ['ctrl', 'c']});
  assert.deepEqual(parseInput({kind: 'scroll', x: 0, y: 1, direction: 'down', amount: 999}).amount, 20);
  for (const bad of [{kind: 'click', x: 1.2, y: 0}, {kind: 'click', x: NaN, y: 0}, {kind: 'key', keys: 'ctrl+banana'}, {kind: 'key', keys: ''}, {kind: 'text', text: ''}, {kind: 'text', text: 'a'.repeat(2001)}, {kind: 'scroll', x: 0, y: 0, direction: 'in'}, {kind: 'exec'}]) assert.throws(() => parseInput(bad), {plain: true});
});

test('worker: taps use the pixels of the last capture, one job at a time', async () => {
  const calls = [];
  const photon = {PhotonImage: {new_from_byteslice: () => ({get_width: () => 640, get_height: () => 400, get_bytes_jpeg: () => Buffer.from('j'), free() {}})}};
  const run = createWorker({photon, call: async (tool, args) => { calls.push([tool, args]); return {data: {screen_width: 2560, screen_height: 1600}, image: Buffer.from('png').toString('base64')}; }});
  const got = await run({op: 'frame', maxEdge: 640, quality: 50});
  assert.deepEqual([got.width, got.screenWidth], [640, 2560]);
  assert.deepEqual(await run({op: 'frame', maxEdge: 640, quality: 50, seen: got.hash}), {same: true, hash: got.hash});
  await run({op: 'input', kind: 'click', x: 0.5, y: 1, button: 'right', count: 1});
  assert.deepEqual((({x, y, button}) => [x, y, button])(calls.at(-1)[1]), [320, 399, 'right']);
  await run({op: 'input', kind: 'key', keys: ['ctrl', 's']});
  assert.equal(calls.at(-1)[0], 'hotkey');
  await run({op: 'input', kind: 'key', keys: ['enter']});
  assert.deepEqual([calls.at(-1)[0], calls.at(-1)[1].key], ['press_key', 'return']);
});

test('worker process: missing driver is a clear message, not a hang', {skip: process.platform === 'darwin'}, async () => {
  const worker = startWorker({root: new URL('./live-screen.test.mjs', import.meta.url).href});
  try { await assert.rejects(worker.run({op: 'frame', maxEdge: 320, quality: 40}), /缺少画面组件/); } finally { worker.stop(); }
});

test('registered once per process, with per-method scopes and the client identity', async () => {
  const slot = {}, methods = new Map(), hooks = [];
  const api = {registerGatewayMethod: (name, handler, options) => methods.set(name, {handler, ...options}), on: name => hooks.push(name)};
  const {live} = rig();
  slot[Symbol.for('pinkie.liveScreen')] = live;
  assert.equal(registerLiveScreen(api, {slot}), registerLiveScreen(api, {slot}));
  assert.equal(methods.get('pinkie.live.input').scope, 'operator.write');
  let reply;
  await methods.get('pinkie.live.control').handler({params: {action: 'take'}, client: {connect: {device: {id: 'd1'}, client: {displayName: '小米'}}}, respond: (...args) => { reply = args; }});
  assert.equal(reply[1].control.name, '小米');
  assert.ok(hooks.includes('before_tool_call'));
});

test('phone picture: Pinkie\'s own pointer is drawn in, moves on its own, and is asked for only while she works', async () => {
  const drawn = [], photon = {watermark: (_picture, _arrow, x, y) => drawn.push([Number(x), Number(y)]), PhotonImage: class { static new_from_byteslice() { return {get_width: () => 640, get_height: () => 400, get_bytes_jpeg: () => Buffer.from('j'), free() {}}; } free() {} }};
  const call = async () => ({data: {screen_width: 1280, screen_height: 800}, image: 'AA=='}); call.raw = async () => ({data: {enabled: true, position: {x: 3, y: 4}}});
  const run = createWorker({photon, call}), at = pointer => run({op: 'frame', maxEdge: 640, quality: 50, pointer});
  const plain = await at(undefined), here = await at({x: 200, y: 100}), moved = await at({x: 300, y: 100});
  assert.deepEqual(drawn, [[100, 50], [150, 50]]); assert.equal(new Set([plain.hash, here.hash, moved.hash]).size, 3, '画面没变、指针动了也算新的一帧');
  assert.equal((await at({x: 5000, y: 1})).hash, plain.hash, '指针在别的屏幕上就不画'); assert.deepEqual(await run({op: 'pointer'}), {x: 3, y: 4});
  const jobs = []; let asked = 0; const live = createLiveScreen({worker: {run: async job => { jobs.push(job); return {hash: String(jobs.length), data: 'x'}; }, stop() {}}, pointer: async () => { asked += 1; return {x: 1, y: 2}; }});
  await live.frame({}, {who: 'p'}); assert.equal(asked, 0); await live.gate('computer', {action: 'click'}, 's'); await live.frame({}, {who: 'p'});
  assert.deepEqual([asked, jobs[0].pointer, jobs[1].pointer], [1, undefined, {x: 1, y: 2}]);
});

test('default desktop, opt-in window focus, automatic browser follow and desktop-only takeover', async () => {
  const jobs = [];
  const worker = {stop() {}, async run(job) {
    jobs.push(job);
    if (job.op === 'encode') return {hash: `b-${jobs.length}`, data: 'jpeg-browser', width: 640, height: 400, screenWidth: 1280, screenHeight: 800, source: job.source};
    if (job.op === 'frame') return {hash: `${job.window ? 'w' : 'd'}-${jobs.length}`, data: job.window ? 'jpeg-win' : 'jpeg-desk', width: 640, height: 400, screenWidth: 1280, screenHeight: 800, source: job.window ? 'window' : 'desktop'};
    return {ok: true};
  }};
  let browserPng = 'QlJPV1NFUg==';
  const live = createLiveScreen({worker, browserShot: async () => browserPng});

  // Operating a background window: phone sees that window without bringing it to foreground.
  await live.gate('computer', {action: 'click', arguments: {pid: 42, window_id: 99, x: 10, y: 20}}, 'agent:main:main');
  assert.equal((await live.frame({}, phone)).source, 'desktop');
  const winFrame = await live.frame({source:'focus'}, phone);
  assert.equal(winFrame.source, 'window');
  assert.deepEqual(jobs.at(-1).window, {pid: 42, window_id: 99});

  // Explicitly asking for desktop or taking over always returns the primary desktop for accurate taps.
  const forced = await live.frame({source: 'desktop'}, phone);
  assert.equal(forced.source, 'desktop');
  assert.equal(jobs.at(-1).window, undefined);

  // The phone does not need to request focus for an embedded browser.
  await live.gate('app_browser', {action: 'open', url: 'https://example.com'}, 'agent:main:main');
  assert.equal((await live.status({}, phone)).working.source, 'browser');
  assert.equal((await live.frame({}, phone)).source, 'browser');
  assert.equal((await live.frame({source:'desktop'},phone)).source,'browser');
  const browserFrame = await live.frame({source:'focus'}, phone);
  assert.equal(browserFrame.source, 'browser');
  assert.equal(jobs.at(-1).op, 'encode');

  // Taking over switches live view to primary desktop so touch coordinates stay aligned.
  live.control({action: 'take'}, phone);
  const taken = await live.frame({source:'focus'}, phone);
  assert.equal(taken.source, 'desktop');
  live.control({action: 'release'}, phone);

  // A missing browser screenshot must never disclose unrelated desktop pixels.
  browserPng = '';
  await live.gate('app_browser', {action: 'snapshot'}, 'agent:main:main');
  const fallback = await live.frame({source:'focus'}, phone);
  assert.equal(fallback.source, 'browser');
  assert.equal(jobs.at(-1).waiting,true);
});

test('worker window frame captures target window, maps pointer into window bounds, and falls back to desktop on failure', async () => {
  const drawn = [], calls = [];
  const photon = {
    watermark: (_pic, _arrow, x, y) => drawn.push([Number(x), Number(y)]),
    PhotonImage: class { static new_from_byteslice() { return {get_width: () => 500, get_height: () => 400, get_bytes_jpeg: () => Buffer.from('j'), free() {}}; } free() {} },
  };
  let winOk = true;
  const call = async (tool, args) => { calls.push(['call', tool, args]); return {data: {screen_width: 1920, screen_height: 1080}, image: 'REVTSw=='}; };
  call.raw = async (tool, args) => {
    calls.push(['raw', tool, args]);
    if (!winOk) return {isError: true, text: 'window closed'};
    return {data: {window: {bounds: {x: 100, y: 50, width: 1000, height: 800}}}, images: [{data: 'V0lO'}]};
  };
  const run = createWorker({photon, call});
  const got = await run({op: 'frame', maxEdge: 640, quality: 50, window: {pid: 7, window_id: 8}, pointer: {x: 300, y: 250}});
  assert.equal(got.source, 'window');
  assert.equal(calls[0][2].include_screenshot, true, 'the driver requires an explicit screenshot request');
  assert.deepEqual(drawn, [[100, 100]], '指针坐标从屏幕换算到目标窗口内');

  winOk = false;
  const fallback = await run({op: 'frame', maxEdge: 640, quality: 50, window: {pid: 7, window_id: 8}});
  assert.equal(fallback.source, 'desktop', '窗口关了无缝退回主屏幕');
});

test('内置浏览器的画面读完就删掉截图文件，不占硬盘', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-shot-'));
  try {
    let count = 0;
    const shot = createBrowserShot({available: () => true, request: async action => {
      assert.equal(action, 'screenshot');
      const file = path.join(dir, `${++count}.png`);
      fs.writeFileSync(file, `frame ${count}`);
      return {ok: true, result: {path: file}};
    }});
    assert.equal(Buffer.from(await shot(), 'base64').toString(), 'frame 1');
    assert.equal(Buffer.from(await shot(), 'base64').toString(), 'frame 2');
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.equal(await createBrowserShot({available: () => false, request: () => assert.fail('不该截图')})(), null);
    assert.equal(await createBrowserShot({available: () => true, request: async () => ({ok: true, result: {path: path.join(dir, 'gone.png')}})})(), null);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('GC between live frames cannot release the embedded host while the driver is connected', () => {
  const moduleUrl = new URL('../services/mode-architecture/live-worker.mjs', import.meta.url);
  const code = `
    import { connectHosted } from '${moduleUrl.href}';
    import assert from 'node:assert/strict';
    let host;
    class Host {
      constructor() { host = new WeakRef(this); }
      async start() { return {socketPath:'owned'}; }
    }
    const driver = await connectHosted({EmbeddedCuaDriverHost:Host, CuaDriver:{connect:socket=>({socket})}}, 'test');
    for (let i=0;i<3;i++) {
      await new Promise(resolve=>setImmediate(resolve));
      global.gc();
    }
    assert.ok(host.deref());
    assert.equal(driver.socket,'owned');
  `;
  execFileSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', code]);
});

test('taking over discards a focused frame still arriving from the window', async () => {
  let finish;
  const worker = {stop() {}, run: job => job.window
    ? new Promise(resolve => { finish = () => resolve({hash:'w',source:'window'}); })
    : Promise.resolve({hash:'d',source:'desktop'})};
  const live = createLiveScreen({worker});
  await live.gate('computer',{action:'click',arguments:{pid:1,window_id:2}},'s');
  const picture = live.frame({source:'focus'},phone);
  await new Promise(resolve=>setImmediate(resolve));
  live.control({action:'take'}, phone);
  finish();
  assert.equal((await picture).source,'desktop');
});

test('Mac: the older driver gets only arguments it knows, the picture is shrunk here, and taps use native pixels', async () => {
  // CuaDriver 0.22.0 on macOS: additionalProperties is false for every tool.
  const known = {get_desktop_state: ['screenshot_out_file', 'session'], click: ['action', 'button', 'count', 'delivery_mode', 'session', 'target', 'x', 'y']};
  const calls = [];
  const exec = (file, argv, options, done) => {
    const [, tool, json] = argv, args = JSON.parse(json);
    calls.push([tool, args]);
    const extra = Object.keys(args).find(key => !known[tool].includes(key));
    // Both replies copied from the real driver on macOS 26: a refusal also exits 0.
    if (extra) return done(null, JSON.stringify({code: 'invalid_arguments', detail: `unknown field \`${extra}\``, tool}), '');
    done(null, JSON.stringify({screen_width: 1440, screen_height: 900, screenshot_width: 2880, screenshot_height: 1800, screenshot_png_b64: 'cG5n'}), '');
  };
  const image = (w, h) => ({get_width: () => w, get_height: () => h, get_bytes_jpeg: () => Buffer.from('j'), free() {}});
  const photon = {resize: (_, w, h) => image(w, h), PhotonImage: {new_from_byteslice: () => image(2880, 1800)}};
  const run = createWorker({call: cliDriver({binaryPath: '/d', socketPath: '/s'}, exec), photon});
  const got = await run({op: 'frame', maxEdge: 640, quality: 50});
  assert.deepEqual([got.width, got.height], [640, 400]);
  await run({op: 'input', kind: 'click', x: 0.5, y: 0.5});
  assert.deepEqual([calls[1][1].x, calls[1][1].y], [1440, 900]);
});

test('Mac: a missing screen recording permission is said in plain words', async () => {
  const exec = (file, argv, options, done) => done(new Error('exit 1'), '', 'Screen Recording permission is not granted');
  await assert.rejects(cliDriver({binaryPath: '/d', socketPath: '/s'}, exec)('get_desktop_state', {}), /没有允许录屏/);
  const refused = (file, argv, options, done) => done(null, JSON.stringify({code: 'invalid_arguments', detail: 'unknown field', tool: 'click'}), '');
  await assert.rejects(cliDriver({binaryPath: '/d', socketPath: '/s'}, refused)('click', {}), /unknown field/);
});

test('layered Windows desktop capture skips duplicate pointer and calibrates touch space once per resolution', async () => {
  const calls = [];
  let screenW = 2560, screenH = 1600, frameIdx = 0;
  const photon = {
    watermark() { assert.fail('layered capture already contains live HUD, must not draw second pointer'); },
    PhotonImage: {new_from_byteslice: () => ({get_width: () => 640, get_height: () => 400, get_bytes_jpeg: () => Buffer.from('j'), free() {}})},
  };
  const call = async (tool, args) => {
    calls.push([tool, args]);
    return {data: {screen_width: screenW, screen_height: screenH}, image: Buffer.from('png').toString('base64')};
  };
  const desktopCapture = async (edge, quality) => ({
    width: Math.min(edge, 1280), height: 800, screenWidth: screenW, screenHeight: screenH, data: `/9j/frame${++frameIdx}-${quality}`,
  });
  const run = createWorker({call, photon, desktopCapture});
  const first = await run({op: 'frame', maxEdge: 1280, quality: 70, pointer: {x: 100, y: 100}});
  assert.equal(first.source, 'desktop');
  assert.equal(calls.length, 0);

  // First click calibrates driver space once; subsequent frames + clicks at same resolution reuse it (no extra get_desktop_state!)
  await run({op: 'input', kind: 'click', x: 0.5, y: 0.5, button: 'left', count: 1});
  await run({op: 'frame', maxEdge: 1280, quality: 70});
  await run({op: 'input', kind: 'click', x: 0.25, y: 0.5, button: 'left', count: 1});
  assert.deepEqual(calls.map(([t]) => t), ['get_desktop_state', 'click', 'click']);
  assert.deepEqual([calls[1][1].x, calls[1][1].y, calls[2][1].x, calls[2][1].y], [320, 200, 160, 200]);

  // Keyboard shortcuts need no coordinate calibration
  await run({op: 'input', kind: 'key', keys: ['ctrl', 's']});
  assert.equal(calls.at(-1)[0], 'hotkey');

  // Display resolution mismatch after layered capture rejects stale coordinates cleanly
  screenW = 1920; screenH = 1080;
  await run({op: 'frame', maxEdge: 1280, quality: 70});
  screenW = 2560; // simulate resolution changed between layered capture and driver check
  await assert.rejects(run({op: 'input', kind: 'click', x: 0.5, y: 0.5}), /分辨率变了/);

  // Returning to a previous resolution after a failed calibration still needs a new driver frame.
  screenH = 1600;
  await run({op:'frame',maxEdge:1280,quality:70});
  await run({op:'input',kind:'click',x:.4,y:.5});
  assert.equal(calls.at(-2)[0], 'get_desktop_state');
  call.raw = async () => ({images:[{data:'cG5n'}]});
  await run({op:'frame',window:{pid:1,window_id:2},maxEdge:640,quality:70});
  await run({op:'frame',maxEdge:1280,quality:70});
  await run({op:'input',kind:'click',x:.4,y:.5});
  assert.equal(calls.at(-2)[0], 'get_desktop_state');
});

test('reset cancels a pending pointer read without restarting desktop capture', async () => {
  let resolve;
  const pending = new Promise(done => {resolve = done;});
  const {live, jobs} = rig({pointer: () => pending});
  await live.gate('computer', {action: 'click'});
  const frame = live.frame({},phone);
  live.reset();
  resolve(null);
  await assert.rejects(frame, /观看已结束/);
  assert.equal(jobs.length,0);
  assert.equal((await live.status({},phone)).working,null);
  assert.equal((await live.frame({},phone)).data, 'jpeg-a');
});

test('desktop session prewarms halo on gateway_start and holds from first read-only call until driver closes or takeover', async () => {
  const events = [];
  const halo = {
    warm: opts => { events.push(['warm', opts]); return true; },
    acquire: k => { events.push(['acquire', k]); return true; },
    release: k => { events.push(['release', k]); },
    cue: k => { events.push(['cue', k]); },
    close: () => { events.push(['close']); },
  };
  const slot = {}, hooks = new Map();
  const api = {
    registerGatewayMethod() {},
    on: (name, fn) => hooks.set(name, fn),
  };
  const live = registerLiveScreen(api, {slot, worker: {stop() {}, async run() { return {ok: true}; }}, halo, prewarmHalo: true});

  // Pre-warming on gateway_start eliminates the initial C# compile delay without showing the halo yet.
  hooks.get('gateway_start')();
  assert.deepEqual(events, [['warm', {standby: true}]]);
  events.length = 0;

  // Listing saved flows does not drive the desktop, so it must not light the halo.
  await hooks.get('before_tool_call')({toolName: 'computer_flow', params: {do: 'flows'}}, {sessionKey: 'agent:main:pinkie-phone'});
  assert.deepEqual(events, []);

  // Even a read-only computer observation lights and holds the halo immediately.
  await hooks.get('before_tool_call')({toolName: 'computer', params: {action: 'get_window_state'}}, {sessionKey: 'agent:main:pinkie-phone'});
  hooks.get('after_tool_call')({toolName: 'computer'});
  assert.deepEqual(events, [['acquire', 'live-session:agent:main:pinkie-phone']]);

  // Between steps (after_tool_call -> thinking -> next tool), halo stays held until agent_end.
  await hooks.get('before_tool_call')({toolName: 'computer', params: {action: 'run_steps'}}, {sessionKey: 'agent:main:pinkie-phone'});
  hooks.get('after_tool_call')({toolName: 'computer'});
  hooks.get('agent_end')({success: true}, {sessionKey: 'agent:main:pinkie-phone'});
  assert.deepEqual(events, [
    ['acquire', 'live-session:agent:main:pinkie-phone'],
    ['acquire', 'live-session:agent:main:pinkie-phone'],
    ['release', 'live-session:agent:main:pinkie-phone'],
  ]);

  // Phone takeover cancels the halo immediately even mid-turn.
  events.length = 0;
  await hooks.get('before_tool_call')({toolName: 'computer_flow', params: {do: 'run', steps: [{op: 'windows'}]}}, {sessionKey: 'agent:main:pinkie-phone'});
  live.control({action: 'take'}, phone);
  assert.deepEqual(events, [
    ['acquire', 'live-session:agent:main:pinkie-phone'],
    ['release', 'live-session:agent:main:pinkie-phone'],
    ['cue', 'stop'],
  ]);

  // Gateway stop closes the prewarmed halo renderer cleanly.
  events.length = 0;
  hooks.get('gateway_stop')();
  assert.deepEqual(events, [['cue', 'stop'], ['close']]);
});

test('a timed-out phone cannot renew control via a late frame or input, and queued writes stay blocked',async()=>{
  for(const kind of ['input','frame','status']){
    const {live,skip,jobs}=rig({silentMs:1000});
    live.control({action:'take'},phone);
    skip(1200);
    if(kind==='status')assert.equal((await live.status({},phone)).control,null);
    if(kind==='frame')await assert.rejects(live.frame({},phone),/离开/);
    await assert.rejects(live.input({kind:'text',text:'fixture'},phone),/接管/);
    assert.equal(jobs.length,0);
    for(let i=0;i<2;i++)assert.match(await live.gate('computer',{action:'click'}),/离开/);
    assert.equal(await live.gate('computer',{action:'get_window_state'}),undefined);
    assert.equal(live.control({action:'take'},other).control.mine,true);
    await assert.rejects(live.input({kind:'text',text:'fixture'},phone),/接管/);
  }
});
test('manual handback invalidates outstanding input and reset denies queued requests',async()=>{
  const pending=Promise.withResolvers();
  let stopped=0,sent=0;
  const {live}=rig({worker:{stop(){stopped++;},run(){sent++;return pending.promise;}}});
  live.control({action:'take'},phone);
  const first=live.input({kind:'text',text:'fixture'},phone);
  await assert.rejects(live.input({kind:'text',text:'other'},phone),/等待/);
  live.control({action:'release'},phone);
  assert.equal(stopped,1);
  live.control({action:'take'},phone);
  pending.resolve();
  await assert.rejects(first,/未确认/);
  const old=live.gate('computer',{action:'get_window_state'});
  live.reset();
  assert.match(await old,/离开/);
  assert.equal(sent,1);
});

test('the “using the computer” strip is for whole-computer control, not for her own browser', async () => {
  const held = new Set(), halo = {acquire: key => held.add(key), release: key => held.delete(key), cue: () => held.clear()};
  const live = createLiveScreen({worker: {run: async () => ({}), stop() {}}, halo});
  await live.gate('app_browser', {action: 'open'}, 's');
  assert.equal(held.size, 0);
  await live.gate('computer', {action: 'click'}, 's');
  assert.equal(held.size, 1);
  await live.gate('app_browser', {action: 'click'}, 's');
  assert.equal(held.size, 0, 'same turn, back in the browser');
  await live.gate('computer', {action: 'click'}, 's');
  assert.equal(held.size, 1);
});

test('the strip goes away soon after the last computer action though the driver stays warm', async () => {
  const held = new Set(), halo = {acquire: key => { held.add(key); return true; }, release: key => held.delete(key), cue() {}};
  let child;
  const worker = startWorker({root: 'x', pointer: true, halo, haloGraceMs: 30, forkImpl: () => {
    const on = {};
    return child = {on: (name, fn) => { on[name] = fn; }, send(job, done) { done(null); setImmediate(() => on.message({id: job.id, result: {}})); }, kill() { child.killed = true; }};
  }});
  await worker.run({op: 'tool', tool: 'click', args: {}});
  assert.equal(held.size, 1);
  await worker.run({op: 'tool', tool: 'click', args: {}});
  assert.equal(held.size, 1, 'no flicker between two quick steps');
  await new Promise(resolve => setTimeout(resolve, 90));
  assert.equal(held.size, 0);
  assert.equal(child.killed, undefined);
  worker.stop();
});
