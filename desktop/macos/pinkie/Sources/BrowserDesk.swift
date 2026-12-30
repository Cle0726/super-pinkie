import AppKit
import WebKit

typealias DeskData = [String: Any]
typealias DeskReply = (DeskData) -> Void

// One process per launcher. Use pipes, never a debugging port or a user's Chrome profile.
// All tab state and completion callbacks are confined to the main queue.
final class BrowserChromium {
    private var process: Process?
    private var writer: FileHandle?
    private let writes = DispatchQueue(label: "pinkie.browser.write")
    private var callbacks: [String: DeskReply] = [:]
    private let disconnected: DeskData = ["ok":false, "reason":"Chromium 已断开，请重新观察或打开网页。", "mayHaveExecuted":true]
    private func start() throws {
        if process != nil { return }
        guard let node = BundledRuntime.nodeURL, let root = BundledRuntime.resourceRoot,
              let runtime = BundledRuntime.runtimeRoot else { throw BrowserControlPolicy.error("没有找到内置运行环境。") }
        let task = Process(), input = Pipe(), output = Pipe()
        task.executableURL = node
        task.arguments = [root.appendingPathComponent("desktop/macos/pinkie/Sources/BrowserChromium.mjs").path, runtime.path]
        task.environment = ["HOME":NSHomeDirectory(), "PATH":"/usr/bin:/bin:/usr/sbin:/sbin", "TMPDIR":NSTemporaryDirectory()]
        task.standardInput = input
        task.standardOutput = output
        task.standardError = FileHandle.nullDevice
        try task.run()
        process = task
        writer = input.fileHandleForWriting
        _ = fcntl(input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
        let stream = output.fileHandleForReading
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var bytes = Data()
            while true {
                let chunk = stream.availableData
                if chunk.isEmpty { break }
                bytes.append(chunk)
                if bytes.count > 8_388_608 { break }
                while let i = bytes.firstIndex(of: 10) {
                    let line = bytes.prefix(upTo: i)
                    bytes.removeSubrange(...i)
                    guard let reply = try? JSONSerialization.jsonObject(with: line) as? DeskData,
                          let id = reply["id"] as? String else { continue }
                    DispatchQueue.main.async { [weak self] in self?.callbacks.removeValue(forKey:id)?(reply) }
                }
            }
            DispatchQueue.main.async { [weak self] in if self?.process === task { self?.stop() } }
        }
    }

    func send(_ body: DeskData, done: @escaping DeskReply = { _ in }) {
        let id = UUID().uuidString
        var message = body
        message["id"] = id
        if process == nil && ["close","cancel","abort","preview","human"].contains(body["action"] as? String ?? "") { done(disconnected); return }
        do {
            try start()
            guard let writer else { done(disconnected); return }
            var data = try JSONSerialization.data(withJSONObject:message)
            data.append(10)
            callbacks[id] = done
            let line = data
            writes.async {
                do { try writer.write(contentsOf:line) }
                catch { DispatchQueue.main.async { [weak self] in
                    if let self { self.callbacks.removeValue(forKey:id)?(self.disconnected) }
                } }
            }
            let action = body["action"] as? String ?? ""
            let timeout = BrowserControlPolicy.timeout(for:action, requestedMilliseconds:(body["timeoutMs"] as? NSNumber)?.doubleValue)
            DispatchQueue.main.asyncAfter(deadline:.now() + timeout + 0.2) { [weak self] in
                guard let self, let callback = self.callbacks.removeValue(forKey:id) else { return }
                if !["close","cancel","abort","preview","human"].contains(action), let tab = body["tabId"] {
                    self.send(["action":"abort","tabId":tab])
                }
                callback(["ok":false,"reason":"Chromium 超时，操作已停止，请重新观察。","mayHaveExecuted":true])
            }
        } catch { done(disconnected) }
    }
    func stop() {
        let pending = callbacks
        callbacks.removeAll()
        if let writer { writes.async { try? writer.close() } }
        writer = nil
        process = nil
        for callback in pending.values { callback(disconnected) }
    }
}

