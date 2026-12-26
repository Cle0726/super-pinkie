import {bootNativeMetreEngine,metreEngineCss} from './helpers/native-metre-engine.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {
  EngineService, assetName, registerEngines,
} from '../services/mode-architecture/engines.mjs';
import {
  RPC_SET, RPC_STATUS, registerMetreWebFlag, resolveModeEntryPath,
} from '../services/mode-architecture/metre-web-flag.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {installRealControlUi} from './visual/lib/real-harness.mjs';

const engineSingleton = Symbol.for('pinkie.engines.v1');
const engineStatus = 'pinkie.engines.status';
const engineEnable = 'pinkie.engines.enable';

function engineFixture(t, dir) {
  const calls = {download: [], spawn: [], probe: []};
  const old = globalThis[engineSingleton];
  const exitListeners = new Set(process.listeners('exit'));
  const archive = Buffer.from('inert test archive');
  const digest = createHash('sha256').update(archive).digest('hex');
  const root = path.join(dir, 'engines');

  // Positive controls hit the same I/O seams the off cases must not hit.
  // Neither archive commands, the port probe, nor the spawned engine are real.
  const service = new EngineService({
    root, platform: 'linux', arch: 'x64',
    proxy: async () => '',
    exec: async (file, args) => {
      if (file === 'curl') {
        const out = args[args.indexOf('-o') + 1];
        const name = path.basename(out);
        calls.download.push(name);
        fs.writeFileSync(out, name === 'SHA256SUMS'
          ? digest + '  ' + assetName(service.version, 'linux', 'x64') + '\n' : archive);
        return {code: 0};
      }
      assert.equal(file, 'tar');
      if (args[0] === '-tf') {return {code: 0, stdout: 't3\n'};}
      assert.equal(args[0], '-xzf');
      fs.writeFileSync(path.join(args[args.indexOf('-C') + 1], 't3'), 'not an executable');
      return {code: 0};
    },
    spawnImpl: (file, args) => {
      assert.equal(file, service.exe);
      calls.spawn.push(args);
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      queueMicrotask(() => child.stdout.emit('data', 'T3 Code server is ready'));
      return child;
    },
  });

  globalThis[engineSingleton] = {service};
  t.after(() => {
    service.stop();
    for (const listener of process.listeners('exit')) {
      if (!exitListeners.has(listener)) {process.removeListener('exit', listener);}
    }
    if (old === undefined) {delete globalThis[engineSingleton];}
    else {globalThis[engineSingleton] = old;}
  });

  t.mock.method(net, 'createServer', () => {
    const socket = new EventEmitter();
    socket.listen = (port, host) => {
      calls.probe.push([port, host]);
      queueMicrotask(() => socket.emit('listening'));
    };
    socket.close = (callback) => callback();
    return socket;
  });

  const methods = new Map();
  const api = {registerGatewayMethod(name, handler) { methods.set(name, handler); }};
  registerEngines(api, {base: dir, register: (target, ...args) => target.registerGatewayMethod(...args)});
  registerMetreWebFlag(api, {root: dir});
  const invoke = (method, params = {}) => {
    const handler = methods.get(method);
    assert.equal(typeof handler, 'function', method);
    if (method === RPC_STATUS || method === RPC_SET) {
      return new Promise((resolve, reject) => {
        handler({params, respond: (ok, payload, error) => ok ? resolve(payload) : reject(new Error(error?.message))});
      });
    }
    return handler(params);
  };
  return {invoke, calls, service};
}

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-k8-7-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
}

