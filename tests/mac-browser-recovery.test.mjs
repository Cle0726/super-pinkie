import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {AppBrowserServers,createAppBrowserTool,requestAppBrowser} from '../services/mode-architecture/app-browser.mjs';

const file = fileURLToPath(import.meta.url);
const source = path.resolve(path.dirname(file), '../desktop/macos/pinkie/Sources');

// Launch the actual WebKit delegate without running LauncherMain or starting any
// App services. Only the Node child gets this host's private socket and token.
const host = `
import AppKit
import WebKit
@main struct BrowserFixture {
    @MainActor static func main() throws {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        // Exercise actual key-window routing. A focused text view alone can
        // still report a caret when a nonactivating panel owns the keyboard.
        DispatchQueue.main.async {
            let rect = NSRect(x:-9000,y:-9000,width:400,height:200)
            let chat = NSPanel(contentRect:rect,styleMask:[.titled,.nonactivatingPanel],
                               backing:.buffered,defer:false)
            let draft = NSTextView(frame:rect)
            chat.contentView = draft
            chat.makeKeyAndOrderFront(nil)
            precondition(chat.makeFirstResponder(draft))
            draft.string = "交还后接着写"
            draft.setSelectedRange(NSRange(location:2,length:2))
            let card = DeskCardWindow(contentRect:rect,styleMask:[.borderless,.nonactivatingPanel,.resizable],
                                      backing:.buffered,defer:false)
            card.orderFront(nil)
            precondition(app.keyWindow === chat && !card.canBecomeKey)
            card.beginTakeover()
            precondition(app.keyWindow === card)
            card.endTakeover(closing:false)
            precondition(app.keyWindow === chat && !card.canBecomeKey && card.isVisible)
            precondition(chat.firstResponder === draft && draft.string == "交还后接着写")
            precondition(draft.selectedRange() == NSRange(location:2,length:2))
            card.orderOut(nil)
            chat.orderOut(nil)
        }
        let delegate = AppDelegate()
        // Use actual WKWebViews, without navigating to a provider or a real profile.
        let workerDesk = BrowserDesk(host:delegate)
        let store = WKWebsiteDataStore.default()
        precondition(store.isPersistent)
        for provider in ["chatgpt","gemini","doubao","deepseek"] {
            let lease = UUID().uuidString
            func worker(_ op:String, _ id:String) -> DeskData {
                var response:DeskData = [:]
                workerDesk.webCollab(["provider":provider,"lease":id,"operation":op],agent:true,
                    navigate:{ web, url in
                        precondition(url.absoluteString == BrowserDesk.webHomes[provider])
                        precondition(web.configuration.websiteDataStore === store)
                        precondition(web.window?.isVisible == false)
                    }) { response = $0 }
                return response
            }
            precondition(worker("open",lease)["opened"] as? Bool == true)
            let task = workerDesk.collabTask!
            precondition(workerDesk.tabs.isEmpty && !app.windows.contains { $0.isVisible })
            let stale = UUID().uuidString
            precondition(worker("open",stale)["error"] != nil)
            precondition(worker("snapshot",stale)["error"] != nil)
            _ = worker("release",stale)
            precondition(workerDesk.collabTask === task && task.web != nil)
            _ = worker("release",lease)
            precondition(workerDesk.collabTask == nil && task.web == nil && task.stopped)
        }
        for shared in [false, true] {
            let browser = BrowserDesk(host:delegate, sharedInput:shared)
            func call(_ action:String) -> DeskData {
                var response:DeskData = [:]
                var body:DeskData = ["action":action,"deskOwner":"fixture","sharedInput":!shared]
                if action == "tab" { body["op"] = "new" }
                precondition(browser.route(body) { response = $0 })
                return response
            }
            precondition(call("tab")["ok"] as? Bool == true)
            let tab = browser.tabs[0]
            func edit(_ enabled:Bool, closing:Bool = false) {
                tab.manual = enabled
                browser.pause(tab,tab.panelPause(enabled || closing))
            }
            edit(true)
            let state = (call("status")["result"] as! DeskData)
            precondition(state["manual"] as? Bool == !shared && state["paused"] as? Bool == !shared)
            if !shared {
                let blocked = call("reload")
                precondition((blocked["result"] as! DeskData)["manual"] as? Bool == true)
            }
            edit(false,closing:true)
            precondition(!tab.manual && tab.paused == !shared)
            browser.pause(tab,true)
            if shared {
                edit(true)
                edit(false,closing:true)
            }
            let paused = call("reload")
            let result = paused["result"] as! DeskData
            precondition(result["manual"] as? Bool == false && result["paused"] as? Bool == true)
            precondition(!(paused["reason"] as! String).contains("接管"))
            browser.pause(tab,false)
            edit(true)
            if !shared { edit(false) }
            precondition(call("close")["ok"] as? Bool == true)
            browser.stop()
        }
        // The sidebar and menu must reopen the same desk even before any agent task.
        delegate.openBrowserWorkspace(url:nil)
        let desk = app.windows.compactMap { $0 as? DeskCardWindow }.first { $0.isVisible }!
        precondition(delegate.browserPanel == nil)
        desk.close()
        delegate.viewBrowserTasks(nil)
        precondition(desk.isVisible && delegate.browserPanel == nil)
        delegate.openBrowserWorkspace(url:URL(string:"http://127.0.0.1:1/test")!)
        let count = delegate.browserDesk.tabs.count
        let tab = delegate.browserDesk.tabs.first!
        let parked = tab.web!.window!
        // Recreate the frame move that a display/Space change can impose.
        // The WebKit host must stay absent even at a valid desktop position.
        precondition(!parked.isVisible && parked.alphaValue == 0, "parked browser was ordered in")
        parked.setFrameOrigin(NSPoint(x: 30, y: 30))
        precondition(!parked.isVisible && !parked.canBecomeKey && !parked.canBecomeMain)
        precondition(desk.level == .floating && !desk.hidesOnDeactivate)
        let taller = desk.delegate!.windowWillResize!(desk, to: NSSize(width: desk.frame.width, height: 620))
        precondition(taller.width == desk.frame.width && taller.height == 620, "vertical resize must not lock height to width")
        // Exercise the real delegate callbacks without switching the CI desktop's Space.
        let owner = LauncherWindow(contentRect:NSRect(x:50,y:50,width:800,height:520),
                                   styleMask:[.borderless,.resizable],backing:.buffered,defer:false)
        delegate.window = owner
        owner.orderFront(nil)
        let note = Notification(name:NSWindow.didEnterFullScreenNotification,object:owner)
        delegate.windowWillEnterFullScreen(note)
        precondition(desk.parent === owner && parked.parent == nil)
        delegate.windowDidEnterFullScreen(note)
        precondition(desk.isVisible && desk.parent === owner)
        precondition(!desk.collectionBehavior.contains(.canJoinAllSpaces))
        desk.close()
        precondition(!desk.isVisible && desk.parent == nil)
        delegate.viewBrowserTasks(nil)
        precondition(desk.isVisible && desk.parent === owner)
        delegate.windowWillExitFullScreen(note)
        delegate.windowDidExitFullScreen(note)
        precondition(desk.isVisible && desk.parent == nil && !parked.isVisible)
        delegate.windowWillEnterFullScreen(note)
        delegate.windowDidFailToEnterFullScreen(owner)
        precondition(desk.parent == nil)
        desk.close()
        delegate.windowWillEnterFullScreen(note)
        delegate.windowDidEnterFullScreen(note)
        delegate.windowDidExitFullScreen(note)
        precondition(!desk.isVisible && desk.parent == nil && !parked.isVisible)
        delegate.window = nil
        owner.orderOut(nil)
        delegate.viewBrowserTasks(nil)
        func hasCloseControl(_ view: NSView) -> Bool {
            if view.isHidden || view.alphaValue == 0 { return false }
            if let button = view as? NSButton, button.toolTip == "隐藏窗口，保留网页" { return true }
            return view.subviews.contains { hasCloseControl($0) }
        }
        precondition(hasCloseControl(desk.contentView!), "preview must identify itself and offer close")
        delegate.openBrowserWorkspace(url:nil)
        precondition(count == 1 && delegate.browserDesk.tabs.count == count && desk.isVisible)
        precondition(app.windows.filter { $0 is DeskCardWindow && $0.isVisible }.count == 1)
        precondition(delegate.browserPanel == nil)
        desk.close()
        precondition(!desk.isVisible && !parked.isVisible)
        // A handoff borrows the same view. Parking it again must not make
        // either the preview or the backing panel appear.
        tab.web!.removeFromSuperview()
        desk.contentView!.addSubview(tab.web!)
        tab.park()
        precondition(tab.web!.window === parked && !parked.isVisible)
        precondition(!desk.isVisible && !parked.isVisible)
        delegate.browserDesk.stop()
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 600, height: 480), configuration: config)
        view.navigationDelegate = delegate
        delegate.browserWebView = view
        // A real marked text range, held for the entire run. AppKit should
        // never ask this window to change its first responder for page input.
        let chat = LauncherWindow(contentRect:NSRect(x:-5000,y:-5000,width:720,height:480),
                                  styleMask:.borderless, backing:.buffered, defer:false)
        let input = NSTextView(frame:NSRect(x:0,y:0,width:550,height:40))
        chat.contentView!.addSubview(input)
        delegate.window = chat
        precondition(chat.makeFirstResponder(input))
        input.string = "消息草稿"
        input.setMarkedText("nihao",selectedRange:NSRange(location:5,length:0),
                            replacementRange:NSRange(location:4,length:0))
        precondition(input.hasMarkedText())
        let draft = input.string, selected = input.selectedRange(), marked = input.markedRange()
        let frame = input.frame
        var samples = 0
        func checkInput() {
            precondition(chat.firstResponder === input && input.frame == frame)
            precondition(input.string == draft && input.selectedRange() == selected)
            precondition(input.hasMarkedText() && input.markedRange() == marked)
            samples += 1
        }
        let monitor = Timer.scheduledTimer(withTimeInterval:0.03,repeats:true) { _ in checkInput() }
        delegate.configureBrowserControl()
        var protected = false
        delegate.chatGPTControlUntil = Date().addingTimeInterval(60)
        delegate.browserControl.collaborationActive { protected = $0 }
        precondition(protected)
        delegate.chatGPTControlUntil = .distantPast
        delegate.browserControl.collaborationActive { protected = $0 }
        precondition(!protected)
        delegate.browserControl.openWorkspace = { _ in view }
        delegate.browserControl.isOpen = { true }
        let child = Process()
        child.executableURL = URL(fileURLWithPath: CommandLine.arguments[1])
        child.arguments = [CommandLine.arguments[2], "--browser-client"]
        child.environment = ["HOME": NSHomeDirectory(),
                             "PINKIE_APP_BROWSER_ENDPOINT": BrowserControlEndpoint.environmentValue()!]
        child.terminationHandler = { task in
            DispatchQueue.main.async {
                monitor.invalidate()
                checkInput()
                precondition(samples > 2)
                delegate.browserDesk.stop()
                delegate.browserEndpoint.stop()
                exit(task.terminationStatus)
            }
        }
        try child.run()
        BrowserControlEndpoint.authorizeGateway(child.processIdentifier)
        app.run()
    }
}
`;

