const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
let playwright;
try { playwright = require(process.env.PINKIE_PLAYWRIGHT_PATH || 'playwright'); } catch {}
const ui = path.join(__dirname, '../ui/injections');

// 整个文件只冷启动 1 次浏览器；每个测试各开一个新页面（页面里的 window 状态互不相通），test.after 兜底关浏览器。
let launching;
const newPage = async () => (await (launching ??= import('./visual/lib/real-harness.mjs').then(({launchRealBrowser})=>launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium',playwright)))).newPage({viewport:{width:900,height:840}});
test.after(async () => {
  const browser = await launching?.catch(() => null);
  await browser?.close();
});

async function bootNativeBackground(page) {
  await (await import('./helpers/update-dialog-native-style.mjs')).bootNativeUpdater(page);
  assert.equal(await page.evaluate(()=>Object.isFrozen(window.Pinkie.updates)),true);
  assert.equal(await page.locator('script[src*="laolao-update-background.js"],script[src*="laolao-update-dialog.js"]').count(),0);
}

test('a pending legacy foreground owner is not overwritten by the packaged updater', {skip: !playwright}, async () => {
  const page=await newPage();
  try {
    await page.setContent('<html data-laolao-mode="chat"><head></head><body></body></html>');
    await (await import('./helpers/update-dialog-native-style.mjs')).mountNativeUpdateStyle(page);
    const {entry}=await (await import('../tools/study-desk/control-assets.mjs')).controlAssets();
    const src=new URL('/laolao-update-dialog.js?owner-guard',page.url()).href;
    let release;const gate=new Promise(resolve=>{release=resolve;});
    const serve=async route=>{await gate;await route.fulfill({contentType:'application/javascript',body:'window.__pinkieUpdateDialog = {open: () => "fixture owner"};'});};
    await page.route(src,serve);
    try {
      await page.evaluate(src=>{const script=document.createElement('script');script.defer=true;script.src=src;document.head.append(script);},src);
      await page.addScriptTag({path:path.join(ui,'laolao-dom-watch.js')});
      await page.addScriptTag({type:'module',url:new URL(entry,page.url()).href});
      await page.waitForFunction(()=>typeof window.Pinkie?.updates?.run==='function');
      assert.equal(await page.evaluate(()=>typeof window.__pinkieUpdateDialog?.open),'undefined');
    }finally{release();}
    await page.waitForFunction(()=>window.__pinkieUpdateDialog?.open?.()==='fixture owner');
    assert.equal(await page.evaluate(()=>Object.isFrozen(window.Pinkie.updates)),true);
  } finally {await page.close();}
});

test('静默更新不抢焦点：同版不下载，坏线路切换，校验后跨重载只提示一次，点击才安装', {skip:!playwright}, async () => {
  const page = await newPage();
  try {
    await page.setContent('<html data-laolao-mode="chat"><head></head><body><input id="typing"><div id="pinkie-native-window-controls"><button data-act="update"></button></div></body></html>');
    const url=await (await import('./helpers/update-dialog-native-style.mjs')).mountNativeUpdateStyle(page);
    async function load() {
      await page.goto(url);
      await page.evaluate(()=>{
        localStorage.setItem('pinkie-update-route','official');
        const offer = {available:true,currentVersion:'2.8.0',version:'2.9.0'};
        window.calls = [];
        window.pywebview={api:{
          check_for_updates:async route=>({...offer,route}),
          prepare_update:async route=>{
            window.calls.push(route);
            return route==='official' ? {ready:false,temporaryError:true} : {...offer,ready:true};
          },
          apply_update:async()=>{window.calls.push('install');return {started:true};},
        }};
        document.querySelector('input').focus();
      });
      await bootNativeBackground(page);
    }
    await load();
    const native = require('node:fs').readFileSync(path.join(__dirname,'../app/windows_bridge_scripts.py'),'utf8')
      .split('BRIDGE_SCRIPT = r"""')[1].split('"""')[0];
    await page.evaluate(() => {
      document.getElementById('pinkie-native-window-controls').remove();
      const schedule=window.setInterval;
      window.setInterval=(callback,ms,...args)=>{
        if(ms===7200000){window.periodic=callback;return 1;}
        return schedule(callback,ms,...args);
      };
    });
    await page.addScriptTag({content:native});
    for (const version of ['2.7','v2.8.0.0','','invalid']) {
      await page.evaluate(version=>window.Pinkie.updates.run({available:true,version,currentVersion:'2.8.0'}),version);
    }
    assert.deepEqual(await page.evaluate(()=>window.calls),[]);
    await page.evaluate(()=>Promise.all([window.periodic(),window.__pinkieCheckForUpdates()]));
    assert.deepEqual(await page.evaluate(()=>window.calls),['official','mirror']);
    assert.equal(await page.locator('#pinkie-update-v2').count(),0);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'typing');
    await page.locator('#pinkie-update-ready').click();
    await page.getByRole('button',{name:'安装并重启'}).waitFor();
    await load();
    await page.evaluate(()=>window.Pinkie.updates.run());
    assert.equal(await page.locator('.has-update').count(),1);
    assert.equal(await page.locator('#pinkie-update-ready,#pinkie-update-v2').count(),0);
    await page.evaluate(()=>window.__pinkieUpdateDialog.open());
    await page.getByRole('button',{name:'安装并重启'}).click();
    assert.deepEqual(await page.evaluate(()=>window.calls),['official','mirror','install']);
  } finally {await page.close();}
});

test('断网后恢复：不重复下载或抢焦点，已装上同版后清掉旧提示、徽标和安装入口', {skip:!playwright,timeout:30000}, async()=>{
  const page=await newPage();
  try {
    await page.setContent('<html data-laolao-mode="chat"><head></head><body><input id="typing"><div id="pinkie-native-window-controls"><button data-act="update" title="检查更新" aria-label="主动拉取更新"></button></div></body></html>');
    await (await import('./helpers/update-dialog-native-style.mjs')).mountNativeUpdateStyle(page);
    await page.evaluate(()=>{
      window.mock={current:'4.1',version:'4.2.0',network:'interrupted',downloads:0,installs:0};
      const m=window.mock;
      window.pywebview={api:{
        check_for_updates:async route=>{
          if(m.network==='offline') throw Error('offline');
          return {route,available:true,version:m.version,currentVersion:m.current};
        },
        prepare_update:async()=>{
          m.downloads++;
          if(m.network==='interrupted') return {ready:false,temporaryError:true};
          return {available:true,ready:true,version:m.version};
        },
        apply_update:async()=>{m.installs++;return {started:true};},
      }};
      document.querySelector('input').focus();
    });
    await bootNativeBackground(page);
    await page.context().setOffline(true);
    const tick=(next={})=>page.evaluate(next=>{
      Object.assign(window.mock,next);
      return window.Pinkie.updates.run();
    },next);
    const notice=page.locator('#pinkie-update-ready');
    const badge=page.locator('[data-act="update"]');
    await tick();
    assert.equal(await page.locator('.has-update,#pinkie-update-ready,#pinkie-update-v2').count(),0);
    await tick({network:'online'});
    await tick();
    await tick({network:'offline'});
    assert.equal(await notice.count(),1);
    assert.match(await badge.getAttribute('title'),/4\.2\.0/);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'typing');
    assert.equal(await page.evaluate(()=>window.mock.downloads),3);
    await tick({network:'online',current:'v4.2.0.0'});
    assert.equal(await page.locator('.has-update,#pinkie-update-ready,#pinkie-update-v2').count(),0);
    assert.equal(await badge.getAttribute('title'),'检查更新');
    assert.equal(await badge.getAttribute('aria-label'),'主动拉取更新');
    await page.evaluate(()=>window.__pinkieUpdateDialog.open());
    assert.equal(await page.locator('#pinkie-update-v2').getAttribute('data-stage'),'current');
    assert.deepEqual(await page.evaluate(()=>[window.mock.downloads,window.mock.installs]),[3,0]);
  } finally {await page.close();}
});

test('real progress, unknown total, background continuation and retry', {skip: !playwright, timeout: 30000}, async () => {
  const page = await newPage();
  try {
    await page.setContent('<!doctype html><html data-pinkie-platform="windows" data-laolao-mode="chat"><head></head><body><button id="origin">更新</button></body></html>');
    await (await import('./helpers/update-dialog-native-style.mjs')).mountNativeUpdateStyle(page);
    await (await import('./helpers/update-dialog-native-style.mjs')).bootNativeUpdater(page);
    await page.evaluate(() => {
      window.testUpdate={calls:0};
      window.pywebview={api:{check_for_updates:async()=>({available:true,version:'2.6.0',notes:'第一条\n<img src=x onerror=alert(1)>'}),
        prepare_update:()=>{window.testUpdate.calls++;return new Promise(resolve=>{window.testUpdate.resolve=resolve})},
        apply_update:async()=>({started:false})}};
    });
    await page.locator('#origin').focus();
    assert.equal(await page.evaluate(()=>window.__pinkieUpdateDialog.open()),true);
    await page.getByRole('heading',{name:'有新版本啦'}).waitFor();
    assert.equal(await page.locator('.pinkie-upd__notes img').count(),0);
    await page.getByRole('button',{name:'开始下载'}).click();
    await page.evaluate(()=>window.__pinkieUpdateProgress({stage:'download',downloaded:1048576,total:4194304,bytesPerSecond:1048576,etaSeconds:3}));
    assert.match(await page.locator('.pinkie-upd__measure').innerText(),/1\.0 MB \/ 4\.0 MB\s+25%/);
    assert.equal(await page.locator('[role=progressbar]').getAttribute('aria-valuenow'),'25');
    await page.evaluate(()=>window.__pinkieUpdateProgress({stage:'download',downloaded:2097152,total:null,bytesPerSecond:524288,etaSeconds:null}));
    assert.match(await page.locator('.pinkie-upd__measure').innerText(),/已下载 2\.0 MB/);
    assert.equal(await page.locator('[role=progressbar]').getAttribute('aria-valuenow'),null);
    await page.getByRole('button',{name:'后台下载'}).click();
    assert.equal(await page.locator('#pinkie-update-v2').count(),0);
    assert.equal(await page.evaluate(()=>window.__pinkieUpdateDialog.open()),true);
    await page.getByRole('heading',{name:'更新包正在路上'}).waitFor();
    await page.evaluate(()=>window.testUpdate.resolve({ready:false}));
    await page.getByRole('heading',{name:'这次没更新成功'}).waitFor();
    assert.match(await page.getByRole('link',{name:'手动下载'}).getAttribute('href'),/^https:\/\/github\.com\//);
    await page.getByRole('button',{name:'重新试试'}).click();
    assert.equal(await page.evaluate(()=>window.testUpdate.calls),2);
    await page.evaluate(()=>window.__pinkieUpdateProgress({stage:'verify'}));
    await page.getByRole('heading',{name:'下载好了，正在检查'}).waitFor();
    await page.evaluate(()=>window.testUpdate.resolve({ready:true}));
    await page.getByRole('heading',{name:'准备好了'}).waitFor();
    await page.getByRole('button',{name:'安装并重启'}).click();
    await page.getByRole('heading',{name:'这次没更新成功'}).waitFor();
    assert.equal(await page.getByText('你的记忆和设置不会丢。').isVisible(),true);
    await page.getByRole('button',{name:'关闭更新窗口'}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'origin');
    await page.evaluate(()=>document.documentElement.setAttribute('data-laolao-mode','other'));
    assert.equal(await page.evaluate(()=>window.__pinkieUpdateDialog.open()),false);
    // Metre and 无限制 are real modes: they get the new card, not the old fallback.
    for (const mode of ['metre', 'unrestricted']) {
      await page.evaluate(m=>document.documentElement.setAttribute('data-laolao-mode',m), mode);
      assert.equal(await page.evaluate(()=>window.__pinkieUpdateDialog.open()),true, mode);
      assert.equal(await page.locator('#pinkie-update-v2').count(),1, mode);
      await page.getByRole('button',{name:'关闭更新窗口'}).click();
    }
  } finally { await page.close(); }
});

test('Mac native bridge carries unknown-size progress, release notes and install response', {skip: !playwright, timeout: 30000}, async () => {
  const page = await newPage();
  try {
    await page.setContent('<!doctype html><html data-laolao-mode="project"><head></head><body></body></html>');
    await (await import('./helpers/update-dialog-native-style.mjs')).mountNativeUpdateStyle(page);
    await (await import('./helpers/update-dialog-native-style.mjs')).bootNativeUpdater(page);
    await page.evaluate(() => {
      window.__pinkieMacUpdaterV2=true;window.macMessages=[];
      window.webkit={messageHandlers:{laolaoUpdate:{postMessage:message=>window.macMessages.push(message)}}};
    });
    assert.equal(await page.evaluate(()=>window.__pinkieUpdateDialog.open()),true);
    let request=await page.evaluate(()=>window.macMessages.at(-1));assert.equal(request.action,'check');
    // A receipt for a different request cannot complete this pending check
    // or enable download/installation. The matching receipt below must still work.
    await page.evaluate(id=>window.__pinkieUpdateResult(id+1,{ready:true,available:true}),request.request);
    assert.equal(await page.locator('#pinkie-update-v2').getAttribute('data-stage'),'check');
    assert.equal(await page.getByRole('button',{name:'安装并重启'}).count(),0);
    await page.evaluate(id=>window.__pinkieUpdateResult(id,{supported:true,available:true,unchangedCheckout:true}),request.request);
    await page.getByRole('heading',{name:'源码没有新提交'}).waitFor();
    await page.getByRole('button',{name:'开始下载'}).click();
    request=await page.evaluate(()=>window.macMessages.at(-1));assert.equal(request.action,'prepare');
    await page.evaluate(()=>window.__pinkieUpdateProgress({stage:'download',downloaded:3145728,total:null,bytesPerSecond:1048576,etaSeconds:null}));
    assert.match(await page.locator('.pinkie-upd__measure').innerText(),/已下载 3\.0 MB/);
    assert.equal(await page.locator('[role=progressbar]').getAttribute('aria-valuenow'),null);
    await page.evaluate(()=>{window.__pinkieUpdateProgress({stage:'verify'});window.__pinkieUpdateProgress({stage:'metadata',version:'3.0.0',notes:'发布说明一\n发布说明二\n发布说明三'});});
    assert.equal(await page.locator('.pinkie-upd__summary > span').innerText(),'发布说明一');assert.equal(await page.locator('.pinkie-upd__notes li').count(),2);
    await page.evaluate(id=>window.__pinkieUpdateResult(id,{ready:true,version:'3.0.0'}),request.request);
    await page.getByRole('button',{name:'安装并重启'}).click();
    request=await page.evaluate(()=>window.macMessages.at(-1));assert.equal(request.action,'apply');
    await page.evaluate(id=>window.__pinkieUpdateResult(id,{started:false,message:'安装暂不可用'}),request.request);
    await page.getByRole('heading',{name:'这次没更新成功'}).waitFor();
    assert.equal(await page.getByText('安装暂不可用').isVisible(),true);
  } finally { await page.close(); }
});
