const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {spawnSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const readLauncher = () =>
  [
    'LauncherRuntime.swift',
    'LauncherViews.swift',
    'LauncherServices.swift',
    'Launcher.swift',
    'LauncherWorkspace.swift',
    'LauncherBrowser.swift',
    'LauncherWebBridge.swift',
  ]
    .map((file) => read(`desktop/macos/pinkie/Sources/${file}`))
    .join('\n');

test('native browser workspace is independent from chat modes and keeps one persistent webview', () => {
  const source = readLauncher();

  assert.match(source, /(?:private )?let browserWorkspaceHandlerName = "laolaoBrowserWorkspace"/);
  assert.match(source, /controller\.add\(self, name: browserWorkspaceHandlerName\)/);
  assert.match(source, /(?:private )?var browserWebView: WKWebView\?/);
  assert.match(source, /configuration\.websiteDataStore = \.default\(\)/);
  assert.match(source, /(?:private )?func openBrowserWorkspace\(url: URL\?\)/);
  assert.match(source, /private func ensureBrowserWorkspace\(url: URL\?, focus: Bool, showStartPage: Bool = true\)/);
  assert.match(source, /browserPresentation = \.floating/);
  assert.match(source, /data-laolao-browser-workspace/);

  const closeStart = source.indexOf('func detachBrowserWorkspace');
  const closeEnd = source.indexOf('func browserAddressSubmitted', closeStart);
  const close = source.slice(closeStart, closeEnd);
  assert.match(close, /browserPanel\?\.removeFromSuperview\(\)/);
  assert.doesNotMatch(close, /browserWebView\s*=\s*nil/);
  assert.doesNotMatch(close, /lastBrowserURL\s*=\s*nil/);
  assert.match(close, /CABasicAnimation\(keyPath: "transform\.translation\.x"\)/);
});

test('browser workspace supports navigation, popup links and drag resizing', () => {
  const source = readLauncher();
  assert.match(source, /(?:private )?final class BrowserResizeHandle/);
  assert.match(source, /onDrag\?\(previousX - currentX\)/);
  assert.match(source, /browser\.allowsBackForwardNavigationGestures = true/);
  assert.match(source, /@objc (?:private )?func browserGoBack/);
  assert.match(source, /@objc (?:private )?func browserGoForward/);
  assert.match(source, /@objc (?:private )?func browserReload/);
  assert.match(source, /createWebViewWith configuration: WKWebViewConfiguration/);
  assert.match(source, /navigationAction\.targetFrame == nil/);
  assert.match(source, /openBrowserWorkspace\(url: url\)/);
  assert.match(source, /arrow\.up\.right\.square/);
  assert.match(source, /@objc (?:private )?func browserOpenExternally/);
  assert.match(source, /NSWorkspace\.shared\.open\(url\)/);
  assert.match(source, /正在通过安全验证/);
  assert.match(source, /(?:private )?func browserErrorPage/);
  assert.match(source, /webViewWebContentProcessDidTerminate/);
  assert.match(source, /private func isChatGPTURL/);
  assert.match(source, /private func sendChatGPTMessage/);
  assert.match(source, /private func chatGPTSnapshot/);
  assert.match(source, /message\.utf8\.count <= 12_000/);
  assert.match(source, /body\["action"\] as\? String == "chatgpt-control"/);
});

test('every mode gets the same sidebar browser launcher and chat links use it', {timeout:120_000}, async t => {
  const {installRealControlUi,startRealUiServer,launchRealBrowser,openRealScenePage,assertRealPageLoaded}=await import('./visual/lib/real-harness.mjs');
  const ui=installRealControlUi();let server,browser;
  t.after(async()=>{try{await browser?.close();}finally{try{await server?.close();}finally{ui.cleanup();}}});
  server=await startRealUiServer({...ui,ports:[0]});
  assert.notEqual(server.port,18789);
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
  for (const scene of ['home-chat','home-project','home-thinking','home-learning','home-unrestricted','long-conversation']) {
    const {context,page,pageErrors,failedRequests}=await openRealScenePage(browser,server.origin,scene,'day',{initScript:scene==='long-conversation'?()=>{
      let history=window.__fakeSeedHistory;
      Object.defineProperty(window,'__fakeSeedHistory',{configurable:true,get:()=>[...(history||[]),{role:'assistant',stopReason:'stop',timestamp:Date.now()-1000,content:[{type:'text',text:'[隔离浏览器链接]('+location.origin+'/browser-fixture)'}]}],set:value=>{history=value;}});
    }:undefined});
    try {
      await assertRealPageLoaded(page);
      assert.equal(await page.locator('script[src*="laolao-link-viewer.js"]').count(),0);
      const launcher=page.locator('#laolao-browser-workspace-entry');
      await launcher.waitFor({state:'visible'});
      const check=async()=>assert.deepEqual(await launcher.evaluate(b=>({count:document.querySelectorAll('#laolao-browser-workspace-entry').length,rail:b.parentElement.matches('.chat-workspace-rail'),width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height,icon:b.querySelector('svg')?.outerHTML,expected:window.PinkieIcons.node('globe').outerHTML,label:b.getAttribute('aria-label'),text:b.textContent.trim()})),{count:1,rail:true,width:28,height:28,icon:await page.evaluate(()=>window.PinkieIcons.node('globe').outerHTML),expected:await page.evaluate(()=>window.PinkieIcons.node('globe').outerHTML),label:'打开浏览器',text:''},scene);
      await check();
      await page.evaluate(()=>{
        window.__browserFixtureCalls=[];
        Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{laolaoBrowserWorkspace:{postMessage:message=>window.__browserFixtureCalls.push(message)}}}});
      });
      await launcher.evaluate(button=>button.click());
      assert.deepEqual(await page.evaluate(()=>window.__browserFixtureCalls),[{action:'open'}]);
      if(scene==='long-conversation'){
        // Native rerender, not the retired 1500ms polling injection, must replace/re-anchor the launcher on both rails.
        const toggle=page.locator('.chat-workspace-rail__collapse-toggle');
        await toggle.evaluate(button=>button.click());
        await page.waitForFunction(()=>document.querySelector('.chat-workspace-rail:not(.chat-workspace-rail--collapsed)'));
        await page.evaluate(()=>document.documentElement.dataset.laolaoBrowserWorkspace='1');
        await check();
        await toggle.evaluate(button=>button.click());
        await page.waitForFunction(()=>document.querySelector('.chat-workspace-rail--collapsed'));
        await check();
        const url=server.origin+'/browser-fixture';
        const link=page.getByRole('link',{name:'隔离浏览器链接',exact:true});
        await link.evaluate(el=>el.click());
        assert.deepEqual(await page.evaluate(()=>window.__browserFixtureCalls),[{action:'open'},{action:'open',url}]);
        await page.evaluate(()=>{
          delete window.webkit;
          document.documentElement.dataset.pinkiePlatform='windows';
          window.__browserFixtureCalls=[];
          Object.defineProperty(window,'pywebview',{configurable:true,value:{api:{browser_workspace:message=>window.__browserFixtureCalls.push(message)}}});
        });
        await launcher.evaluate(button=>button.click());
        await link.evaluate(el=>el.click());
        assert.deepEqual(await page.evaluate(()=>window.__browserFixtureCalls),[{action:'open',url:''},{action:'open',url}]);
      }
      assert.deepEqual(pageErrors,[]);assert.deepEqual(failedRequests,[]);
    } finally {await context.close();}
  }
  const mac=read('installer/macos/apply-theme.sh');
  assert.match(mac,/laolaoBrowserWorkspace/);
});