// A WKWebView needs a desktop-sized host for layout, not an ordered window.
// AppKit can move an off-screen window back onto a display after a Space or
// monitor change. Keep it out of the window list, including during reparenting.
final class DeskHostPanel: NSPanel {
    static func parked(size: NSSize) -> DeskHostPanel {
        let panel = DeskHostPanel(contentRect: NSRect(origin: .zero, size: size),
                                  styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isReleasedWhenClosed = false
        panel.isRestorable = false
        panel.ignoresMouseEvents = true
        panel.isExcludedFromWindowsMenu = true
        panel.collectionBehavior = [.transient, .ignoresCycle]
        panel.hasShadow = false
        panel.alphaValue = 0
        panel.orderOut(nil)
        return panel
    }

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

// A tab never uses the chat window, the chat WKWebView, or the visible workspace.
final class BrowserTask: NSObject, WKNavigationDelegate, WKUIDelegate {
    let id = UUID().uuidString.lowercased()
    let owner: String, mode: String, engine: String
    let control = BrowserControlController()
    private(set) var web: WKWebView?
    private var window: NSWindow?
    var busy: String?
    var paused = false, manual = false, stopped = false, interrupted = false
    // The panel accepts local input in either build. Only an exclusive takeover blocks the task.
    var sharedInput = false
    var exclusive: Bool { manual && !sharedInput }
    // Closing an exclusive panel leaves it paused. Shared input must neither
    // create a pause nor cancel an explicit pause on entry, return or close.
    func panelPause(_ requested:Bool) -> Bool { sharedInput ? paused : requested }
    var blockedReason: String? {
        if exclusive { return "本人正在操作此页，请等「交还」后重新观察。" }
        if paused { return "此页已暂停，请在网页小窗点「继续」后重新观察。" }
        return nil
    }
    var lastURL = "", title = "", safeRestore: String?, failedTarget: String?
    var history = [String]()
    var state = "等待操作"
    var changed: () -> Void = {}
    var info: DeskData {
        ["tabId":id,"engine":engine,"title":failedTarget == nil ? web?.title ?? title : "页面没有加载成功",
         "url":failedTarget ?? lastURL,"loadFailed":failedTarget != nil,"paused":paused,
         "manual":exclusive,"sharedInput":manual && sharedInput,"background":true,"busy":busy != nil]
    }
    init(owner: String, mode: String, engine: String, host: AppDelegate) {
        self.owner = owner
        self.mode = mode
        self.engine = engine
        super.init()
        guard engine == "webkit" else { return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.setURLSchemeHandler(host.materialPreview, forURLScheme:"clekk-material")
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let size = NSSize(width:1100,height:740)
        let browser = WKWebView(frame:NSRect(origin:.zero,size:size),configuration:config)
        web = browser
        browser.navigationDelegate = self
        browser.uiDelegate = self
        window = DeskHostPanel.parked(size: size)
        park()
        control.webView = { [weak self] in self?.web }
        control.openWorkspace = { [weak self] _ in self?.web }
        control.isOpen = { [weak self] in self?.web != nil }
        control.registerFilePreview = { [weak host] path in host?.browserControl.registerFilePreview(path) ?? ["ok":false] }
    }
    func park() {
        guard let window, let web else { return }
        window.orderOut(nil)
        web.removeFromSuperview()
        web.autoresizingMask = [.width,.height]
        web.frame = NSRect(x:0,y:0,width:1100,height:740)
        window.contentView = web
    }
    func dispose() {
        stopped = true
        control.stopTask()
        web?.stopLoading()
        web?.navigationDelegate = nil
        web?.uiDelegate = nil
        web?.removeFromSuperview()
        window?.orderOut(nil)
        window = nil
        web = nil
    }
    func record(_ text:String) {
        state = text
        let site = URL(string:lastURL)?.host ?? ""
        history.append(DateFormatter.localizedString(from:Date(),dateStyle:.none,timeStyle:.medium) + "  " + text + "  " + site)
        if history.count > 60 { history.removeFirst() }
        changed()
    }
    func webView(_ webView:WKWebView,didStartProvisionalNavigation navigation:WKNavigation!) { control.didStart(navigation) }
    func webView(_ webView:WKWebView,didCommit navigation:WKNavigation!) {
        if let url = webView.url, ["http","https"].contains(url.scheme) { lastURL = url.absoluteString }
        control.didCommit(navigation)
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) { control.didFinish(navigation); changed() }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) { control.didFinish(navigation,error:error) }
    func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error) { control.didFinish(navigation,error:error) }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
        control.stopTask()
        interrupted = true
        record("网页进程中断")
    }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        let scheme = action.request.url?.scheme?.lowercased() ?? ""
        let allowed = ["http","https","about","clekk-material"].contains(scheme) ||
            (scheme == "file" && (try? BrowserControlPolicy.validatedURL(action.request.url?.absoluteString ?? "",access:MaterialPreviewFileAccess())) != nil)
        if allowed && action.targetFrame == nil { webView.load(action.request) }
        decisionHandler(allowed && action.targetFrame != nil ? .allow : .cancel)
    }
    func webView(_ webView:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(Bool)->Void) {
        guard manual, let panel = webView.window else {
            completionHandler(false)
            control.stopTask()
            record("需要接管确认")
            return
        }
        let alert = NSAlert()
        alert.messageText = frame.request.url?.host ?? "网页"
        alert.informativeText = String(message.prefix(500))
        alert.addButton(withTitle:"取消")
        alert.addButton(withTitle:"确认")
        alert.beginSheetModal(for:panel) { completionHandler($0 == .alertSecondButtonReturn) }
    }
}