async function runClient() {
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if(req.url==='/course') return res.writeHead(302,{Location:'/login'}).end();
    if(req.url==='/login') return res.end('<title>Sign in</title>');
    if(req.url.startsWith('/fast/')){
      res.end('<title>Lookup</title><label>Term<input id="term"></label><button onclick="note.innerText=term.value">Lookup</button><p id="note"></p>');
      return;
    }
    res.end('<title>Recovered</title><p>Loaded</p><input id="word"><button id="try" onclick="document.title=word.value">Try</button><button id="risk" onclick="document.title=42">Delete</button>');
  });
  const listen = port => new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  await listen(0);
  const {port} = server.address();
  const url = `http://127.0.0.1:${port}/retry?q=1`;
  await new Promise(resolve => server.close(resolve));
  const failed = await requestAppBrowser('open', {url});
  const detached={deskOwner:'offline',deskMode:'learning'};
  const offline=await requestAppBrowser('open',{...detached,url});
  assert.equal(offline.ok,false);
  const offlineStatus=(await requestAppBrowser('status',detached)).result;
  assert.equal(offlineStatus.url,url);
  assert.equal(offlineStatus.loadFailed,true);
  assert.match((await requestAppBrowser('click',{...detached,selector:'#try'})).reason,/加载成功/);
  assert.equal(failed.ok, false);
  assert.match(failed.reason, /页面没有加载成功/);
  // Wait for the local error HTML to finish before pressing reload.
  let snapshot;
  for (let i = 0; i < 100; ++i) {
    snapshot = await requestAppBrowser('snapshot');
    if (snapshot.result?.title === '页面没有加载成功' && snapshot.result.readyState === 'complete') break;
    await delay(50);
  }
  assert.equal(snapshot.result?.title, '页面没有加载成功', JSON.stringify(snapshot));
  const status = (await requestAppBrowser('status')).result;
  assert.equal(status.loadFailed, true, JSON.stringify(status));
  assert.equal(status.url, url);
  await listen(port);
  try {
    const recovered=await requestAppBrowser('reload',{...detached,waitUntil:'load'});
    assert.equal(recovered.ok,true,recovered.reason);
    assert.equal(recovered.result.observation.title,'Recovered');
    assert.equal(recovered.result.url,url);
    assert.equal(recovered.result.loadFailed,false);
    const shot = await requestAppBrowser('screenshot', detached);
    assert.equal(shot.ok, true, shot.reason);
    assert.ok(shot.result.width >= 1100 && shot.result.height >= 740);
    fs.rmSync(shot.result.path, {force:true});
    const retry = await requestAppBrowser('reload', {waitUntil: 'load'});
    assert.equal(retry.ok, true, retry.reason);
    assert.equal(retry.result.url, url);
    assert.equal(retry.result.observation?.title, 'Recovered', JSON.stringify(retry.result));
    assert.equal(retry.result.loadFailed, false);
    const a={deskOwner:'one',deskMode:'learning',focus:true}, b={deskOwner:'two',deskMode:'project'};
    const open=await requestAppBrowser('open',{...a,url,engine:'webkit'});
    assert.equal(open.ok,true,open.reason);
    assert.equal(open.result.background,true);
    const tabId=open.result.tabId;
    assert.equal((await requestAppBrowser('snapshot',{...b,tabId})).ok,false);
    assert.deepEqual((await requestAppBrowser('tab',{...b,op:'list'})).result.tabs,[]);
    const other=await requestAppBrowser('tab',{...a,op:'new',url});
    assert.ok(other.result.tabId && other.result.tabId!==tabId);
    const typed=await requestAppBrowser('type',{...a,tabId,selector:'#word',text:'blue'});
    assert.equal(typed.ok,true,typed.reason);
    const clicked=await requestAppBrowser('click',{...a,tabId,selector:'#try'});
    assert.equal(clicked.ok,true,clicked.reason);
    assert.equal((await requestAppBrowser('status',{...a,tabId})).result.title,'blue');
    const state=(await requestAppBrowser('status',a)).result;
    assert.equal(state.title,'Recovered');
    assert.equal(state.activeTabId,other.result.tabId);
    assert.equal(state.tabs.length,2);
    assert.ok(state.tabs.some(item=>item.tabId===tabId && item.title==='blue'));
    assert.equal((await requestAppBrowser('status',b)).result.open,false);
    const risk=await requestAppBrowser('click',{...a,tabId,selector:'#risk'});
    assert.equal(risk.ok,false);
    assert.match(risk.reason,/接管/);
    const clickNative=await requestAppBrowser('click',{...a,tabId,input:'native',selector:'#risk'});
    assert.equal(clickNative.ok,false);
    assert.match(clickNative.reason,/接管|不支持独立/);
    assert.equal((await requestAppBrowser('status',{...a,tabId})).result.title,'blue');
    assert.equal((await requestAppBrowser('tab',{...a,op:'close',tabId})).ok,true);
    assert.equal((await requestAppBrowser('tab',{...a,op:'list'})).result.tabs.length,1);
    // Keep the marked text and first-responder monitor running while two
    // independent real pages take the entire fast path, including the wait.
    const servers=new AppBrowserServers({environment:{...process.env,PINKIE_BROWSER_DESK:'1'},memoryFile:''});
    try {
      // Same sequence as resuming an unrestricted chat while a different task is open.
      const resumed=createAppBrowserTool({sessionKey:'agent:unrestricted:fixture'},{servers});
      assert.deepEqual((await resumed.execute('resume',{action:'status'})).details.tabs,[]);
      const login=await resumed.execute('login',{action:'open',url:new URL('/course',url).href,focus:true,waitUntil:'load'});
      assert.equal(login.details.background,true);
      assert.ok(login.details.tabId);
      assert.equal(login.details.url,new URL('/login',url).href);
      assert.equal((await requestAppBrowser('status')).result.url,url);
      assert.equal((await requestAppBrowser('status',a)).result.activeTabId,other.result.tabId);
      assert.equal((await resumed.execute('cross',{action:'snapshot',tabId:other.result.tabId})).isError,true);
      assert.equal((await resumed.execute('close',{action:'close',tabId:login.details.tabId})).isError,false);
      const fast=createAppBrowserTool({sessionKey:'agent:learning:fixture'},{servers});
      const reply=await fast.execute('parallel',{
        action:'fast',pages:['one','two'].map(id=>({url:new URL('/fast/'+id,url).href})),
        steps:[{action:'type',name:'Term',text:'Found'},{action:'click',name:'Lookup'},{action:'wait',text:'Found'}],
      });
      assert.equal(reply.details.ok,true,JSON.stringify(reply.details));
      assert.equal(new Set(reply.details.pages.map(page=>page.tabId)).size,2);
      assert.ok(reply.details.pages.every(page=>page.page.text.includes('Found')&&page.remembered));
    } finally { await servers.dispose(); }
  } finally {
    server.close();
    // WebKit can leave a speculative, unused TCP connection open.
    server.closeAllConnections();
  }
}

