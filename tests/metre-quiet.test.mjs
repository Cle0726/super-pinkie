// 批 6 · Metre 模式下的资源关停（PLAN 2.13，ACCEPTANCE A6-*）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {QUIET_TTL_MS, QuietMode, registerQuietMode} from '../services/mode-architecture/quiet-mode.mjs';

const nudge = prompt => /\[\[PINKIE_NUDGE/.test(String(prompt || ''));

test('A6-4 安静时拦心跳和学习提醒，用户自己的轮照常；别的模式有会话在跑时不安静', () => {
  let clock = 1000;
  const q = new QuietMode({now: () => clock, nudge});
  let paused = 0, resumed = 0;
  q.register('learning-materials', {pause: () => paused++, resume: () => resumed++});
  // 界面不是 Metre：什么都不拦
  assert.equal(q.gate({}, {sessionKey: 'agent:main:x', trigger: 'heartbeat'}), undefined);
  q.ended({}, {sessionKey: 'agent:main:x'});
  q.set(true);
  assert.equal(q.active, true);
  assert.equal(paused, 1);
  assert.equal(q.gate({}, {sessionKey: 'agent:main:x', trigger: 'heartbeat'})?.outcome, 'block');
  assert.equal(q.gate({prompt: '[[PINKIE_NUDGE:morning]]'}, {sessionKey: 'agent:learning:x', trigger: 'cron'})?.outcome, 'block');
  // 别的定时任务不拦（它在跑时项目模式算在用，结束后接着安静）；Metre 自己的轮不拦
  assert.equal(q.gate({prompt: '整理周报'}, {sessionKey: 'agent:project:cron:1', trigger: 'cron'}), undefined);
  assert.equal(q.active, false);
  q.ended({}, {sessionKey: 'agent:project:cron:1'});
  assert.deepEqual([paused, resumed], [2, 1]);
  assert.equal(q.gate({}, {sessionKey: 'agent:metre:main', trigger: 'user'}), undefined);
  assert.equal(q.active, true, 'Metre 自己在跑不影响');
  // Metre 派出的子会话在学习模式里跑：不再安静，学习资料的任务恢复，心跳也照常
  assert.equal(q.gate({}, {sessionKey: 'agent:learning:pinkie-child:abc', trigger: 'user'}), undefined);
  assert.equal(q.active, false);
  assert.equal(resumed, 2);
  assert.equal(q.gate({}, {sessionKey: 'agent:main:x', trigger: 'heartbeat'}), undefined);
  q.ended({}, {sessionKey: 'agent:main:x'});
  q.ended({}, {sessionKey: 'agent:learning:pinkie-child:abc'});
  assert.equal(q.active, true);
  assert.equal(paused, 3);
  // 界面 30 分钟没续：不再安静
  clock += QUIET_TTL_MS + 1;
  assert.equal(q.active, false);
  assert.equal(q.gate({}, {sessionKey: 'agent:main:x', trigger: 'heartbeat'}), undefined);
});

test('A6-7 消息渠道默认照常；打开开关后安静时先不处理，关掉恢复；开关存盘', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'quiet-mode.json');
  const q = new QuietMode({file, nudge});
  q.set(true);
  const wechat = {sessionKey: 'agent:main:openclaw-weixin:direct:1', trigger: 'user', messageProvider: 'openclaw-weixin'};
  assert.equal(q.gate({}, wechat), undefined);
  q.ended({}, wechat);
  q.setPrefs({pauseChannels: true});
  assert.equal(q.gate({}, wechat)?.outcome, 'block');
  assert.equal(q.gate({}, {sessionKey: 'agent:main:y', trigger: 'user', messageProvider: 'webchat'}), undefined, 'App 里自己发的照常');
  assert.equal(new QuietMode({file}).prefs.pauseChannels, true);
  q.setPrefs({pauseChannels: false});
  assert.equal(q.gate({}, wechat), undefined);
});