final class BrowserDesk {
    private weak var host: AppDelegate?
    private(set) var tabs = [BrowserTask]()
    private var active = [String:String]()
    private lazy var panel = BrowserPanel(desk:self)
    let chromium = BrowserChromium()
    private let sharedInput: Bool
    init(host:AppDelegate, sharedInput:Bool = !SettingsGuardNative.isReleaseBuild() && SettingsGuardNative.bundleIdentity()?.channel == "dev") {
        self.host = host
        self.sharedInput = sharedInput
    }
    func show() { panel.show() }
    func followFullScreen(_ owner: NSWindow?) { panel.followFullScreen(owner) }
    func hideWorkTab() { panel.hideWorkTab() }
    private func refresh() { panel.refresh() }

    // Native user pages are not gateway sessions. In particular, the connector must
    // never take an unrelated ChatGPT tab, or operate on a tab during takeover.
    private func personalTab(_ mode:String) -> BrowserTask? {
        guard let host else { return nil }
        guard tabs.count < 12 else {
            show()
            let alert = NSAlert()
            alert.messageText = "已有 12 个网页，请先关闭不用的标签页。"
            alert.runModal()
            return nil
        }
        let tab = BrowserTask(owner:"local-user",mode:mode,engine:"webkit",host:host)
        tab.changed = { [weak self] in self?.refresh() }
        tabs.append(tab)
        return tab
    }
    var collaborationView:WKWebView? {
        tabs.first { $0.owner == "local-user" && $0.mode == "connector" && !$0.manual && !$0.paused }?.web
    }
    func openLink(_ url:URL, connector:Bool = false) {
        guard let host, let safe = try? BrowserControlPolicy.validatedURL(url.absoluteString, access:host.materialPreviewAccess) else { return }
        let mode = connector ? "connector" : "personal"
        let existing = tabs.last { $0.owner == "local-user" && $0.mode == mode && (connector || $0.web?.url == safe) }
        guard let tab = existing ?? personalTab(mode) else { return }
        if existing == nil || (connector && !tab.manual && !tab.paused) {
            tab.lastURL = safe.absoluteString
            if safe.isFileURL { tab.web?.loadFileURL(safe, allowingReadAccessTo:safe) }
            else { tab.web?.load(URLRequest(url:safe)) }
        }
        panel.show(selecting:tab)
    }

    func openFile(_ path:String, completion:@escaping DeskReply) {
        guard let tab = personalTab("personal") else {
            completion(["ok":false,"reason":"无法再打开预览页。"])
            return
        }
        tab.control.handle(["action":"show_file","path":path], userInitiated:true) { [weak self, weak tab] result in
            if let tab, !tab.stopped {
                if result["ok"] as? Bool == true { self?.panel.show(selecting:tab) }
                else { self?.remove(tab) }
            }
            completion(result)
        }
    }

