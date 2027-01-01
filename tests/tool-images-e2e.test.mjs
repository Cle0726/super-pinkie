import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {ToolTraceStore, serveToolImage} from '../services/mode-architecture/tool-trace.mjs';
import {waitFirstFrame} from './helpers/browser-first-frame.mjs';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';

// Start Chrome outside the test's 30 s budget, as metre-sidebar-e2e does. CI
// runs this file together with the sidebar and switch browser files, and all
// three cold-launch Chrome at once: on passing runs each one's first test
// takes ~10 s, but on #132's failed windows-checks run (job 139545533543) the
// three took 34.7 / 35.5 / 30.0 s. The other two passed only because their
// launch has a wider budget; this one was cancelled at 30 s while still
// waiting for Chrome. The test body itself keeps its 30 s budget.
let browser, installed, entry, nativeStyles;
before(async () => {
  installed = installRealControlUi({repoRoot: repo});
  const index = fs.readFileSync(path.join(installed.controlUiDir, 'index.html'), 'utf8');
  entry = index.match(/<script\b[^>]*type=["']module["'][^>]*src=["'](\.?\/assets\/index-[^"']+\.js)["']/)?.[1];
  assert.ok(entry, 'the installed native Control UI module is required');
  nativeStyles = [...index.matchAll(/<link[^>]*href=["']([^"']*assets\/[^"']+\.css(?:\?[^"']*)?)["']/g)].map(match => match[1]);
  assert.ok(nativeStyles.length, 'the installed native Control UI stylesheets are required');
  browser = await launchRealBrowser(engine);
  await waitFirstFrame(browser, `tool-images-e2e (${engine})`);
}, {timeout: 120_000});
after(async () => { try { await browser?.close(); } finally { installed?.cleanup(); } });

test(`read-image trace displays the correct image, survives restart, and stays session-scoped (${engine})`, {timeout: 30000}, async () => {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.realpathSync(fs.mkdtempSync(path.join(parent, 'pinkie-image-e2e-')));
  assert.equal(path.dirname(root), parent);
  const imageA = path.join(root, '第一张.png'), imageB = path.join(root, '第二张.png');
  const assetA = path.join(repo, 'ui/assets/favicon-32.png'), assetB = path.join(repo, 'ui/assets/laolao-mode-thinking-sm.png');
  fs.copyFileSync(assetA, imageA); fs.copyFileSync(assetB, imageB);
  const stateRoot = path.join(root, 'state'), sessionKey = 'agent:metre:image-test';
  let store = new ToolTraceStore({root: stateRoot});
  for (const [callId, image] of [['read-a', imageA], ['read-b', imageB]]) {
    store.afterTool({toolName: 'read', toolCallId: callId, params: {path: image}, result: {content: [{type: 'image'}]}}, {sessionKey});
  }
  const timestamp = 1794647759985;
  const message = {role: 'assistant', timestamp, content: [
    {type: 'text', text: '先看第一张'},
    {type: 'toolCall', id: 'read-a', name: 'read', arguments: {path: imageA}},
    {type: 'text', text: '再看第二张'},
    {type: 'toolCall', id: 'read-b', name: 'read', arguments: {path: imageB}},
  ]};
  const key = `msg:assistant:${timestamp}:1`;
  // K5-5: timeline row key format emitted by cle-core's chat timeline builder (`${key}:timeline:tool:${partIndex}`).
  const rows = message.content
    .map((part, index) => (part?.type === 'toolCall' ? {role: 'tool', key: `${key}:timeline:tool:${index}`} : null))
    .filter(Boolean);
  const fixture = {message, sessionKey, rows: rows.map(row => row.key)};
  const html = `<!doctype html><meta charset="utf-8">
    ${nativeStyles.map(href => `<link rel="stylesheet" href="${href}">`).join("")}
    <style>body{margin:32px;max-width:800px;font-family:sans-serif;background:#faf8fa}.pinkie-process{padding:16px;border:1px solid #ddd;border-radius:12px}.chat-tool-msg-summary{display:flex;align-items:center;min-height:50px}.cle-run{display:flex;align-items:center;min-height:50px}</style>
    <openclaw-chat-pane id="primary"><div class="pinkie-process"><div><button class="cle-run">看了图片</button></div><div id="rows" data-cle-member></div></div></openclaw-chat-pane>
    <openclaw-chat-pane id="other"><div id="foreign-row"><button class="chat-tool-msg-summary">另一个会话的图片</button></div></openclaw-chat-pane>
    <script>const fixture=${JSON.stringify(fixture).replace(/</g, '\\u003c')};
      document.querySelector('#primary').state={sessionKey:fixture.sessionKey,chatMessages:[{role:'user'},fixture.message]};
      document.querySelector('#other').state={sessionKey:'agent:metre:other',chatMessages:[{role:'user'},fixture.message]};
      document.querySelector('#foreign-row').dataset.messageId=fixture.rows[0];
      fixture.rows.forEach((id,i)=>{const el=document.createElement('div');el.dataset.messageId=id;el.id='row'+i;
        el.innerHTML='<button class="chat-tool-msg-summary">读取图片</button>';document.querySelector('#rows').append(el)});
      window.fixtureTraceEvents=[];window.addEventListener('pinkie:tool-trace',event=>window.fixtureTraceEvents.push({callId:event.detail.callId,sessionKey:event.detail.sessionKey}));
      window.__laolaoSidebar={gwRequest:async (method,params)=>{if(method!=='pinkie.toolTrace.list')throw Error('fixture supports only toolTrace.list');return fetch('/trace?session='+encodeURIComponent(params.sessionKey)).then(r=>r.json())}};
    </script><script type="module" src="${entry}"></script>`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/pinkie-tool-image/')) return serveToolImage(store, req, res);
    if (url.pathname === '/trace') {res.setHeader('Content-Type','application/json');res.end(JSON.stringify(store.list(url.searchParams.get('session'))));return;}
    if (url.pathname === '/fixture-image.png') {res.setHeader('Content-Type','image/png');res.end(fs.readFileSync(assetA));return;}
    if (url.pathname === '/') {res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}
    if (url.pathname.startsWith('/assets/')) {
      const root = path.resolve(installed.controlUiDir, 'assets');
      const file = path.resolve(installed.controlUiDir, url.pathname.slice(1));
      if (file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'application/octet-stream'); res.end(fs.readFileSync(file)); return;
      }
    }
    res.statusCode=404;res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let page;
  try {
    page = await browser.newPage();
    await page.context().routeWebSocket('**/*', socket => socket.close());
    await page.route('**/*', route => new URL(route.request().url()).origin === `http://127.0.0.1:${server.address().port}` ? route.continue() : route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?session=${encodeURIComponent(sessionKey)}`);
    await page.waitForFunction(() => typeof window.__pinkieToolKind?.rowCallId === 'function' && typeof window.__pinkieToolImages?.refresh === 'function' && typeof window.__laolaoImageViewer?.open === 'function');
    assert.equal(await page.locator('script[src*="laolao-tool-kind.js"]').count(), 0);
    assert.equal(await page.locator('script[src*="laolao-tool-images.js"]').count(), 0);
    assert.equal(await page.locator('link[href*="laolao-tool-images.css"]').count(), 0);
    assert.equal(await page.evaluate(() => window.Pinkie.toolImages === window.__pinkieToolImages), true, 'native boot owns the bridge');
    assert.equal(await page.locator('script[src*="laolao-image-viewer.js"]').count(), 0);
    assert.equal(await page.evaluate(() => window.Pinkie.imageViewer === window.__laolaoImageViewer), true, 'native viewer owns the compatibility bridge');
    const model = await page.evaluate(() => {
      const api = window.__pinkieToolImages;
      const images = [1,2,3,4,5].map(n => ({name:`截图 ${n}.png`,url:`/pinkie-tool-image/a/${n}?key=k`,exists:true}));
      return {five:api.stripModel(images), two:api.stripModel(images.slice(0,2)), empty:api.stripModel([]), gone:api.stripModel([{name:'gone.png',url:'/pinkie-tool-image/a/1?key=k',exists:false}])};
    });
    assert.equal(model.five.shown.length, 4);
    assert.equal(model.five.more, 1);
    assert.equal(model.five.name, '截图 1.png');
    assert.equal(model.two.more, 0);
    assert.equal(model.empty.shown.length, 0);
    assert.equal(model.gone.shown[0].gone, true);
    const requested = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/pinkie-tool-image/')) requested.push(url);
    });
    await page.evaluate(() => window.__pinkieToolImages.refresh());
    const traces = await page.evaluate(() => window.fixtureTraceEvents);
    assert.deepEqual(traces.map(t=>t.callId).sort(), ['read-a','read-b']);
    assert.ok(traces.every(t=>t.sessionKey===sessionKey));
    assert.equal(await page.evaluate(() => {
      const original = window.MutationObserver;
      let count = 0;
      window.MutationObserver = class extends original { constructor(fn) { super(fn); count++; } };
      try { window.__pinkieToolImages.paint(); return count; }
      finally { window.MutationObserver = original; }
    }), 0, 'painting tool thumbnails does not allocate DOM observers');
    await page.locator('#row0 .pinkie-tool-thumb img').waitFor();
    assert.equal(await page.locator('#row0 .pinkie-tool-thumb img').getAttribute('alt'), '第一张.png');
    assert.equal(await page.locator('#row1 .pinkie-tool-thumb img').getAttribute('alt'), '第二张.png');
    assert.equal(await page.locator('#foreign-row .pinkie-tool-thumb').count(), 0, 'another split session must not borrow this session’s image, even for the same call id');
    for (const [selector, expectedFile] of [['#row0 .pinkie-tool-thumb img', imageA], ['#row1 .pinkie-tool-thumb img', imageB]]) {
      const src = await page.locator(selector).getAttribute('src');
      const original = await page.locator(selector).evaluate(img => img.parentElement.dataset.src);
      assert.ok(src === original || src === original + '&preview=1');
      if (src !== original && process.env.OPENCLAW_ROOT) {
        const small = await page.request.get(new URL(src, page.url()).href);
        assert.equal(small.headers()['content-type'], 'image/png');
        const bytes = await small.body();
        assert.ok(Math.max(bytes.readUInt32BE(16), bytes.readUInt32BE(20)) <= 144);
      }
      const response = await page.request.get(new URL(original, page.url()).href);
      assert.equal(response.status(), 200);
      assert.deepEqual(await response.body(), fs.readFileSync(expectedFile), 'viewer URL serves this call’s actual image bytes');
    }
    assert.equal(await page.locator('.cle-run .pinkie-tool-thumb').count(), 2);
    await page.waitForFunction(() => [...document.querySelectorAll('#row0 .pinkie-tool-thumb img,#row1 .pinkie-tool-thumb img')].every(img => img.complete && img.naturalWidth > 0));
    const box = await page.locator('#row0 .pinkie-tool-thumb').boundingBox();
    assert.ok(box && box.width === 40 && box.height === 40, 'the actual thumbnail CSS remains visible at 40×40');
    if (process.env.PINKIE_IMAGE_UI_SHOT) await page.screenshot({path: process.env.PINKIE_IMAGE_UI_SHOT});
    const first = await page.locator('#row0 .pinkie-tool-thumb').getAttribute('data-src');
    if (requested.some(url => url.searchParams.has('preview'))) {
      assert.ok(requested.every(url => url.searchParams.get('preview') === '1'), '未点击前只请求缩略图');
    }
    await page.locator('#row0 .pinkie-tool-thumb').click();
    assert.equal(await page.locator('#laolao-image-viewer img').getAttribute('src'), first);
    assert.equal(await page.locator('#laolao-image-viewer img').getAttribute('alt'), '第一张.png');
    await page.locator('#laolao-image-viewer button').click();
    // The old static selector assertions in material-preview, progress-ui and
    // metre-thumbs now exercise the actual bundled viewer and real DOM clicks.
    await page.evaluate(() => {
      const fixture = document.createElement('section'); fixture.id = 'viewer-fixture';
      fixture.innerHTML = `<button id="chat-trigger"><img class="chat-message-image" src="/fixture-image.png" alt="聊天图片"></button>
        <button id="material-trigger"><img class="chat-tool-card__preview-image" src="/fixture-image.png" alt="材料预览"></button>
        <button id="cm-trigger" class="cm-image"><img src="/fixture-image.png" alt=""></button>
        <button id="attachment-trigger" class="chat-attachment"><img src="/fixture-image.png" alt="输入附件"></button>`;
      document.body.append(fixture);
    });
    for (const [trigger,alt] of [['chat-trigger','聊天图片'],['material-trigger','材料预览'],['cm-trigger','碧琪带来的图片']]) {
      const image=page.locator(`#${trigger} img`);
      await page.locator(`#${trigger}`).focus();
      await image.click({modifiers:['Control']});
      assert.equal(await page.locator('#laolao-image-viewer').count(),0,'modifiers leave stock behavior alone');
      await image.click();
      const viewer=page.locator('#laolao-image-viewer');
      assert.equal(await viewer.getAttribute('role'),'dialog');
      assert.equal(await viewer.getAttribute('aria-modal'),'true');
      assert.equal(await viewer.locator('img').getAttribute('alt'),alt);
      assert.equal(await viewer.locator('img').getAttribute('src'), 'http://127.0.0.1:' + server.address().port + '/fixture-image.png');
      assert.equal(await page.evaluate(()=>document.activeElement?.className),'laolao-image-viewer__close');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(()=>document.activeElement?.className),'laolao-image-viewer__close');
      await viewer.locator('img').click();
      assert.equal(await viewer.count(),1,'image click is not backdrop dismissal');
      await viewer.locator('button').focus();
      await page.keyboard.press('Escape');
      assert.equal(await viewer.count(),0);
      assert.equal(await page.evaluate(()=>document.activeElement?.id),trigger,'return focus to exact opener');
    }
    await page.locator('#attachment-trigger img').click();
    assert.equal(await page.locator('#laolao-image-viewer').count(),0,'generic viewer does not capture a composer attachment');
    await page.evaluate(()=>window.__laolaoImageViewer.open('/fixture-image.png','桥接预览'));
    assert.equal(await page.locator('#laolao-image-viewer img').getAttribute('alt'),'桥接预览');
    await page.evaluate(()=>window.__laolaoImageViewer.close());
    assert.equal(await page.locator('#laolao-image-viewer').count(),0);
    store = new ToolTraceStore({root: stateRoot});
    await page.reload(); await page.waitForFunction(() => typeof window.__pinkieToolKind?.rowCallId === 'function' && typeof window.__pinkieToolImages?.refresh === 'function' && typeof window.__laolaoImageViewer?.open === 'function');
    await page.evaluate(() => window.__pinkieToolImages.refresh());
    assert.equal(await page.locator('#row1 .pinkie-tool-thumb img').getAttribute('alt'), '第二张.png');
    // A genuine image request failing after its trace was listed must degrade
    // to the same grey box (instead of a broken image or a clickable stale URL).
    const imageBPath = await page.locator('#row1 .pinkie-tool-thumb img').getAttribute('src');
    const missingImage = url => url.origin === new URL(page.url()).origin && url.pathname === new URL(imageBPath, page.url()).pathname;
    await page.route(missingImage, route => route.fulfill({status:404,body:'gone'}));
    await page.reload();
    await page.waitForFunction(() => typeof window.__pinkieToolImages?.refresh === 'function' && typeof window.__laolaoImageViewer?.open === 'function');
    await page.evaluate(() => window.__pinkieToolImages.refresh());
    await page.locator('#row1 .pinkie-tool-thumb.is-gone').waitFor();
    assert.equal(await page.locator('#row1 .pinkie-tool-thumb').textContent(), '图片已不在');
    assert.equal(await page.locator('#row1 .pinkie-tool-thumb img').count(), 0);
    await page.unroute(missingImage);
    fs.unlinkSync(imageB);
    let goneFetches = 0;
    const watchGone = request => { if(new URL(request.url()).pathname === new URL(imageBPath,page.url()).pathname) goneFetches++; };
    page.on('request',watchGone);
    await page.evaluate(() => window.__pinkieToolImages.refresh());
    assert.equal(await page.locator('#row1 .pinkie-tool-thumb.is-gone').count(), 1);
    assert.equal(await page.locator('#row1 .pinkie-tool-thumb img').count(), 0);
    assert.equal(goneFetches,0,'an already deleted thumbnail makes no image request');
    page.off('request',watchGone);
    await page.evaluate(() => {history.pushState({}, '', '/?session=agent%3Ametre%3Aother');window.dispatchEvent(new CustomEvent('pinkie:session-selected'));});
    await page.evaluate(() => window.__pinkieToolImages.refresh());
    assert.equal(await page.locator('.pinkie-tool-thumb').count(), 0);
  } finally {
    try { await page?.close(); }
    finally {
      server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
      const target = fs.realpathSync(root);
      if (target !== root || path.dirname(target) !== parent) throw new Error('Refusing to remove a changed test directory');
      fs.rmSync(target, {recursive:true,force:true});
    }
  }
});

test(`命令下方显示完整图片，点图放大、点标题展开步骤（${engine}）`, {timeout: 90000}, async t => {
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  t.after(() => server.close());
  const {page, context, meta} = await openRealScenePage(browser, server.origin, 'long-conversation');
  t.after(() => context.close());
  const root = path.join(installed.runDir, 'preview');
  const store = new ToolTraceStore({root});
  const files = ['laolao-mode-thinking-sm.png', 'favicon-32.png'].map(name => path.join(repo, 'ui/assets', name));
  const command = {command: 'make preview'};
  const toolCallId = 'preview-exec';
  store.afterTool({toolName: 'exec', toolCallId, params: command, result: {
    content: [{type: 'text', text: files.map(file => 'MEDIA: "' + file + '"').join('\n')}],
  }}, {sessionKey: meta.sessionKey});
  const trace = store.list(meta.sessionKey);
  const images = trace.calls[toolCallId].images;
  assert.equal(images.length, 2);
  await page.route('**/pinkie-tool-image/**', route => {
    const index = images.findIndex(img => route.request().url().replace(/&preview=1$/, '') === server.origin + img.url);
    return index < 0 ? route.abort() : route.fulfill({path: files[index]});
  });
  await page.evaluate(({trace, steps}) => {
    window.__fakeToolTrace = trace;
    return window.__fake.scenario('read-images', {steps, gap: 50});
  }, {trace, steps: [['我看一下预览。', 'exec', command, toolCallId]]});
  const line = page.locator('.cle-run').filter({has: page.locator('.pinkie-tool-thumb')}).last();
  const pics = line.locator('.pinkie-tool-thumb img');
  await pics.nth(1).waitFor({state: 'visible', timeout: 15000});
  await line.evaluate(el => { el.style.maxWidth = '268px'; });
  const layout = await line.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const title = el.querySelector('b').getBoundingClientRect();
    return [...el.querySelectorAll('.pinkie-tool-thumb img')].map(img => {
      const rect = img.getBoundingClientRect();
      return rect.width === 60 && rect.height === 40 &&
        rect.top >= title.bottom && rect.left >= bounds.left &&
        rect.right <= bounds.right + 1 && getComputedStyle(img).objectFit === 'contain';
    });
  });
  assert.deepEqual(layout, [true, true]);
  await pics.nth(1).click();
  const viewer = page.locator('#laolao-image-viewer img');
  await viewer.waitFor({state: 'visible'});
  assert.equal(await viewer.getAttribute('alt'), images[1].name);
  await page.keyboard.press('Escape');
  await line.locator('b').click();
  const rows = page.locator('.chat-tool-msg-summary .pinkie-tool-thumb img:visible');
  await rows.nth(1).waitFor({state: 'visible'});
  assert.equal(await pics.first().isVisible(), false, '展开后不重复显示组图');
  assert.equal(await rows.count(), 2);
  await page.evaluate(async id => {
    window.__fakeToolTrace.calls[id].images.pop();
    await window.Pinkie.toolImages.refresh();
  }, toolCallId);
  await line.locator('b').click();
  await pics.first().waitFor({state: 'visible'});
  assert.equal(await pics.count(), 1);
  const single = await pics.first().boundingBox();
  assert.ok(single.width === 72 && single.height === 48, '单图也保持小尺寸，点击才放大');
});