test('丢了结束事件的轮三小时后不再挡着', () => {
  let clock = 0;
  const q = new QuietMode({now: () => clock});
  q.set(true);
  q.gate({}, {sessionKey: 'agent:project:z', trigger: 'user'});
  assert.equal(q.active, false);
  clock += 3 * 3600_000 + 1;
  q.set(true);
  assert.equal(q.active, true);
});

test('网关方法：pinkie.quiet.set / status / prefs', async () => {
  const methods = new Map(), hooks = {};
  const api = {on: (name, fn) => (hooks[name] ??= []).push(fn), registerGatewayMethod: (name, fn) => methods.set(name, fn)};
  registerQuietMode(api, {nudge});
  const rpc = async (name, params) => { let out; await methods.get(name)({params, respond: (ok, payload) => { out = payload; }}); return out; };
  assert.equal((await rpc('pinkie.quiet.set', {quiet: true})).quiet, true);
  assert.equal(hooks.before_agent_run[0]({}, {sessionKey: 'agent:main:h', trigger: 'heartbeat'})?.outcome, 'block');
  assert.equal((await rpc('pinkie.quiet.status', {})).skipped.at(-1).why, 'heartbeat');
  assert.equal((await rpc('pinkie.quiet.set', {quiet: false})).quiet, false);
});

test('前端：调度器排在重模块前面，重模块都登记了 suspend / resume', {timeout:180000}, async () => {
  const read = name => fs.readFileSync(new URL('../ui/injections/' + name, import.meta.url), 'utf8');
  const head = read('laolao-head.fragment.html');
  const at = name => head.indexOf(name);
  assert.ok(at('laolao-quiet.js') > 0);
  for (const name of ['laolao-companion.js', 'laolao-buddy-rig.js']) {
    assert.ok(at('laolao-quiet.js') < at(name), name);
  }
  assert.doesNotMatch(head, /<script[^>]*defer[^>]*laolao-quiet\.js/, '调度器同步加载');
  for (const [file, name] of [['laolao-companion.js', 'companion']]) {
    assert.match(read(file), new RegExp(`__pinkieQuiet[?.]*\\.?(?:register|interval)\\(['"]${name}`), file);
  }
  assert.doesNotMatch(head,/laolao-(?:laser-pointer|immersion|cle-stage)\.js/);
  // Native modules must register their real suspension hooks, not merely
  // contain the name in the hashed JavaScript. Capture registration while
  // forwarding it into the shipped scheduler, as rest-native-real does.
  const {installRealControlUi,startRealUiServer,launchRealBrowser,openRealScenePage}=await import('./visual/lib/real-harness.mjs');
  const installed=installRealControlUi();
  let server,browser,scene;
  try {
    server=await startRealUiServer({...installed,ports:[0]});
    browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    scene=await openRealScenePage(browser,server.origin,'long-conversation','day',{
      initScript:()=>{
        let quiet;
        const hooks=new Map();
        window[Symbol.for('test.native-heavy-hooks')]=hooks;
        Object.defineProperty(window,'__pinkieQuiet',{
          configurable:true,get:()=>quiet,set(value){
            if(!value){quiet=value;return;}
            quiet=Object.create(value);
            Object.defineProperty(quiet,'register',{value(name,owner){
              if(['laser','immersion','cle-space'].includes(name))hooks.set(name,owner);
              return value.register(name,owner);
            }});
          }
        });
      }
    });
    const {page,pageErrors,failedRequests}=scene;
    await page.waitForFunction(()=>window[Symbol.for('test.native-heavy-hooks')].size===3);
    const contract=await page.evaluate(()=>{
      const hooks=window[Symbol.for('test.native-heavy-hooks')], quiet=window.__pinkieQuiet;
      const laser=window.__laolaoLaser, immersion=window.__pinkieImmersion;
      const entries=[...hooks].map(([name,h])=>[name,typeof h.suspend,typeof h.resume,quiet.list().some(x=>x.name===name)]);
      laser.on();
      const started=laser.active();
      hooks.get('laser').suspend();
      const stopped=!laser.active()&&!document.getElementById('pinkie-laser-canvas')&&!document.getElementById('pinkie-laser-entry');
      hooks.get('laser').resume();
      const restored=!!document.getElementById('pinkie-laser-entry');
      hooks.get('immersion').suspend();const disposed=immersion.energy===0&&immersion.pointer===null;
      hooks.get('immersion').resume();
      return {entries,started,stopped,restored,disposed,legacy:document.querySelectorAll('script[src*="laolao-laser-pointer.js"],script[src*="laolao-immersion.js"]').length};
    });
    assert.deepEqual(contract.entries.sort(),[['cle-space','function','function',true],['immersion','function','function',true],['laser','function','function',true]]);
    assert.deepEqual([contract.started,contract.stopped,contract.restored,contract.disposed,contract.legacy],[true,true,true,true,0]);
    assert.deepEqual(pageErrors,[]);assert.deepEqual(failedRequests,[]);
  }finally{
    await scene?.context.close();await browser?.close();await server?.close();installed.cleanup();
  }
  // Native party/roundtable have no repeating timer to suspend. Their real
  // package tests in party-entry/roundtable_ui verify absence from the quiet
  // scheduler, removal in Metre and a single restored entry after returning.
  // Native rest is no longer a script tag; rest-native-real.test.mjs verifies
  // its actual quiet registration, suspend/resume and ticking on the installed Control UI.
  // 第 2 个真实浏览器用例验证原生 Three 冷加载与安静释放。
  // 小碧琪的 WebGL 上下文真的还回去
  assert.match(read('laolao-buddy-rig.js'), /WEBGL_lose_context/);
});