test('browser width remains bounded through full-screen, drag and ordinary-window sizes', {skip: process.platform !== 'darwin'}, () => {
  const source = read('desktop/macos/pinkie/Sources/LauncherViews.swift');
  const start = source.indexOf('enum BrowserWorkspaceGeometry {');
  const end = source.indexOf('final class MaterialDownloadContext', start);
  const edges = source.slice(source.indexOf('struct BrowserResizeEdges: OptionSet {'), source.indexOf('final class BrowserPanelResizeHandle'));
  const dock = source.slice(source.indexOf('enum BrowserDockEdge:'), start);
  assert.ok(start >= 0 && end > start);
  const result = spawnSync('xcrun', ['swift', '-'], {encoding: 'utf8', input: `import AppKit\n${edges}\n${dock}\n${source.slice(start, end)}
    for size: CGFloat in [860, 1180, 1440, 1920, 2560, 4036] {
      for ratio: CGFloat in [0.15, 0.44, 0.7, 0.85, 1.0] {
        let browser = BrowserWorkspaceGeometry.browserWidth(totalWidth: size, fraction: ratio)
        precondition(browser >= 360)
        precondition(size - browser >= 430)
      }
    }
    let full = BrowserWorkspaceGeometry.browserWidth(totalWidth: 4036, fraction: 0.7)
    let ordinary = BrowserWorkspaceGeometry.browserWidth(totalWidth: 860, fraction: 0.7)
    precondition(full > ordinary)
    precondition(ordinary <= 430)
    precondition(BrowserWorkspaceGeometry.browserWidth(totalWidth: 0, fraction: 0.44) == 0)
    precondition(BrowserWorkspaceGeometry.browserWidth(totalWidth: .nan, fraction: 0.44) == 0)
    precondition(BrowserWorkspaceGeometry.browserWidth(totalWidth: 860, fraction: .nan).isFinite)
    let bounds = NSRect(x: 0, y: 0, width: 860, height: 600)
    let fitted = BrowserWorkspaceGeometry.floatingFrame(in: bounds, proposed: NSRect(x: -500, y: 4000, width: 2000, height: 2000))
    precondition(bounds.contains(fitted))
    for edges in BrowserResizeEdges.allHandles {
      let resized = BrowserWorkspaceGeometry.resizedFloatingFrame(in: bounds, frame: fitted, edges: edges, delta: NSPoint(x: -3000, y: 3000))
      precondition(bounds.contains(resized))
      precondition(resized.width >= 360 && resized.height >= 260)
    }
  `});
  assert.equal(result.status, 0, result.stderr);
});