test('K8-7 independent frontend/engine switches: observed positive seams, then cold default / frontend-only / rollback with zero engine effects', async (t) => {
  await t.test('classic Metre explicitly enabling engines hits the real install and boot paths through doubles', async (st) => {
    const {invoke, service, calls} = engineFixture(st, temporary(st));
    assert.equal((await invoke(RPC_STATUS)).enabled, false);
    assert.equal(resolveModeEntryPath({mode: 'metre'}), '/');
    assert.equal((await invoke(engineEnable, {on: true})).running, true);
    assert.deepEqual(calls.download, [assetName(service.version, 'linux', 'x64'), 'SHA256SUMS']);
    assert.equal(calls.spawn.length, 1);
    assert.deepEqual(calls.spawn[0].slice(0, 3), ['serve', '--host', '127.0.0.1']);
    assert.equal(calls.probe.length, 1);
    assert.equal((await invoke(RPC_STATUS)).enabled, false, 'external engine is independent of the frontend');
    await invoke(RPC_SET, {enabled: true});
    await invoke(RPC_SET, {enabled: false});
    assert.equal((await invoke(engineStatus)).running, true, 'frontend rollback keeps an explicitly enabled classic engine');
    assert.equal(calls.spawn.length, 1);
    assert.equal(calls.download.length, 2);
  });

  await t.test('cold both off, opt in to the frontend only, then roll back without starting an engine', async (st) => {
    const {invoke, calls, service} = engineFixture(st, temporary(st));
    const off = {download: [], spawn: [], probe: []};
    async function expectEngineOff(phase) {
      await new Promise(setImmediate);
      const status = await invoke(engineStatus);
      assert.deepEqual({enabled: status.enabled, running: status.running, installed: status.installed}, {
        enabled: false, running: false, installed: false,
      }, phase);
      assert.equal(service.starting, null, phase);
      assert.deepEqual(calls, off, phase);
    }
    async function expectFrontend(enabled, entryPath) {
      const flag = await invoke(RPC_STATUS);
      assert.equal(flag.enabled, enabled);
      assert.equal(flag.entryPath, entryPath);
      assert.equal(resolveModeEntryPath({mode: 'metre', metreWebEnabled: flag.enabled}), entryPath);
    }
    await expectFrontend(false, '/');
    await expectEngineOff('cold default');
    await invoke(RPC_SET, {enabled: true});
    await expectFrontend(true, '/metre/');
    await expectEngineOff('frontend only');
    await invoke(RPC_SET, {enabled: false});
    await expectFrontend(false, '/');
    await expectEngineOff('rollback');
  });
});

const fixtureOrigin = 'https://k8-legacy.invalid';
// Product UI uses thinking (idea) and learning (study), not the aliases.
const modes = [
  {id: 'chat', session: 'agent:main:main', name: /唠嗑模式/},
  {id: 'project', session: 'agent:project:main', name: /项目模式/},
  {id: 'thinking', session: 'agent:thinking:main', name: /想法模式/},
  {id: 'learning', session: 'agent:learning:main', name: /学习模式/},
  {id: 'unrestricted', session: 'agent:unrestricted:main', name: /无限制模式/},
];

async function legacyBrowser(t) {
  const chromium = playwright().chromium;
  // Reuse the pinned Playwright browser by default. An explicit local Chromium
  // binary is useful for restricted workers; never look in an installed App.
  const executablePath = process.env.PINKIE_K8_CHROMIUM_EXECUTABLE;
  const browser = executablePath?await chromium.launch({headless:true,executablePath}):await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium',playwright());
  t.after(() => browser.close());
  return browser;
}

