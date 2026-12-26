const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('workspace files expose user-clicked actions and preview all supported material types', async t => {
  const {materialBrowser, materialFixture} = await import('./helpers/material-preview-native.mjs');
  const browser = await materialBrowser(t);
  const files = [['doc.pdf','pdf'], ['page.html','html'], ['page.htm','html'], ['shot.png','image'], ['clip.mp4','video'], ['audio.mp3','audio'], ['readme.md','text']];
  const rows = files.map(([file]) => '<div class="chat-workspace-rail__file"><div class="chat-workspace-rail__file-main"><span class="chat-workspace-rail__file-name">' + file + '</span><button class="chat-workspace-rail__file-open">Open</button><button class="chat-workspace-rail__row-action" aria-label="Delete">Delete</button></div></div>').join('');
  const h = await materialFixture(browser, '<div class="chat-workbench"><div class="chat-workspace-rail" style="width:400px;height:500px"><div class="chat-workspace-rail__path">/mock</div>' + rows + '<div class="chat-workspace-rail__file"><div class="chat-workspace-rail__file-main"></div></div></div></div>', {replay: true});
  t.after(() => h.context.close());
  await h.page.evaluate(() => window.Pinkie.materialPreview.decorateRail(document.querySelector('.chat-workspace-rail')));
  assert.equal(await h.page.locator('[data-laolao-file-actions]').count(), files.length, 'empty path receives no file actions');
  assert.equal((await h.requests()).length, 0);
  for (const [i, [file, kind]] of files.entries()) {
    const row = h.page.locator('.chat-workspace-rail__file').nth(i);
    await row.locator('[data-laolao-file-actions]').focus();
    await row.locator('[data-laolao-file-actions]').press('Enter');
    await h.wait(i + 1);
    const request = (await h.requests()).at(-1);
    assert.equal(request.action, 'check');
    assert.equal(request.path, '/mock/' + file);
    assert.equal(request.kind, kind);
    assert.equal(typeof request.requestId, 'string');
    await h.reply(i, {ok: true});
    const menu = h.page.locator('.laolao-material-menu[role=menu]');
    await menu.waitFor();
    const revealLabel = process.platform === 'win32' ? '在文件夹中显示' : '在访达中显示';
    assert.deepEqual(await menu.locator('[role=menuitem]').allTextContents(), ['预览','保存到下载',revealLabel]);
    await h.page.keyboard.press('Escape');
  }
  await h.page.locator('.chat-workspace-rail__file').first().locator('[aria-label=Delete]').press('Enter');
  assert.equal((await h.requests()).length, files.length, 'non-preview row actions are not captured');
  await h.page.locator('.chat-workspace-rail__file').first().locator('.chat-workspace-rail__file-open').press('Enter');
  await h.wait(files.length + 1);
  assert.equal((await h.requests()).at(-1).action, 'open');
});