test('edge-docked reveal exposes exactly half and collapsed exposes none', {skip: process.platform !== 'darwin'}, () => {
  const source = read('desktop/macos/pinkie/Sources/LauncherViews.swift');
  const geoStart = source.indexOf('enum BrowserWorkspaceGeometry {');
  const geoEnd = source.indexOf('final class MaterialDownloadContext', geoStart);
  const edges = source.slice(source.indexOf('struct BrowserResizeEdges: OptionSet {'), source.indexOf('final class BrowserPanelResizeHandle'));
  const dock = 'enum BrowserDockEdge: String { case top, bottom, right }\n';
  assert.ok(geoStart >= 0 && geoEnd > geoStart);

  // `swift -` treats input as top-level code, so no @main here.
  const result = spawnSync('xcrun', ['swift', '-'], {encoding: 'utf8', input: `import AppKit\n${edges}\n${dock}\n${source.slice(geoStart, geoEnd)}
    do {
        let bounds = NSRect(x: 0, y: 0, width: 1624, height: 900)
        let samples = [
          NSRect(x: 700, y: 200, width: 640, height: 520),
          NSRect(x: 984, y: 200, width: 640, height: 520),
          NSRect(x: 300, y: 380, width: 640, height: 520),
          NSRect(x: 300, y: 0, width: 640, height: 520),
        ]
        func visible(_ r: NSRect, _ edge: BrowserDockEdge) -> CGFloat {
          switch edge {
          case .right:  return bounds.maxX - r.minX
          case .top:    return bounds.maxY - r.minY
          case .bottom: return r.maxY - bounds.minY
          }
        }
        for edge in [BrowserDockEdge.right, .top, .bottom] {
          for (i, floating) in samples.enumerated() {
            let hidden = BrowserWorkspaceGeometry.edgeDockedFrame(in: bounds, frame: floating, edge: edge, revealed: false)
            let shown  = BrowserWorkspaceGeometry.edgeDockedFrame(in: bounds, frame: floating, edge: edge, revealed: true)
            let span: (NSRect) -> CGFloat = { edge == .right ? $0.width : $0.height }
            let h = min(max(visible(hidden, edge), 0), span(hidden))
            let s = min(max(visible(shown, edge), 0), span(shown))
            precondition(h == 0, "collapsed must be fully outside (\(edge) sample \\(i))")
            // Half the panel, not all of it: a reveal that shows everything would
            // mean the tab silently un-docked the browser.
            precondition(abs(s - span(shown) / 2) < 0.01, "reveal must be half (\(edge) sample \\(i))")
          }
        }
    }
  `});
  assert.equal(result.status, 0, result.stderr);
});

test('the sidebar globe, link clicks and accelerator share the floating desk on both desktops', () => {
  const mac = readLauncher();
  const win = read('app/windows_bridge_scripts.py');
  const manager = read('app/inapp_browser.py');
  // Both native bridge payloads are exercised in the real-page test above.
  assert.match(mac, /openBrowserWorkspace\(url: requestedURL\)/);
  assert.match(mac, /func openBrowserWorkspace\(url: URL\?\) \{\s*if let url \{ browserDesk.openLink\(url\) \}\s*else \{ browserDesk.show\(\) \}/);
  assert.match(mac, /func viewBrowserTasks\(_ sender: Any\?\) \{ browserDesk.show\(\) \}/);
  assert.doesNotMatch(mac, /打开浏览器工作区|openBrowserWorkspaceFromMenu/);
  assert.doesNotMatch(read('desktop/macos/pinkie/Sources/BrowserDesk.swift'), /DeskBadge/);
  assert.match(win, /const show = \(\) => call\('browser_workspace', \{action:'open'\}\)/);
  assert.match(win, /event\.code === 'KeyB'[\s\S]{0,90}show\(\)/);
  assert.doesNotMatch(win, /deskCount|badge\.onclick/);
  assert.match(manager, /target=current\.open_url/);
  assert.match(manager, /def open_url\([\s\S]{0,250}self\.request\(\{"action": "deskShow", "url": url\}\)/);
});