async function openBrowserFixture(browser, t, marked) {
  const context = await browser.newContext({serviceWorkers:'block',reducedMotion: 'reduce', viewport: {width: 820, height: 800}});
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const requests = [], pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== fixtureOrigin || request.resourceType() !== 'document') {return route.abort();}
    requests.push(url.pathname);
    await route.fulfill({contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
      <header class="sidebar-brand__identity"></header><main class="chat-main">
      <div><textarea class="agent-chat__input" aria-label="合成旧模式输入"></textarea>
      <div class="agent-chat__composer-controls"></div></div></main>`});
  });
  await page.goto(fixtureOrigin + '/?session=agent:metre:main');
  await page.evaluate((external) => {
    document.documentElement.dataset.instance = 'same-document-probe';
    window.k8Fixture = {rpc: [], unsupported: [], escapeCount: 0, finished: []};
    window.addEventListener('laolao:mode-transition-finished',event=>window.k8Fixture.finished.push(event.detail.mode));
    const record = window.k8Fixture;
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.defaultPrevented && event.target.matches('.agent-chat__input')) {record.escapeCount++;}
    });
    window["__laolaoSidebar"] = {async gwRequest(method, params) {
      record.rpc.push(method);
      if (method === 'sessions.list') {return {sessions: [{key: 'agent:' + params.agentId + ':main'}]};}
      if (method === 'pinkie.engines.session') {
        return {
          sessionKey: params.sessionKey, pref: {engine: external ? 'codex' : 'metre'},
          summary: {status: 'done', items: [], changes: []},
        };
      }
      if (method === 'pinkie.engines.catalog') {return {enabled: external, engines: [], levels: []};}
      if (method === 'pinkie.engines.sessions') {return {sessions: {}};}
      // This fixture is about unrestricted mode navigation, not password entry.
      // The native fail-closed lock must see an explicit unlocked status.
      if(method==='pinkie.guard.metreStatus')return {locked:false,required:false,unlocked:true};
      if(method==='pinkie.learning.current')return {enabled:false,current:null};
      if(method==='pinkie.learning.notes.list')return {notes:[]};
      // Other compiled boot readers are not engine actions. Keep the exact
      // synthetic allowlist and still fail every unrecognized/engine RPC.
      if(['pinkie.quiet.set','pinkie.shell.config.get','pinkie.feedback.status','thread.events.replay','pinkie.modelSetup.list','pinkie.usage.get','pinkie.artifacts.list','pinkie.metre.today','pinkie.toolTrace.list','pinkie.session.temp.list','pinkie.home.lines','pinkie.work.status'].includes(method))return {};
      record.unsupported.push(method);
      throw new Error('Unsupported fixture RPC');
    }};
  }, marked);
  for(const script of ['laolao-motion.js','laolao-mode-switcher.js']){
    const url=fixtureOrigin+'/'+script;
    await page.route(url,r=>r.fulfill({contentType:'application/javascript; charset=utf-8',path:fileURLToPath(new URL('../ui/injections/'+script,import.meta.url))}));
    await page.addScriptTag({url});
  }
  await page.addStyleTag({content:await metreEngineCss()});
  await bootNativeMetreEngine(page);
  const checkMetre = () => page.waitForFunction(expected => {
    const root = document.documentElement;
    const stage = document.querySelector('.pk-eng-stage');
    return root.dataset.laolaoMode === 'metre'
      && (root.dataset.pkEngine === 'on') === expected
      && Boolean(stage) === expected
      && (expected ? getComputedStyle(document.querySelector('.agent-chat__input')).visibility === 'hidden'
        : document.querySelector('.agent-chat__composer-controls .pk-eng-chip') !== null);
  }, marked).catch(async error=>{console.log('K8_NATIVE_DIAG',JSON.stringify(await page.evaluate(()=>({mode:document.documentElement.dataset.laolaoMode,key:new URL(location.href).searchParams.get('session'),engine:document.documentElement.dataset.pkEngine,stage:!!document.querySelector('.pk-eng-stage'),chip:!!document.querySelector('.agent-chat__composer-controls .pk-eng-chip'),visibility:document.querySelector('.agent-chat__input')&&getComputedStyle(document.querySelector('.agent-chat__input')).visibility,rpc:window.k8Fixture.rpc,unsupported:window.k8Fixture.unsupported,storeKey:window.Pinkie?.metreEngine?.store?.key,pref:window.Pinkie?.metreEngine?.store?.pref?.()}))));throw error});
  await checkMetre();
  return {page, requests, pageErrors, checkMetre};
}

test('K8-7 production mode-switcher and engine UI: same document / full keyboard / five legacy modes with marker absent and present', {timeout: 90_000}, async (t) => {
  const browser = await legacyBrowser(t);
  await t.test('real flag controls navigate / → /metre/ → / with zero engine effects', async (st) => {
    const {invoke, calls} = engineFixture(st, temporary(st));
    const installed = installRealControlUi();
    st.after(() => installed.cleanup());
    const index = fs.readFileSync(path.join(installed.controlUiDir, 'index.html'), 'utf8');
    const entry = index.match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"[^>]*><\/script>/)?.[1];
    assert.ok(entry, 'the built Control UI has its real boot module');
    const context = await browser.newContext({serviceWorkers: 'block'});
    st.after(() => context.close());
    const requested = [];
    await context.exposeBinding('k8FlagRequest', async (_source, method, params) => {
      assert.ok(method === RPC_STATUS || method === RPC_SET, method);
      requested.push({method, params});
      return invoke(method, params);
    });
    await context.addInitScript(() => {
      window["__laolaoSidebar"] = {gwRequest: (...args) => window.k8FlagRequest(...args)};
    });
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== fixtureOrigin) {return route.abort();}
      if (request.resourceType() === 'document' && ['/', '/metre/'].includes(url.pathname)) {
        const src = new URL(entry, fixtureOrigin + '/').pathname;
        return route.fulfill({contentType: 'text/html', body: `<!doctype html><html data-laolao-mode="metre"><meta charset="utf-8"><script type="module" src="${src}"></script><section class="pinkie-user-settings__engines"></section>`});
      }
      // Only local JS chunks from the actual built UI; no real gateway or external network.
      if (!/^\/assets\/[\w.-]+\.js$/.test(url.pathname)) {return route.abort();}
      const asset = path.join(installed.controlUiDir, url.pathname.slice(1));
      if (!fs.existsSync(asset)) {return route.abort();}
      return route.fulfill({contentType: 'text/javascript', body: fs.readFileSync(asset)});
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const mountControls = async () => {
      await page.waitForFunction(() => typeof window.Pinkie?.metreWebFlag?.mount === 'function');
      await page.evaluate(() => {
        // Re-establish the fixture's Metre mode after the real boot chooses its default.
        document.documentElement.setAttribute('data-laolao-mode', 'metre');
        // Only the isolated flag service may receive a request from this control.
        window.__laolaoSidebar = {gwRequest: (...args) => window.k8FlagRequest(...args)};
        const settings = document.querySelector('.pinkie-user-settings__engines');
        settings.pinkieKit = {row(host) {
          const control = document.createElement('div');
          host.append(control);
          return {control};
        }};
        window.Pinkie.metreWebFlag.mount(settings);
      });
    };
    const expectPressed = async action => {
      await page.waitForFunction(key => document.querySelector('[data-pk-metre-web-action="' + key + '"]')?.getAttribute('aria-pressed') === 'true', action);
    };
    await page.goto(fixtureOrigin + '/');
    await mountControls();
    await expectPressed('rollback');
    await Promise.all([
      page.waitForURL(fixtureOrigin + '/metre/'),
      page.locator('[data-pk-metre-web-action="enable"]').click(),
    ]);
    await mountControls();
    await expectPressed('enable');
    await Promise.all([
      page.waitForURL(fixtureOrigin + '/'),
      page.locator('[data-pk-metre-web-action="rollback"]').click(),
    ]);
    assert.deepEqual(requested, [
      {method: RPC_STATUS, params: {}}, {method: RPC_SET, params: {enabled: true}},
      {method: RPC_STATUS, params: {}}, {method: RPC_SET, params: {enabled: false}},
    ]);
    assert.equal((await invoke(engineStatus)).enabled, false);
    assert.deepEqual(calls, {download: [], spawn: [], probe: []});
  });
  for (const marked of [false, true]) {
    await t.test(marked ? 'live Metre marker positive, stale marker in legacy' : 'Metre classic, no engine marker in legacy', async (st) => {
      const {page, requests, pageErrors, checkMetre} = await openBrowserFixture(browser, st, marked);
      const root = page.locator('html');
      const input = page.getByRole('textbox', {name: '合成旧模式输入'});
      const switcher = page.locator('.laolao-mode-switcher');
      const menu = page.getByRole('menu');
      for (const [i, mode] of modes.entries()) {
        const beforeFinished=await page.evaluate(()=>window.k8Fixture.finished.length);
        await switcher.press('Enter');
        await menu.waitFor();
        await page.keyboard.press('Home');
        for (let n = 0; n < i; n++) {await page.keyboard.press('ArrowDown');}
        const option = menu.getByRole('menuitemradio', {name: mode.name});
        assert.equal(await option.evaluate(el => el === document.activeElement), true, mode.id);
        await page.keyboard.press('Enter');
        await page.waitForFunction(id => document.documentElement.dataset.laolaoMode === id, mode.id).catch(async error=>{console.log('K8_MODE_DIAG',mode.id,JSON.stringify(await page.evaluate(()=>({mode:document.documentElement.dataset.laolaoMode,key:new URL(location.href).searchParams.get('session'),pending:document.documentElement.dataset.laolaoModePending,transition:document.querySelector('.laolao-mode-transition')?.outerHTML.slice(0,160),unsupported:window.k8Fixture.unsupported}))));throw error});
        await page.locator('.laolao-mode-transition').waitFor({state: 'detached'});
        await page.waitForFunction(({id,before})=>window.k8Fixture.finished.slice(before).includes(id),{id:mode.id,before:beforeFinished});
        assert.equal(new URL(page.url()).searchParams.get('session'), mode.session);
        assert.equal(new URL(page.url()).pathname, '/');
        assert.equal(await root.getAttribute('data-instance'), 'same-document-probe');

        // Movement out of Metre must clear its own stage and marker. Then model
        // a stale marker to independently exercise the old-mode CSS/keyboard guard.
        assert.equal(await root.getAttribute('data-pk-engine'), null);
        assert.equal(await page.locator('.pk-eng-stage, .pk-eng-chip, .pk-eng-menu').count(), 0, mode.id);
        if (marked) {await root.evaluate(el => { el.dataset.pkEngine = 'on'; });}
        assert.equal(await root.getAttribute('data-pk-engine'), marked ? 'on' : null);
        await input.fill('合成 ' + mode.id);
        await input.press('End');
        await page.keyboard.press('Enter');
        await page.keyboard.type('keyboard');
        await input.press('Escape');
        assert.equal(await input.inputValue(), '合成 ' + mode.id + '\nkeyboard');
        assert.equal(await input.evaluate(el => el === document.activeElement), true, mode.id);
        assert.equal(await page.evaluate(() => window.k8Fixture.escapeCount), i + 1, mode.id);
        // No test cleanup of the attribute until after verifying the keyboard path.
        if (marked) {await root.evaluate(el => { delete el.dataset.pkEngine; });}

        const beforeReturn=await page.evaluate(()=>window.k8Fixture.finished.length);
        await switcher.press('Enter');
        await menu.waitFor();
        await page.keyboard.press('End');
        const metre = menu.getByRole('menuitemradio', {name: 'Metre'});
        assert.equal(await metre.evaluate(el => el === document.activeElement), true, mode.id);
        await page.keyboard.press('Enter');
        await checkMetre();
        await page.waitForFunction(before=>window.k8Fixture.finished.slice(before).includes('metre'),beforeReturn);
        await page.locator('.laolao-mode-transition').waitFor({state:'detached'});
        await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-laolao-mode-pending'));
        assert.equal(new URL(page.url()).searchParams.get('session'), 'agent:metre:main');
        assert.equal(await root.getAttribute('data-instance'), 'same-document-probe');
      }
      assert.deepEqual(requests, ['/']);
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(await page.evaluate(() => window.k8Fixture.unsupported), []);
    });
  }
});