if (process.argv[2] === '--browser-client') {
  await runClient();
} else {
  test('a missing endpoint reports the gateway connection problem', () => {
    assert.throws(() => requestAppBrowser('status', {}, {environment: {}}), /网关没有收到/);
    const environment = {PINKIE_APP_BROWSER_ENDPOINT: path.join(os.tmpdir(), 'missing-browser', 'control.sock')};
    assert.throws(() => requestAppBrowser('status', {}, {environment}), /连接已失效/);
  });

  test('macOS app_browser reconnects to the original URL after a real navigation failure',
    {skip: process.platform !== 'darwin'}, t => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-wk-recovery-'));
      t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
      const launcher = path.join(tmp, 'Launcher.swift');
      const driver = path.join(tmp, 'Fixture.swift');
      const exe = path.join(tmp, 'fixture');
      fs.writeFileSync(launcher, fs.readFileSync(path.join(source, 'Launcher.swift'), 'utf8').replace('@main', ''));
      fs.writeFileSync(driver, host);
      const sources = fs.readdirSync(source).filter(f => f.endsWith('.swift') && f !== 'Launcher.swift');
      const build = spawnSync('xcrun', ['swiftc', '-parse-as-library', ...sources.map(f => path.join(source, f)),
        launcher, driver, '-o', exe], {encoding: 'utf8', timeout: 120000});
      assert.equal(build.status, 0, build.error?.message || build.stderr);
      const run = spawnSync(exe, [process.execPath, file], {encoding: 'utf8', timeout: 45000,
        env: {...process.env, HOME: tmp, CFFIXED_USER_HOME: tmp}});
      assert.equal(run.status, 0, run.error?.message || run.stderr + run.stdout);
    });
}