test('11-16 夜：Metre 里思考时也有「C.le.」粒子签名，但只在运行期间占着 WebGL', {timeout:90000}, async t => {
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const {bootControlUi}=await import('./helpers/control-ui-native.mjs');
  const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'no-preference',colorScheme:'dark',serviceWorkers:'block'});
  const requests=[],errors=[],session='agent:metre:quiet-stage';
  page.on('pageerror',e=>errors.push(e.message));
  const origin='http://native-cle-quiet.invalid';
  const url=origin+'/chat?session='+session;
  await page.route('**/*',r=>r.abort());
  await page.routeWebSocket('**/*',socket=>socket.close());
  await page.addInitScript(()=>{
    localStorage.setItem('laolao:active-mode','metre');
    localStorage.setItem('laolao.workspaceMode.v1','metre');
    localStorage.setItem('pinkie.motion.reduce.v1','0');
    localStorage.setItem('laolao:motion-preference','full');
  });
  for(const name of ['laolao-vendor-three.module.min.js','laolao-vendor-three.core.min.js']){
    await page.route(origin+'/'+name+'*',r=>{
      requests.push(name);
      return r.fulfill({contentType:'application/javascript',path:fileURLToPath(new URL('../ui/injections/'+name,import.meta.url))});
    });
  }
  await page.route(url,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html data-laolao-mode="metre" data-laolao-splash-metre="" data-theme-mode="dark"><body></body></html>'}));
  await page.goto(url);
  await bootControlUi(page,()=>typeof window.Pinkie?.cleStage?.controller?.scan==='function'&&window.__pinkieQuiet?.list().some(x=>x.name==='cle-space'),{inlineStyles:true});
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.laolaoMode),'metre');
  assert.deepEqual(requests,[],'Metre 冷启动不加载 Three');
  assert.equal(await page.evaluate(()=>window.Pinkie.cleStage.controller.space),null);
  const registration=await page.evaluate(()=>({quiet:window.__pinkieQuiet.quiet,entries:window.__pinkieQuiet.list().filter(x=>x.name==='cle-space')}));
  assert.deepEqual(registration,{quiet:true,entries:[{name:'cle-space',suspended:true}]},'原生签名在 Metre quiet 中仅登记一次且空闲已暂停');
  await page.evaluate(session=>{
    // The actual native scanner consumes the same live process card and
    // gateway lifecycle stream as the Control UI; only fixture data is fake.
    document.body.insertAdjacentHTML('beforeend','<div class="chat-thread-inner"><div class="chat-group user"><p>合成提问</p></div><div class="chat-group chat-group--process"><details class="pinkie-process" data-live="1"><summary class="pinkie-process__summary"><span class="pinkie-process__meta">在跑</span></summary><div class="pinkie-process__rows"></div></details></div></div><button class="chat-send-btn--stop">停止</button>');
    const stage=window.Pinkie.cleStage.controller;
    stage.handleSessionSelected();
    window.dispatchEvent(new CustomEvent('pinkie:gateway-event',{detail:{event:'agent',payload:{sessionKey:session,stream:'lifecycle',data:{phase:'start'}}}}));
    stage.scan();
  },session);
  await page.waitForFunction(()=>!!window.Pinkie.cleStage.controller.space&&!!document.querySelector('.cle-glyph--live canvas'));
  assert.ok(requests.includes('laolao-vendor-three.module.min.js'),'运行时按需加载 Three');
  const live=await page.evaluate(()=>{
    const stage=window.Pinkie.cleStage.controller,space=stage.space,canvas=space.renderer.domElement;
    const calls=[];
    for (const name of ['dispose','forceContextLoss']) {
      const original=space.renderer[name];
      if(typeof original!=='function')throw Error('live Three renderer lacks '+name);
      space.renderer[name]=function(...args){calls.push(name);return Reflect.apply(original,this,args);};
    }
    window[Symbol.for('test.cle-quiet-live')]={space,canvas,calls};
    return {canvas:canvas.isConnected,active:document.querySelector('.pinkie-process').hasAttribute('data-cle-active'),count:document.querySelectorAll('.cle-glyph--live canvas').length};
  });
  assert.deepEqual(live,{canvas:true,active:true,count:1});
  await page.evaluate(session=>{
    document.querySelector('.pinkie-process').removeAttribute('data-live');
    document.querySelector('.chat-send-btn--stop').remove();
    window.dispatchEvent(new CustomEvent('pinkie:gateway-event',{detail:{event:'agent',payload:{sessionKey:session,stream:'lifecycle',data:{phase:'end'}}}}));
    window.Pinkie.cleStage.controller.scan();
  },session);
  await page.waitForFunction(()=>window.Pinkie.cleStage.controller.space===null,null,{timeout:15000});
  const released=await page.evaluate(()=>{
    const {canvas,calls}=window[Symbol.for('test.cle-quiet-live')];
    return {calls,canvas:canvas.isConnected,glyph:document.querySelectorAll('.cle-glyph--live canvas').length,static:!!document.querySelector('.cle-glyph--static svg'),active:document.querySelector('.pinkie-process').hasAttribute('data-cle-active')};
  });
  assert.deepEqual(released,{calls:['dispose','forceContextLoss'],canvas:false,glyph:0,static:true,active:false},'Metre 落款后释放 WebGL');
  assert.deepEqual(errors,[]);
});

test('空闲 CPU：短轮询空闲 5 秒放到 5 秒一次，一分钟没人动再放到 30 秒一次，有输入或对话事件立即恢复', () => {
  const src = fs.readFileSync(new URL('../ui/injections/laolao-quiet.js', import.meta.url), 'utf8');
  assert.match(src, /DEEP_AFTER = 60_000, DEEP_FLOOR = 30_000/);
  // 正好 5 秒一次的轮询（续跑兜底探针）也算短轮询，深空闲时一起放慢
  assert.match(src, /typeof fn !== 'function' \|\| delay > SHORT\) return nativeSetInterval/);
  assert.match(src, /still > DEEP_AFTER \? Math\.max\(rec\.ms, DEEP_FLOOR\) : still > IDLE_AFTER \? Math\.max\(rec\.ms, IDLE_FLOOR\) : rec\.ms/);
  assert.match(src, /if \(rec\.due - lastActive > rec\.ms\) \{ nativeClearTimeout\.call\(window, rec\.timer\); arm\(rec, 0\); \}/);
});