    func openAddress(_ text:String) {
        guard let url = host?.browserURL(from:text), ["http","https"].contains(url.scheme?.lowercased() ?? "") else { return }
        openLink(url)
    }
    func stop() {
        for tab in tabs { tab.dispose() }
        tabs.removeAll()
        active.removeAll()
        chromium.stop()
        refresh()
    }
    func remove(_ tab:BrowserTask) {
        panel.detachIfEditing(tab)
        tabs.removeAll { $0 === tab }
        if active[tab.owner] == tab.id { active[tab.owner] = tabs.last { $0.owner == tab.owner }?.id }
        tab.dispose()
        if tab.engine == "chromium" { chromium.send(["action":"close","tabId":tab.id]) }
        refresh()
    }
    func pause(_ tab:BrowserTask, _ paused:Bool) {
        tab.paused = paused
        if paused {
            let running = tab.busy != nil
            tab.control.stopTask()
            if running && tab.engine == "chromium" { chromium.send(["action":"cancel","tabId":tab.id]) }
        }
        tab.record(paused ? "已暂停" : "已交还")
    }
    private static let names = ["download":"下载","upload":"上传","open":"打开网页","type":"填写","click":"点击","press":"按键","read":"阅读","snapshot":"观察",
        "screenshot":"截图","select":"选择","scroll":"滚动","wait":"等待","drag":"拖动","hover":"悬停","locate":"定位",
        "back":"后退","forward":"前进","reload":"刷新","show_file":"预览文件","move":"移动","set_slider":"滑杆","status":"检查状态"]
    func route(_ body:DeskData, completion:@escaping DeskReply) -> Bool {
        precondition(Thread.isMainThread)
        let id = body["id"] as? String ?? UUID().uuidString
        var action = body["action"] as? String ?? ""
        func success(_ fields:DeskData) { completion(["ok":true,"id":id,"result":fields]) }
        func fail(_ reason:String) { completion(["ok":false,"id":id,"reason":reason]) }
        if action == "cancel", let target = body["requestId"] as? String, let tab = tabs.first(where:{$0.busy == target}) {
            if tab.engine == "chromium" { chromium.send(["action":"cancel","tabId":tab.id]) }
            else { tab.control.stopTask() }
            success(["cancelled":true]); return true
        }
        guard let owner = body["deskOwner"] as? String, !owner.isEmpty else { return false }
        guard owner != "local-user" else { fail("仅限本人操作。"); return true }
        guard let host else { fail("网页服务已停止。"); return true }
        let mine = tabs.filter { $0.owner == owner }
        let op = action == "tab" ? body["op"] as? String ?? "list" : ""
        if op == "list" || action == "status" && body["tabId"] == nil {
            let current = mine.first { $0.id == active[owner] }
            var state:DeskData = ["tabs":mine.map(\.info), "activeTabId":active[owner] ?? ""]
            if action == "status" {
                state["open"] = current != nil
                if let current { state.merge(current.info) { _,v in v } }
            }
            success(state)
            return true
        }
        let explicit = body["tabId"] as? String
        var choice = mine.first { $0.id == (explicit ?? active[owner]) }
        if explicit != nil && choice == nil { fail("当前会话没有这个标签页，请先 tab list。"); return true }
        if op == "switch", let tab = choice { active[owner] = tab.id; success(tab.info); return true }
        func blocked(_ tab:BrowserTask, _ reason:String) {
            completion(["ok":false,"id":id,"reason":reason,
                        "result":["tabId":tab.id,"manual":tab.exclusive,"paused":tab.paused]])
        }
        if op != "new", let tab = choice, let reason = tab.blockedReason {
            if action == "status" { success(tab.info.merging(["open":true]) { _,v in v }) }
            else { blocked(tab,reason) }
            return true
        }
        if op == "close" || action == "close" {
            if let tab = choice { remove(tab) }
            success(["open":false]); return true
        }
        var request = body
        for key in ["token","deskOwner","deskMode","operation","event"] { request.removeValue(forKey:key) }
        request["focus"] = false
        request["deskGuard"] = true
        request["id"] = id
        if op == "new" { choice = nil; action = "open"; request["action"] = action }
        if action == "open" || action == "show_file" {
            var engine = body["engine"] as? String ?? "auto"
            if engine == "auto" { engine = choice?.engine ?? "webkit" }
            if action == "show_file" { engine = "webkit" }
            else if op != "new" || body["url"] != nil {
                do {
                    let url = try BrowserControlPolicy.validatedURL(body["url"] as? String ?? "",access:host.materialPreviewAccess)
                    if url.isFileURL { engine = "webkit" }
                    request["url"] = url.absoluteString
                } catch { fail(error.localizedDescription); return true }
            }
            guard ["webkit","chromium"].contains(engine) else { fail("未知浏览器引擎。"); return true }
            if choice?.engine != engine {
                guard explicit == nil || op == "new" else { fail("不能更改指定标签的引擎，请新建标签。"); return true }
                guard tabs.count < 12 else { fail("已有 12 个后台网页，请先关闭不用的标签页。"); return true }
                let tab = BrowserTask(owner:owner,mode:body["deskMode"] as? String ?? "task",engine:engine,host:host)
                tab.sharedInput = sharedInput
                tab.changed = { [weak self] in self?.refresh() }
                tabs.append(tab)
                active[owner] = tab.id
                choice = tab
                refresh()
                if op == "new" && body["url"] == nil {
                    if tab.engine == "webkit" { success(tab.info); return true }
                    request["action"] = "blank"
                }
            }
        }
        guard let tab = choice else {
            if action == "status" { success(["open":false,"background":true]) }
            else { fail("请先用 open 打开当前会话的后台网页。") }
            return true
        }
        guard let label = Self.names[action] else { fail("后台网页不支持此操作。"); return true }
        guard tab.busy == nil else { fail("这个网页还有操作正在进行。"); return true }
        if let target = tab.failedTarget {
            // A failed navigation may leave the previous page alive. Do not
            // allow the next click or form fill to land on that stale page.
            if action == "status" { success(tab.info.merging(["open":true]) { _,v in v }); return true }
            if action == "reload" { action = "open"; request["action"] = "open"; request["url"] = target }
            if action != "open" && action != "show_file" {
                fail("上一次网页没有加载成功，请检查目标后用 reload 或 open 重试。")
                return true
            }
        }
        tab.busy = id
        tab.state = "正在" + label
        request["tabId"] = tab.id
        refresh()
        let canRestore = ["read","snapshot","locate","status","screenshot"].contains(action)
        if BrowserControlPolicy.writes.contains(action) { tab.safeRestore = nil }
        let finish:DeskReply = { [weak self] response in
            guard tab.busy == id else { return }
            tab.busy = nil
            var reply = response
            reply["id"] = id
            if action == "open" || action == "show_file" {
                tab.failedTarget = response["ok"] as? Bool == true ? nil : request["url"] as? String
            }
            if tab.stopped { fail("任务已停止，请重新观察。"); return }
            if let reason = tab.blockedReason {
                blocked(tab,reason)
                self?.refresh()
                return
            }
            if var result = response["result"] as? DeskData, response["ok"] as? Bool == true {
                if let url = result["url"] as? String, !url.isEmpty { tab.lastURL = url }
                if let page = result["page"] as? DeskData, let url = page["url"] as? String { tab.lastURL = url }
                if let title = result["title"] as? String { tab.title = title }
                if action == "open" || action == "show_file" { tab.interrupted = false }
                if action == "open", let target = request["url"] as? String, target.hasPrefix("http") {
                    tab.safeRestore = target
                }
                result.merge(tab.info) { current,_ in current }
                reply["result"] = result
                tab.record(label + "完成")
            } else { tab.record((response["reason"] as? String)?.contains("接管") == true ? "需要接管确认" : label + "未完成") }
            if let target = tab.failedTarget, reply["ok"] as? Bool != true {
                reply["result"] = ["tabId":tab.id,"engine":tab.engine,"loadFailed":true,"url":target]
            }
            completion(reply)
        }
        let run: (DeskData,@escaping DeskReply) -> Void = { [weak self] fields, callback in
            if tab.engine == "chromium" { self?.chromium.send(fields,done:callback) }
            else { tab.control.handle(fields,completion:callback) }
        }
        // Recovery only reopens a clean GET. Never retry a click, fill, or other side effect.
        let recover:DeskReply = { response in
            let problem = response["reason"] as? String ?? ""
            if canRestore, !tab.paused, !tab.stopped, let url = tab.safeRestore,
               tab.interrupted || problem.contains("断开") {
                tab.interrupted = false
                run(["id":id,"action":"open","tabId":tab.id,"url":url,"deskGuard":true,"timeoutMs":9000]) { restored in
                    if restored["ok"] as? Bool == true && !tab.stopped && !tab.paused { run(request,finish) }
                    else { finish(restored) }
                }
            } else { finish(response) }
        }
        if tab.interrupted && canRestore { recover(["ok":false,"reason":"网页进程已中断，请重新打开。"]) }
        else { run(request,recover) }
        return true
    }
}