test('materials stay inside the workspace rail and image click can reuse the existing full viewer', async t => {
  const {nativeSkinRules} = await import('./helpers/native-skin-style.mjs');
  const rules = await nativeSkinRules();
  const {materialBrowser, materialFixture} = await import('./helpers/material-preview-native.mjs');
  const browser = await materialBrowser(t);
  const h = await materialFixture(browser, '<div class="chat-workbench"><div class="chat-workspace-rail" style="width:400px;height:500px"></div></div><div class="laolao-delivery-card" data-laolao-material-path="/mock/shot.png"></div>', {replay: true});
  t.after(() => h.context.close());
  // The delivery card checks/loads on mount; reply before unrelated rail interactions
  // so the real 8s bridge request deadline is not consumed by fixture setup.
  await h.wait(1);
  assert.deepEqual((await h.requests()).map(({action,path})=>[action,path]), [['check','/mock/shot.png']]);
  await h.reply(0,{ok:true,size:42});
  await h.wait(2);
  assert.deepEqual((await h.requests()).map(({action,path})=>[action,path]), [['check','/mock/shot.png'],['open','/mock/shot.png']]);
  await h.reply(1,{ok:true,url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPioAAAAASUVORK5CYII='});
  const panel = h.page.locator('.chat-workspace-rail > .laolao-material-preview');
  await h.page.evaluate(() => window.Pinkie.materialPreview.openPreview(document.querySelector('.chat-workspace-rail'), {path:'/mock/page.html',name:'page.html',kind:'html'}, {ok:true,url:'data:text/html,fixture'}));
  await panel.waitFor();
  assert.equal(await panel.locator('iframe.laolao-material-preview__document').getAttribute('sandbox'), 'allow-scripts');
  await panel.getByRole('button',{name:'关闭预览'}).click();
  await h.page.evaluate(() => window.Pinkie.materialPreview.openPreview(null, {path:'/mock/page.html',name:'page.html',kind:'html'}, {ok:true,url:'data:text/html,fixture'}));
  const expandedPanel = h.page.locator('.laolao-material-preview.is-detached');
  await expandedPanel.getByRole('button',{name:'放大预览'}).click();
  const resize = expandedPanel.getByRole('separator',{name:'拖动以调节预览大小'});
  const rect = await resize.boundingBox();
  await h.page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await h.page.mouse.down();
  await h.page.mouse.move(rect.x + rect.width / 2 - 160, rect.y + rect.height / 2 - 100, {steps:4});
  await h.page.mouse.up();
  const size = await h.page.evaluate(() => JSON.parse(localStorage.getItem('laolao-material-preview-size-v2')));
  assert.ok(size.width < 1080 && size.height < 780);
  await expandedPanel.locator('.laolao-material-preview__expand').click();
  await expandedPanel.getByRole('button',{name:'放大预览'}).click();
  const reopened = await expandedPanel.boundingBox();
  assert.equal(reopened.width,size.width);
  assert.equal(reopened.height,size.height);
  await expandedPanel.getByRole('button',{name:'关闭预览'}).click();
  const mediaTypes = [['pdf','pdf'], ['video','mp4'], ['audio','mp3'], ['image','png']];
  for (const [kind, ext] of mediaTypes) {
    await h.page.evaluate(({kind,ext})=>window.Pinkie.materialPreview.openPreview(document.querySelector('.chat-workspace-rail'), {path:'/mock/x.'+ext,name:'x.'+ext,kind}, {ok:true,url:kind==='image'?'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPioAAAAASUVORK5CYII=':'data:application/octet-stream;base64,AAAA'}),{kind,ext});
    await panel.waitFor();
    const media = panel.locator(kind==='pdf'?'iframe.laolao-material-preview__pdf':kind==='image'?'img.chat-tool-card__preview-image':kind+'.laolao-material-preview__media');
    await media.waitFor({state:'attached'});
    if (kind==='video'||kind==='audio') assert.equal(await media.evaluate(e=>e.controls),true);
    await panel.getByRole('button',{name:'关闭预览'}).click();
  }
  // Actual native full viewer opens from the material's inline image stage.
  await h.page.locator('.laolao-delivery-card__stage').click();
  await h.page.locator('#laolao-image-viewer').waitFor();
  assert.equal(await h.page.locator('#laolao-image-viewer img').getAttribute('alt'),'shot.png');
  const rule = (selector, property, value) => {
    const matched = rules.filter(row => row.selector.split(',').some(part => part.trim() === selector));
    assert.ok(matched.length, 'compiled CSS missing ' + selector);
    if (property) assert.ok(matched.some(row => row.decl[property] === value),
      'compiled CSS missing ' + selector + ' ' + property + ': ' + value);
  };
  assert.ok(rules.some(row => row.selector.includes('.laolao-material-preview__media')));
  rule('.laolao-material-menu');
  rule('.laolao-material-toast__reveal');
  rule('.chat-workspace-rail .laolao-material-preview', 'position', 'absolute');
  rule('.chat-workspace-rail .laolao-material-preview', 'grid-template-rows', 'auto minmax(0px, 1fr)');
  rule('.chat-workspace-rail .laolao-material-preview__pdf', 'height', '100%');
  rule('.chat-workspace-rail .laolao-material-preview.is-expanded', 'position', 'fixed');
  assert.ok(rules.some(row => Object.values(row.decl).some(value => value.includes('--laolao-material-preview-width'))));
  rule('.chat-workspace-rail .laolao-material-preview__resize', 'cursor', 'nwse-resize');
});

test('both desktop shells provide a local material transport without changing tool access', () => {
  const mac = read('desktop/macos/pinkie/Sources/Launcher.swift') + '\n' + read('desktop/macos/pinkie/Sources/LauncherWebBridge.swift');
  const material = read('desktop/macos/pinkie/Sources/MaterialPreview.swift');
  const windows = read('app/windows_bridge.py');
  assert.match(material, /final class MaterialPreviewSchemeHandler: NSObject, WKURLSchemeHandler/);
  assert.match(mac, /configuration\.setURLSchemeHandler\(materialPreview, forURLScheme: "clekk-material"\)/);
  assert.match(mac, /materialPreviewHandlerName = "laolaoMaterialPreview"/);
  assert.match(mac, /materialPreview\.register\(path: path\)/);
  assert.match(material, /case "html", "htm": return \("text\/html", \.html\)/);
  assert.match(material, /case "mp4": return \("video\/mp4", \.video\)/);
  assert.match(material, /case "mp3": return \("audio\/mpeg", \.audio\)/);
  assert.match(material, /Content-Range/);
  assert.match(material, /read\(upToCount: count\)/);
  assert.match(material, /responseRequiresDownload\(contentDisposition:/);
  assert.match(material, /\.ssh/);
  assert.match(material, /keychains/);
  assert.match(material, /lower\.first == "\.openclaw" && !isOpenClawWorkspace/);
  assert.match(mac, /WKDownloadDelegate/);
  assert.match(mac, /navigationAction\.shouldPerformDownload/);
  assert.match(mac, /responseRequiresDownload\(/);
  assert.match(mac, /在访达中显示/);
  assert.match(windows, /def preview_material\(self, payload\):/);
  assert.match(windows, /data:\{mime_type\};base64/);
  assert.match(windows, /path\.resolve\(strict=True\)/);
  assert.match(windows, /parts\[0\] == "\.openclaw" and not is_openclaw_workspace/);
  assert.match(windows, /Content-Security-Policy/);
  assert.match(windows, /connect-src 'none'/);
  assert.match(windows, /action == "save"/);
});

test('simulated assistant replay offers actions only for a path accepted by the native bridge', async t => {
  const {materialBrowser, materialFixture} = await import('./helpers/material-preview-native.mjs');
  const browser = await materialBrowser(t);
  const h = await materialFixture(browser,'<article class="markdown"><code>/Users/demo/work/answer.txt</code><a href="/Users/demo/project-media/133-cut.mp4">生成的视频</a><a href="file:///C:/Users/demo/Downloads/report%20final.csv">生成的表格</a></article>', {replay:true});
  t.after(()=>h.context.close());
  await h.page.evaluate(() => {
    window.materialBubbleClicks = 0;
    window.materialLaterCaptureClicks = 0;
    document.querySelector('.markdown').addEventListener('click', () => window.materialBubbleClicks++);
    // Native capture is already registered; another listener on the same
    // document must not run (stopPropagation alone would still allow it).
    document.addEventListener('click', () => window.materialLaterCaptureClicks++, true);
    window.addEventListener('click', event => { window.lastMaterialClick = event; }, true);
  });
  const menu=h.page.locator('.laolao-material-menu[role=menu]');
  await h.page.locator('article.markdown code').click(); await h.wait(1);
  assert.deepEqual(await h.page.evaluate(() => [
    window.materialBubbleClicks, window.materialLaterCaptureClicks,
    window.lastMaterialClick.defaultPrevented,
  ]), [0,0,true], 'native capture invokes preventDefault and stopImmediatePropagation');
  assert.deepEqual((await h.requests()).map(({action,path})=>[action,path]),[['check','/Users/demo/work/answer.txt']]);
  await h.reply(0,{ok:true}); await menu.waitFor();
  await menu.getByRole('menuitem',{name:'预览'}).click(); await h.wait(2);
  assert.deepEqual((await h.requests()).map(({action,path})=>[action,path]),[['check','/Users/demo/work/answer.txt'],['open','/Users/demo/work/answer.txt']]);
  await h.reply(1,{ok:true,url:'data:text/plain,fixture'});
  await h.page.locator('.laolao-material-preview__close').click();
  await h.page.getByText('生成的视频').click(); await h.wait(3);
  assert.equal((await h.requests())[2].action,'check');
  assert.equal((await h.requests())[2].path,'/Users/demo/project-media/133-cut.mp4');
  await h.reply(2,{ok:true}); await menu.waitFor(); await h.page.keyboard.press('Escape');
  await h.page.getByText('生成的表格').click(); await h.wait(4);
  assert.equal((await h.requests())[3].path,'C:/Users/demo/Downloads/report final.csv');
  await h.reply(3,{ok:true}); await menu.waitFor(); await h.page.keyboard.press('Escape');
  const uncancelled = await h.page.locator('article.markdown code').evaluate(code =>
    code.dispatchEvent(new MouseEvent('click',{button:0,bubbles:true,cancelable:true})));
  assert.equal(uncancelled,false,'replay click dispatch is cancelled');
  await h.wait(5);
  await h.reply(4,{ok:false,message:'这个文件已经不在原来的位置了。'});
  await h.page.locator('.laolao-material-menu--error').waitFor();
  assert.equal(await menu.count(),0,'missing path does not get file action buttons');
});

test('installed document owner keeps direct preview and rejects missing paths without extra native actions', async t => {
  const {materialBrowser, materialFixture} = await import('./helpers/material-preview-native.mjs');
  const browser = await materialBrowser(t);
  const h = await materialFixture(browser, '<article class="chat-bubble"><div class="markdown"><a href="/mock/report.txt">Report file</a><a href="/mock/missing.pdf">Missing document</a><a href="/mock/missing.zip">Missing archive</a></div></article>');
  t.after(() => h.context.close());
  assert.deepEqual(await h.page.evaluate(() => [
    window.Pinkie.outputPreview.isDocument('/mock/report.txt'),
    window.Pinkie.outputPreview.isDocument('/mock/missing.pdf'),
    window.Pinkie.outputPreview.isDocument('/mock/missing.zip'),
  ]), [true,true,false], 'actual installed document owner must be intact');
  await h.page.getByText('Report file').click();
  await h.wait(1);
  assert.deepEqual((await h.requests()).map(({action,path})=>[action,path]), [['open','/mock/report.txt']]);
  await h.reply(0,{ok:true,url:'data:text/plain;base64,Zml4dHVyZSBkb2N1bWVudA=='});
  const panel = h.page.locator('.laolao-material-preview');
  await panel.getByText('fixture document',{exact:false}).waitFor();
  assert.equal(await h.page.locator('.laolao-material-menu[role=menu]').count(),0);
  await panel.getByRole('button',{name:'关闭预览'}).click();

  await h.page.getByText('Missing document').click();
  await h.wait(2);
  await h.reply(1,{ok:false,message:'document not found'});
  await panel.getByText('document not found',{exact:false}).waitFor();
  assert.equal(await h.page.locator('.laolao-material-menu[role=menu]').count(),0);
  await panel.getByRole('button',{name:'关闭预览'}).click();

  await h.page.getByText('Missing archive').click();
  await h.wait(3);
  await h.reply(2,{ok:false,message:'archive not found'});
  await h.page.locator('.laolao-material-menu--error').getByText('archive not found').waitFor();
  assert.equal(await h.page.locator('.laolao-material-menu[role=menu]').count(),0);
  assert.equal(await panel.count(),0);
  assert.deepEqual((await h.requests()).map(({action,path})=>[action,path]), [
    ['open','/mock/report.txt'], ['open','/mock/missing.pdf'], ['check','/mock/missing.zip'],
  ], 'no default-app launch, save, second preview or other host call after rejection');
});

test('installers ship the material viewer and native compiled styles on both platforms', async () => {
  const head = require('./fixtures/shared-ui.cjs').sharedUi({'entries': [], 'assets': []});
  assert.doesNotMatch(head, /laolao-material-preview\.js/);
  assert.doesNotMatch(head, /laolao-material-preview\.css/);
  const {installRealControlUi} = await import('./visual/lib/real-harness.mjs');
  const ui = installRealControlUi();
  try {
    const index = fs.readFileSync(path.join(ui.controlUiDir, 'index.html'), 'utf8');
    assert.doesNotMatch(index, /laolao-material-preview\.js/);
    assert.equal(fs.existsSync(path.join(ui.controlUiDir, 'laolao-material-preview.js')), false);
    assert.doesNotMatch(index, /laolao-material-preview\.css/);
    assert.equal(fs.existsSync(path.join(ui.controlUiDir, 'laolao-material-preview.css')), false);
    const sheets = [...index.matchAll(/<link[^>]*href="([^"]*assets\/[^"? ]+\.css)(?:\?[^"]*)?"/g)];
    assert.ok(sheets.length, 'installed index must link compiled native CSS');
    const css = sheets.map(match => fs.readFileSync(path.join(ui.controlUiDir, match[1]), 'utf8')).join('\n');
    assert.match(css, /\.laolao-material-preview__resize/);
    assert.match(css, /\.laolao-material-menu/);
    // Real installed bundle, not only a regex on the shared fragment.
    const entry = index.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)[1];
    assert.ok(fs.existsSync(path.join(ui.controlUiDir, entry)));
  } finally { ui.cleanup(); }
  assert.match(read('installer/macos/apply-theme.sh'), /laolaoMaterialPreview/);
});
