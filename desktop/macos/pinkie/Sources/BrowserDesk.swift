import AppKit
import AVFoundation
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

struct SavedBrowserTab: Codable, Equatable {
    let id: String
    let url: String
    let title: String
    let mode: String
    var menuLabel: String {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let host = URL(string: url)?.host ?? url
        if name.isEmpty { return String(host.prefix(64)) }
        let short = name.count > 42 ? String(name.prefix(42)) + "…" : name
        return host.isEmpty ? short : "\(short)  ·  \(host)"
    }
}

// A tab never uses the chat window, the chat WKWebView, or the visible workspace.
final class BrowserTask: NSObject, WKNavigationDelegate, WKUIDelegate {
    let id: String
    let owner: String, mode: String, engine: String
    let control = BrowserControlController()
    private weak var hostRef: AppDelegate?
    private(set) var web: WKWebView?
    private var window: NSWindow?
    var dormant: Bool { engine == "webkit" && web == nil && !stopped }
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
        let liveTitle = web?.title ?? ""
        let shownTitle = liveTitle.isEmpty ? title : liveTitle
        let liveURL = web?.url.flatMap { ["http","https","file"].contains($0.scheme?.lowercased() ?? "") ? $0.absoluteString : nil }
        return ["tabId":id,"engine":engine,"title":failedTarget == nil ? shownTitle : "页面没有加载成功",
                "url":failedTarget ?? liveURL ?? lastURL,"loadFailed":failedTarget != nil,"paused":paused,
                "manual":exclusive,"sharedInput":manual && sharedInput,"background":true,"busy":busy != nil]
    }
    init(owner: String, mode: String, engine: String, host: AppDelegate, id: String? = nil, lazy: Bool = false) {
        self.id = (id?.isEmpty == false ? id! : UUID().uuidString.lowercased())
        self.owner = owner
        self.mode = mode
        self.engine = engine
        self.hostRef = host
        super.init()
        control.webView = { [weak self] in self?.web }
        control.openWorkspace = { [weak self] _ in self?.web }
        control.isOpen = { [weak self] in self?.web != nil }
        control.registerFilePreview = { [weak host] path in host?.browserControl.registerFilePreview(path) ?? ["ok":false] }
        guard engine == "webkit" else { return }
        if lazy {
            state = "已保存 · 点击恢复"
        } else {
            attachWebView(host: host)
        }
    }
    private func attachWebView(host: AppDelegate) {
        guard web == nil, !stopped else { return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        if #available(macOS 14.0, *), owner == "web-collab-worker" {
            // A background request still needs page layout and upload handlers.
            config.preferences.inactiveSchedulingPolicy = .none
        }
        config.setURLSchemeHandler(host.materialPreview, forURLScheme:"clekk-material")
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let size = NSSize(width:1100,height:740)
        let browser = WKWebView(frame:NSRect(origin:.zero,size:size),configuration:config)
        browser.allowsBackForwardNavigationGestures = true
        web = browser
        browser.navigationDelegate = self
        browser.uiDelegate = self
        window = DeskHostPanel.parked(size: size)
        park()
    }
    @discardableResult
    func wakeIfNeeded(load: Bool = true) -> Bool {
        guard dormant, let host = hostRef else { return false }
        attachWebView(host: host)
        state = "正在恢复"
        if load, !lastURL.isEmpty,
           let safe = try? BrowserControlPolicy.validatedURL(lastURL, access: host.materialPreviewAccess) {
            if safe.isFileURL { web?.loadFileURL(safe, allowingReadAccessTo: safe) }
            else { web?.load(URLRequest(url: safe)) }
        }
        changed()
        return true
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
        if let url = webView.url, ["http","https"].contains(url.scheme?.lowercased() ?? "") {
            lastURL = url.absoluteString
        } else if let url = webView.url, url.isFileURL,
                  let access = hostRef?.materialPreviewAccess,
                  (try? BrowserControlPolicy.validatedURL(url.absoluteString, access: access)) != nil {
            lastURL = url.absoluteString
        }
        if let t = webView.title, !t.isEmpty { title = String(t.prefix(80)) }
        control.didCommit(navigation)
        changed()
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
        if let url = webView.url, ["http","https"].contains(url.scheme?.lowercased() ?? "") {
            lastURL = url.absoluteString
        }
        if let t = webView.title, !t.isEmpty { title = String(t.prefix(80)) }
        if state == "正在恢复" { state = "等待操作" }
        control.didFinish(navigation)
        changed()
    }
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
    private(set) weak var host: AppDelegate?
    private(set) var tabs = [BrowserTask]()
    private var active = [String:String]()
    // A separate slot, never part of the panel, its previews or the user's tabs.
    private(set) var collabTask: BrowserTask?
    private let collabLogin = WebCollabLogin()
    @MainActor @discardableResult func signIn(_ service: String, autoClose: Bool = true) -> Bool {
        collabLogin.onStateChange = { [weak self] provider, label, loggedIn, closed in
            self?.host?.notifyWebCollabLogin(provider: provider, label: label, loggedIn: loggedIn, closed: closed)
        }
        return collabLogin.present(service, autoCloseIfAlreadySignedIn: autoClose)
    }
    @MainActor func ensureSignedIn(_ service: String, done: ((Bool, Bool) -> Void)? = nil) {
        Task { @MainActor [weak self] in
            guard let self else { done?(false, false); return }
            if await self.collabLogin.hasSavedSession(service) {
                done?(true, false)
            } else {
                let opened = self.signIn(service, autoClose: true)
                done?(false, opened)
            }
        }
    }
    @MainActor func clearSavedLoginMarker(_ service: String) {
        collabLogin.clearSavedMarker(service)
    }
    @MainActor func allSignedInSessions(_ done: @escaping ([String: Bool]) -> Void) {
        Task { @MainActor [weak self] in
            guard let self else { done([:]); return }
            done(await self.collabLogin.allSavedSessions())
        }
    }
    private struct SavedBrowserState: Codable {
        let version: Int
        let selectedId: String?
        let tabs: [SavedBrowserTab]
        let recentClosed: [SavedBrowserTab]
    }
    private static let allowedSavedModes: Set<String> = ["personal", "connector", "gemini", "doubao", "deepseek"]
    private static let maxRecentClosed = 12
    private static let maxPersistBytes = 65_536
    private var storageURL: URL?
    private var saveWork: DispatchWorkItem?
    private var lastSavedData: Data?
    private let persistQueue = DispatchQueue(label: "pinkie.browser.persist", qos: .utility)
    private(set) var recentClosed = [SavedBrowserTab]()
    private(set) var restoredSelectedId: String?
    private var selectedTabId: String?
    private var collabLease = ""
    private var collabExpiry: DispatchWorkItem?
    private lazy var panel = BrowserPanel(desk:self)
    let chromium = BrowserChromium()
    private let sharedInput: Bool
    init(host:AppDelegate, sharedInput:Bool = !SettingsGuardNative.isReleaseBuild() && SettingsGuardNative.bundleIdentity()?.channel == "dev") {
        self.host = host
        self.sharedInput = sharedInput
    }
    func show() { panel.show() }
    func followFullScreen(_ owner: NSWindow?) { panel.followFullScreen(owner) }
    func keepAbove(_ owner: NSWindow?) { panel.keepAbove(owner) }
    func hideWorkTab() { panel.hideWorkTab() }
    private func refresh() { panel.refresh() }
    private func handleTabChanged() {
        refresh()
        scheduleSave()
    }
    func preferredInitialTab() -> BrowserTask? {
        if let id = selectedTabId ?? restoredSelectedId,
           let match = tabs.first(where: { $0.id == id && !$0.stopped }) {
            return match
        }
        return tabs.last
    }
    func noteSelectedTab(_ id: String?) {
        guard selectedTabId != id else { return }
        selectedTabId = id
        if id != nil { restoredSelectedId = id }
        scheduleSave()
    }
    private func persistableEntry(for tab: BrowserTask) -> SavedBrowserTab? {
        guard !tab.stopped, tab.failedTarget == nil, let host else { return nil }
        let candidate: String
        if let live = tab.web?.url, ["http", "https", "file"].contains(live.scheme?.lowercased() ?? "") {
            candidate = live.absoluteString
        } else {
            candidate = tab.lastURL
        }
        guard !candidate.isEmpty, candidate.utf8.count <= 4096,
              let safe = try? BrowserControlPolicy.validatedURL(candidate, access: host.materialPreviewAccess),
              ["http", "https", "file"].contains(safe.scheme?.lowercased() ?? "") else { return nil }
        let liveTitle = tab.web?.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let rawTitle = liveTitle.isEmpty ? tab.title.trimmingCharacters(in: .whitespacesAndNewlines) : liveTitle
        let mode = tab.owner == "local-user" && Self.allowedSavedModes.contains(tab.mode) ? tab.mode : "personal"
        return SavedBrowserTab(id: tab.id, url: safe.absoluteString, title: String(rawTitle.prefix(80)), mode: mode)
    }
    func enablePersistence(at url: URL) {
        storageURL = url
        guard let host,
              let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = attrs[.size] as? Int, size > 0, size <= Self.maxPersistBytes,
              let data = try? Data(contentsOf: url),
              let decoded = try? JSONDecoder().decode(SavedBrowserState.self, from: data) else { return }
        lastSavedData = data
        var seenIds = Set(tabs.map(\.id))
        for entry in decoded.tabs {
            guard tabs.count < 12, !entry.url.isEmpty, entry.url.utf8.count <= 4096,
                  let safe = try? BrowserControlPolicy.validatedURL(entry.url, access: host.materialPreviewAccess),
                  ["http", "https", "file"].contains(safe.scheme?.lowercased() ?? "") else { continue }
            let tabId = !entry.id.isEmpty && !seenIds.contains(entry.id) ? entry.id : UUID().uuidString.lowercased()
            seenIds.insert(tabId)
            let mode = Self.allowedSavedModes.contains(entry.mode) ? entry.mode : "personal"
            let tab = BrowserTask(owner: "local-user", mode: mode, engine: "webkit", host: host, id: tabId, lazy: true)
            tab.lastURL = safe.absoluteString
            tab.title = String(entry.title.prefix(80))
            tab.changed = { [weak self] in self?.handleTabChanged() }
            tabs.append(tab)
        }
        var seenRecent = Set<String>()
        var restoredRecent = [SavedBrowserTab]()
        for entry in decoded.recentClosed {
            guard restoredRecent.count < Self.maxRecentClosed, !entry.url.isEmpty, entry.url.utf8.count <= 4096,
                  let safe = try? BrowserControlPolicy.validatedURL(entry.url, access: host.materialPreviewAccess),
                  ["http", "https", "file"].contains(safe.scheme?.lowercased() ?? ""),
                  seenRecent.insert(safe.absoluteString).inserted else { continue }
            let mode = Self.allowedSavedModes.contains(entry.mode) ? entry.mode : "personal"
            restoredRecent.append(SavedBrowserTab(id: entry.id, url: safe.absoluteString, title: String(entry.title.prefix(80)), mode: mode))
        }
        recentClosed = restoredRecent
        if let wanted = decoded.selectedId, tabs.contains(where: { $0.id == wanted }) {
            restoredSelectedId = wanted
            selectedTabId = wanted
        } else {
            restoredSelectedId = tabs.last?.id
            selectedTabId = restoredSelectedId
        }
    }
    private func encodedPersistenceData() -> Data? {
        let savedTabs = tabs.compactMap { persistableEntry(for: $0) }
        let activeId = (selectedTabId ?? restoredSelectedId).flatMap { wanted in
            savedTabs.contains(where: { $0.id == wanted }) ? wanted : nil
        } ?? savedTabs.last?.id
        let payload = SavedBrowserState(version: 1, selectedId: activeId, tabs: savedTabs, recentClosed: recentClosed)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try? encoder.encode(payload)
    }
    private static func writeState(_ data: Data, to url: URL) {
        let dir = url.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try? data.write(to: url, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }
    func scheduleSave() {
        guard storageURL != nil else { return }
        saveWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, let url = self.storageURL, let data = self.encodedPersistenceData(),
                  data != self.lastSavedData else { return }
            self.lastSavedData = data
            self.persistQueue.async { Self.writeState(data, to: url) }
        }
        saveWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35, execute: work)
    }
    func flushPersistence() {
        saveWork?.cancel()
        saveWork = nil
        guard let url = storageURL, let data = encodedPersistenceData() else { return }
        guard data != lastSavedData || !FileManager.default.fileExists(atPath: url.path) else { return }
        lastSavedData = data
        persistQueue.sync { Self.writeState(data, to: url) }
    }
    @discardableResult
    func reopenLastClosed() -> BrowserTask? {
        guard !recentClosed.isEmpty else { return nil }
        return openSavedTab(recentClosed.removeFirst())
    }
    @discardableResult
    func reopenRecent(url: String) -> BrowserTask? {
        guard let idx = recentClosed.firstIndex(where: { $0.url == url }) else { return nil }
        return openSavedTab(recentClosed.remove(at: idx))
    }
    private func openSavedTab(_ entry: SavedBrowserTab) -> BrowserTask? {
        guard let host,
              let safe = try? BrowserControlPolicy.validatedURL(entry.url, access: host.materialPreviewAccess),
              let tab = personalTab(Self.allowedSavedModes.contains(entry.mode) ? entry.mode : "personal") else {
            scheduleSave()
            refresh()
            return nil
        }
        tab.lastURL = safe.absoluteString
        tab.title = entry.title
        if safe.isFileURL { tab.web?.loadFileURL(safe, allowingReadAccessTo: safe) }
        else { tab.web?.load(URLRequest(url: safe)) }
        selectedTabId = tab.id
        restoredSelectedId = tab.id
        scheduleSave()
        panel.show(selecting: tab)
        return tab
    }
    func clearRecentClosed() {
        guard !recentClosed.isEmpty else { return }
        recentClosed.removeAll()
        scheduleSave()
        refresh()
    }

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
        tab.changed = { [weak self] in self?.handleTabChanged() }
        tabs.append(tab)
        return tab
    }
    var collaborationView:WKWebView? {
        tabs.first { $0.owner == "local-user" && $0.mode == "connector" && !$0.manual && !$0.paused }?.web
    }
    func openLink(_ url:URL, connector:Bool = false) {
        guard let host, let safe = try? BrowserControlPolicy.validatedURL(url.absoluteString, access:host.materialPreviewAccess) else { return }
        let mode = connector ? "connector" : "personal"
        let existing = tabs.last { $0.owner == "local-user" && $0.mode == mode && (connector || $0.web?.url == safe || $0.lastURL == safe.absoluteString) }
        guard let tab = existing ?? personalTab(mode) else { return }
        if existing == nil || (connector && !tab.manual && !tab.paused) {
            tab.lastURL = safe.absoluteString
            tab.wakeIfNeeded(load: false)
            if safe.isFileURL { tab.web?.loadFileURL(safe, allowingReadAccessTo:safe) }
            else { tab.web?.load(URLRequest(url:safe)) }
        } else {
            tab.wakeIfNeeded(load: true)
        }
        selectedTabId = tab.id
        restoredSelectedId = tab.id
        scheduleSave()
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

    @discardableResult
    func openAddress(_ text:String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "请输入网址或搜索词" }
        let lower = trimmed.lowercased()
        let normalized: String
        if !trimmed.contains("://") && !lower.hasPrefix("about:")
            && (lower == "localhost" || lower.hasPrefix("localhost:") || lower.hasPrefix("localhost/")
                || lower == "127.0.0.1" || lower.hasPrefix("127.0.0.1:") || lower.hasPrefix("127.0.0.1/")) {
            normalized = "http://" + trimmed
        } else {
            normalized = trimmed
        }
        guard let host, let url = host.browserURL(from: normalized),
              ["http","https"].contains(url.scheme?.lowercased() ?? ""),
              (try? BrowserControlPolicy.validatedURL(url.absoluteString, access: host.materialPreviewAccess)) != nil else {
            return "请输入有效的网址或搜索词"
        }
        openLink(url)
        return nil
    }
    func stop() {
        flushPersistence()
        releaseCollab()
        for tab in tabs { tab.dispose() }
        tabs.removeAll()
        active.removeAll()
        chromium.stop()
        refresh()
    }
    func remove(_ tab:BrowserTask) {
        if let entry = persistableEntry(for: tab) {
            recentClosed.removeAll { $0.url == entry.url }
            recentClosed.insert(entry, at: 0)
            if recentClosed.count > Self.maxRecentClosed { recentClosed.removeLast(recentClosed.count - Self.maxRecentClosed) }
        }
        panel.detachIfEditing(tab)
        tabs.removeAll { $0 === tab }
        if active[tab.owner] == tab.id { active[tab.owner] = tabs.last { $0.owner == tab.owner }?.id }
        if selectedTabId == tab.id { selectedTabId = tabs.last?.id }
        if restoredSelectedId == tab.id { restoredSelectedId = tabs.last?.id }
        tab.dispose()
        if tab.engine == "chromium" { chromium.send(["action":"close","tabId":tab.id]) }
        scheduleSave()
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
                tab.changed = { [weak self] in self?.handleTabChanged() }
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

// All providers use the same WebKit data store as the built-in browser. Only
// operate on the connector tab, never a personal tab, a login page or a tab in takeover.
extension BrowserDesk {
    static let webHomes = ["chatgpt":"https://chatgpt.com/", "gemini":"https://gemini.google.com/app",
                           "doubao":"https://www.doubao.com/chat/", "deepseek":"https://chat.deepseek.com/"]
    private func releaseCollab() {
        collabExpiry?.cancel()
        collabExpiry = nil
        collabTask?.dispose()
        collabTask = nil
        collabLease = ""
    }

    // The gateway releases in finally. If it exits, reclaim the web view after
    // 90 seconds without a heartbeat, even if a page is stuck generating.
    private func renewCollab() {
        collabExpiry?.cancel()
        let timer = DispatchWorkItem { [weak self, weak tab = collabTask] in
            if let tab, self?.collabTask === tab { self?.releaseCollab() }
        }
        collabExpiry = timer
        DispatchQueue.main.asyncAfter(deadline:.now() + 90, execute:timer)
    }

    private func connector(_ mode: String) -> WKWebView? {
        if let task = collabTask, task.mode == mode { return task.web }
        return tabs.first { $0.owner == "local-user" && $0.mode == mode && !$0.manual && !$0.paused && !$0.stopped }?.web
    }

    @MainActor func webCollab(_ body: DeskData, agent: Bool = false,
                              navigate: (WKWebView, URL) -> Void = { web, url in web.load(URLRequest(url:url)) },
                              done: @escaping DeskReply) {
        func fail(_ message: String) { done(["error":message]) }
        guard let service = body["provider"] as? String, let home = Self.webHomes[service],
              let host = URL(string:home)?.host, let op = body["operation"] as? String else {
            return fail("未知网页协作服务")
        }
        let mode = agent ? "ask-" + service : (service == "chatgpt" ? "connector" : service)
        let lease = body["lease"] as? String ?? ""
        if agent {
            guard UUID(uuidString:lease) != nil else { return fail("缺少后台任务标识") }
            if op == "release" {
                if lease == collabLease && collabTask?.mode == mode { releaseCollab() }
                return done(["released":true])
            }
            if op != "open" {
                guard lease == collabLease, collabTask?.mode == mode else { return fail("后台协作已结束") }
                renewCollab()
                if op == "login" {
                    guard signIn(service, autoClose: true) else { return fail("无法打开登录窗口，请稍后重试。本轮没有发送内容。") }
                    return done(["login":true])
                }
            }
        } else if op == "login" {
            let autoClose = body["autoClose"] as? Bool ?? false
            guard signIn(service, autoClose: autoClose) else { return fail("无法打开登录窗口") }
            return done(["login":true])
        } else if op == "ensure-login" {
            ensureSignedIn(service) { loggedIn, opened in
                done(["loggedIn":loggedIn, "opened":opened])
            }
            return
        }
        if op == "open" {
            guard let url = URL(string:body["url"] as? String ?? home),
                  url.scheme == "https", url.host == host, url.port == nil, url.user == nil, url.password == nil,
                  url.query == nil, url.fragment == nil,
                  url.path.range(of:#"^/(?:c/[\w-]+|(?:u/\d+/)?app(?:/[\w-]+)?|chat(?:/[\w-]+)?|a/chat/s/[\w-]+)?/?$"#,options:.regularExpression) != nil
            else { return fail("网页对话地址无效") }
            let tab: BrowserTask
            if agent {
                guard let host = self.host, collabTask == nil else { return fail("另一个后台网页任务还在运行") }
                tab = BrowserTask(owner:"web-collab-worker",mode:mode,engine:"webkit",host:host)
                collabTask = tab
                collabLease = lease
                renewCollab()
            } else {
                let existing = tabs.last { $0.owner == "local-user" && $0.mode == mode }
                guard let visible = existing ?? personalTab(mode) else { return fail("请关闭不用的网页后再试") }
                tab = visible
                tab.wakeIfNeeded(load: false)
                panel.show(selecting:tab)
            }
            guard let web = connector(mode) else { return fail("请先退出接管或恢复协作标签页") }
            tab.lastURL = url.absoluteString
            scheduleSave()
            navigate(web,url)
            return done(["opened":true])
        }
        guard ["snapshot","upload","fill","send","media","output","preferences"].contains(op) else { return fail("未知网页协作操作") }
        guard let browser = connector(mode), !browser.isLoading, browser.url?.scheme == "https", browser.url?.host == host else {
            if op == "snapshot" {
                let redirected = connector(mode)?.url?.host ?? ""
                let login = (service == "gemini" && redirected == "accounts.google.com")
                    || (service == "chatgpt" && ["auth.openai.com","auth0.openai.com"].contains(redirected))
                return done(["ready":false, "login":login])
            }
            return fail("网页已切换或正在接管")
        }
        if agent && op == "snapshot", let path = browser.url?.path.lowercased(),
           ["/login", "/sign_in", "/sign-in", "/auth/login", "/passport/login"].contains(path) {
            return done(["ready":false, "login":true])
        }
        // Explicit allowlist: app-browser authentication and local session metadata must stay native.
        var request = body.filter { ["provider","operation","url","text","users","answers","files","minTiles","index","question","output","webModel","thinking"].contains($0.key) }
        Task { @MainActor in
            if agent && op == "upload" {
                guard let refs = body["refs"] as? [String], (1...6).contains(refs.count) else { return fail("每次可附 1 至 6 个附件") }
                do {
                    request["files"] = try await Self.webAttachments(refs, sample:body["sample"] as? Bool == true)
                } catch { return fail(error.localizedDescription) }
            }
            guard self.connector(mode) === browser, !browser.isLoading, browser.url?.host == host else {
                return fail("网页发生变化，请检查协作标签页")
            }
            browser.callAsyncJavaScript("return await (" + Self.webPageAdapter + ")(request)",
                                        arguments:["request":request], in:nil, in:.page) { [weak self, weak browser] result in
                guard let browser, self?.connector(mode) === browser, case let .success(value) = result else {
                    return fail("网页发生变化，请检查协作标签页")
                }
                if op == "media" {
                    guard let raw = value as? String, let path = Self.saveWebMedia(raw) else { return fail("请在网页中查看原件") }
                    return done(["path":path])
                }
                guard let payload = value as? DeskData else { return fail("网页没有返回状态") }
                done(payload)
            }
        }
    }

    // Decode locally. The remote page only receives the JPEG for image-only sites.
    @MainActor static func videoSheet(_ url: URL) async throws -> Data {
        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite, duration > 0 else { throw BrowserControlPolicy.error("无法读取视频时长") }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width:540, height:328)
        generator.requestedTimeToleranceBefore = CMTime(seconds:duration/36,preferredTimescale:600)
        generator.requestedTimeToleranceAfter = generator.requestedTimeToleranceBefore
        var samples = [(CGImage, Double)]()
        for i in 0..<9 {
            let time = CMTime(seconds:duration*(Double(i)+0.5)/9, preferredTimescale:600)
            let frame = try await generator.image(at:time)
            samples.append((frame.image,frame.actualTime.seconds))
        }
        let error = BrowserControlPolicy.error("无法生成视频预览")
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:1620,pixelsHigh:1080,
            bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,
            bytesPerRow:0,bitsPerPixel:0), let ctx = NSGraphicsContext(bitmapImageRep:bitmap) else { throw error }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = ctx
        defer { NSGraphicsContext.restoreGraphicsState() }
        NSColor.black.setFill()
        NSRect(x:0,y:0,width:1620,height:1080).fill()
        for (i,sample) in samples.enumerated() {
            let x = CGFloat(i%3)*540, y = CGFloat(2-i/3)*360
            let w = CGFloat(sample.0.width), h = CGFloat(sample.0.height)
            ctx.cgContext.draw(sample.0,in:CGRect(x:x+(540-w)/2,y:y+32+(328-h)/2,width:w,height:h))
            let label = String(format:"%.2f s",sample.1) as NSString
            label.draw(at:NSPoint(x:x+10,y:y+6),withAttributes:[.font:NSFont.systemFont(ofSize:18),.foregroundColor:NSColor.white])
        }
        guard let data = bitmap.representation(using:.jpeg,properties:[.compressionFactor:0.9]) else { throw error }
        return data
    }

    @MainActor private static func webAttachments(_ refs:[String], sample:Bool) async throws -> [[String:String]] {
        var total = 0, files = [[String:String]]()
        for raw in refs {
            let url = try ChatGPTBackgroundWorker.validatedReference(raw, allowVideo:true)
            let ext = url.pathExtension.lowercased()
            let video = ["mp4":"video/mp4","mov":"video/quicktime","webm":"video/webm"][ext]
            let data:Data, name:String, type:String
            if sample && video != nil {
                data = try await videoSheet(url)
                name = "frames-\(files.count).jpg"
                type = "image/jpeg"
            } else {
                data = try Data(contentsOf:url,options:.mappedIfSafe)
                name = url.lastPathComponent
                type = video ?? ("image/" + (ext == "jpg" ? "jpeg" : ext))
            }
            total += data.count
            guard total <= 33_554_432 else { throw BrowserControlPolicy.error("附件合计超过 32 MB") }
            files.append(["name":name,"type":type,"base64":data.base64EncodedString()])
        }
        return files
    }

    private static func saveWebMedia(_ raw: String) -> String? {
        let pieces = raw.split(separator:",",maxSplits:1)
        guard pieces.count == 2, raw.utf8.count < 45_000_000,
              let data = Data(base64Encoded:String(pieces[1])), data.count <= 33_554_432 else { return nil }
        let ext: String
        switch String(pieces[0]) {
        case "data:image/png;base64" where data.starts(with:[137,80,78,71]): ext = "png"
        case "data:image/jpeg;base64" where data.starts(with:[255,216,255]): ext = "jpg"
        case "data:image/webp;base64" where data.dropFirst(8).starts(with:"WEBP".utf8): ext = "webp"
        case "data:image/gif;base64" where data.starts(with:"GIF8".utf8): ext = "gif"
        case "data:video/mp4;base64" where data.dropFirst(4).starts(with:"ftyp".utf8): ext = "mp4"
        case "data:video/quicktime;base64" where data.dropFirst(4).starts(with:"ftyp".utf8): ext = "mov"
        case "data:video/webm;base64" where data.starts(with:[26,69,223,163]): ext = "webm"
        default: return nil
        }
        do {
            let fm = FileManager.default
            let dir = try fm.url(for:.downloadsDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
            let file = dir.appendingPathComponent("Pinkie-" + UUID().uuidString + "." + ext)
            try data.write(to:file, options:.withoutOverwriting)
            return file.path
        } catch { return nil }
    }

    private static let webPageAdapter = #"""
    ((request) => {
      const provider = request.provider;
      const rules = {
        chatgpt: ["chatgpt.com", /^\/(?:c\/[\w%:-]+)?\/?$/, '.ProseMirror[contenteditable=true][aria-label*="ChatGPT"],#prompt-textarea,#mobile-composer-prompt,#pending-home-input,textarea[placeholder*="ChatGPT"]',
          '[data-message-author-role="user"]','[data-message-author-role="assistant"]','[aria-label="发送"],[aria-label="Send"],[data-testid="send-button"], #composer-submit-button,button[aria-label="Send prompt"],button[aria-label="发送提示"]'],
        gemini: ["gemini.google.com", /^\/(?:u\/\d+\/)?app(?:\/[\w-]+)?\/?$/,'[data-test-id=prompt-input][contenteditable=true],.ql-editor[role="textbox"][contenteditable=true]',
          'user-query,[data-test-id="user-query"]','model-response,[data-test-id="model-response"]','button[aria-label="Send message" i],button[aria-label="Send" i],button[aria-label="发送"],button[aria-label="发送消息"],button[data-test-id="send-button"],button.send-button,.send-button-container button'],
        doubao: ["www.doubao.com", /^\/chat(?:\/[\w-]+)?\/?$/, '[data-testid="chat_input_input"] [contenteditable=true],textarea[data-testid="chat_input_input"],.tiptap.ProseMirror',
          '[data-testid="send_message"] [data-testid="message_text_content"]','[data-testid="receive_message"]','[data-testid="send_button"],[data-testid="chat_input_send_button"],button[aria-label="发送"]'],
        deepseek: ["chat.deepseek.com", /^\/(?:a\/chat\/s\/[\w-]+)?\/?$/, 'textarea.ds-scroll-area,textarea[placeholder*="DeepSeek"]',
          '.ds-message:has(.ds-collapsible-text):not(:has(.ds-markdown))', '.ds-message:has(.ds-markdown)', 'button.ds-button--primary,[role=button].ds-button--primary'],
      }[provider];
      if (!rules || location.origin !== "https://" + rules[0] || !rules[1].test(location.pathname))
        return {error:"网页已离开对话"};
      const url = location.origin + location.pathname;
      const transient = provider === "chatgpt" && /\/c\/local-chatgpt/i.test(location.pathname);
      const all = (s,root=document) => Array.from(root.querySelectorAll(s));
      const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
      const find = (s,root) => all(s,root).find(visible);
      const composer = find(rules[2]);
      const login = !!find('[data-testid="login-button"],[data-testid="to_login_button"],a[href*="accounts.google.com/ServiceLogin"]') ||
        all('button,a').some(e=>visible(e) && /^(登录|登入|Log in|Sign in)$/i.test(e.innerText?.trim()));
      const modernGPT = provider === "chatgpt" && !!document.querySelector("[data-chatgpt-assistant-response],[data-user-message-bubble]");
      const prompts = all(modernGPT ? "[data-user-message-bubble]" : rules[3]);
      const replies = all(modernGPT ? "[data-chatgpt-assistant-response]" : rules[4]);
      const users = prompts.length, answers = replies.length;
      const last = replies.at(-1), query = prompts.at(-1);
      const normalize = text => (text || "").replace(/\s+/g, " ").trim();
      const question = normalize((query?.querySelector("[data-testid=user-prompt-content],[data-test-id=user-prompt-content], .query-text, .user-query-bubble-with-background") || query)?.innerText);
      let reply = (last?.querySelector("[data-dil-response],[data-testid=message_text_content],message-content,.markdown,.ds-markdown,:scope[data-test-id=model-response]>div:first-child")?.innerText || last?.innerText || "").trim();
      const generating = !!find('button.stop-button,button[aria-label*="Stop response" i],button[aria-label*="停止"],[data-testid="stop-button"],[data-testid="stop_button"],button[data-test-id="stop-button"],.response-container.streaming');
      let form = composer?.closest('form,[data-testid="chat_input"],input-container');
      if (!form && composer) {
        form = composer.parentElement;
        while(form.parentElement && !form.querySelector('input[type=file]') && form !== document.body) form = form.parentElement;
      }
      if (provider === 'deepseek' && form?.parentElement) form = form.parentElement;
      const removeButtons = form ? all('[aria-label^="移除"],[aria-label^="Remove" i],[data-testid*="remove-file"]',form).filter(visible) : [];
      const tiles = removeButtons.length ? removeButtons : form ? all('img,video,[data-testid*="file-tile"],[data-test-id*="preview"]',form)
        .filter(e => visible(e) && (!e.matches("img") || e.naturalWidth > 0) && e.clientWidth >= 32) : [];
      const work = !!find('[aria-checked=true][aria-label="Work"],[aria-checked=true][aria-label="工作"],[aria-selected=true][aria-label="工作"]') ||
        all('[aria-checked=true],[aria-pressed=true],[aria-selected=true]').some(e=>visible(e) && /^(Work|工作)$/i.test(e.innerText.trim())) ||
        /[?&]surface=work/i.test(location.search);
      // A generated ChatGPT gallery is a sibling of the final text response.
      // Only accept galleries after this user turn, including image-only answers.
      const gallery = modernGPT && query ? all('[data-testid=generated-image-gallery] img,[data-response-body] video')
        .filter(e => query.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) : [];
      const media = [...new Set([...(last ? all("img,video",last) : []), ...gallery])]
        .filter(e => visible(e) && (e.tagName === "VIDEO" || (e.naturalWidth >= 160 && e.clientWidth >= 96)) &&
          !e.closest("button[aria-label*=avatar], [role=toolbar]") && /^(https:|blob:|data:image\/)/.test(e.currentSrc || e.src)).slice(0,6);
      if (provider === "gemini" && media.length)
        reply = reply.split("\n").filter(line=>!/^(修改|编辑图片|Edit image|more_horiz|download|play_arrow|pause|volume_up|volume_off|\d+:\d+\s*\/\s*\d+:\d+)$/i.test(line.trim())).join("\n").trim();
      const fileButtons = modernGPT && last ? all('button[aria-label]',last).filter(b=>visible(b) &&
        /^(下载|download)\s+.+\.(mp4|mov|webm|png|jpe?g|gif|webp)$/i.test(b.getAttribute('aria-label'))) : [];
      media.push(...fileButtons.slice(0,6-media.length));
      const mediaKind = el => el.tagName === "BUTTON" ?
        (/\.(mp4|mov|webm)$/i.test(el.getAttribute("aria-label")) ? "VIDEO" : "IMG") : el.tagName;
      // WebKit may revoke a download URL immediately after the click. Hold the
      // matching local blob only while the site's own Download action is pending.
      function download(button,el) {
        if (!el.isConnected || location.origin+location.pathname !== url) return null;
        return new Promise(resolve => {
          const create = URL.createObjectURL, pending = new Map();
          const track = function(blob) {
            const key = create.call(URL,blob);
            if (blob instanceof Blob && /^(image|video)\//.test(blob.type) && blob.size <= 33554432 && pending.size < 8)
              pending.set(key,blob);
            return key;
          };
          const finish = value => {
            if (URL.createObjectURL === track) URL.createObjectURL = create;
            pending.clear();
            clearTimeout(timer);
            document.removeEventListener("click",capture,true);
            resolve(value);
          };
          const capture = event => {
            const a = event.target.closest?.('a[download]');
            if (!a?.href.startsWith("blob:"+location.origin+"/") || !last?.isConnected ||
                location.origin+location.pathname !== url || event.isTrusted) return;
            const blob = pending.get(a.href);
            if (!blob || !blob.type.startsWith(mediaKind(el) === "VIDEO" ? "video/" : "image/")) return;
            if (provider==="chatgpt" && !el.getAttribute("aria-label").endsWith(a.download)) return;
            event.preventDefault();
            finish(new Response(blob));
          };
          const timer = setTimeout(()=>finish(null),30000);
          URL.createObjectURL = track;
          document.addEventListener("click",capture,true);
          try { button.click(); } catch { finish(null); }
        });
      }
      async function geminiDownload(el) {
        if (el.tagName === "VIDEO") {
          const button = all('button[data-test-id="download-button"]',last)[media.filter(m=>m.tagName==="VIDEO").indexOf(el)];
          return button ? download(button,el) : null;
        }
        const triggers = all('[data-test-id="image-overflow-menu-button"]',last);
        const trigger = triggers[request.index];
        if (!trigger || find('[role=menu]')) return null;
        trigger.click();
        for (let i=0; i<24; i++) {
          await new Promise(resolve => setTimeout(resolve,100));
          const button = all('[role=menuitem],[role=menu] button').find(b=>visible(b) &&
            /^(download|下载|下载原图|download full size)(\s+(下载|下载原图|download|download full size))?$/i.test(normalize(b.innerText)));
          if (button) return download(button,el);
        }
        if (find('[role=menu]')) trigger.click();
        return null;
      }
      const videoInput = all("input[type=file]").some(e=>!e.disabled && /video|mp4/i.test(e.accept)) || provider === "gemini";
      if (request.operation === "media") {
        if (url !== request.url || users !== request.users || answers !== request.answers || question !== request.question)
          throw new Error("网页已切换");
        const el = media[request.index];
        if (!el) return null;
        return (async () => {
          const source = el.currentSrc || el.src;
          const original = provider === "gemini" ? await geminiDownload(el) :
            el.tagName === "BUTTON" ? await download(el,el) : null;
          if (!original && !source) return null;
          const response = original || await fetch(source,{credentials:"same-origin",redirect:"error"});
          if (!response.ok || Number(response.headers.get("content-length")) > 33554432) return null;
          const blob = await response.blob();
          if (blob.size > 33554432 || !/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime))$/.test(blob.type)) return null;
          return new Promise(resolve=>{
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
          });
        })();
      }
      const uploading = form && !!find('[role=progressbar],progress,[aria-busy=true]',form);
      const send = form && find(rules[5],form);
      const clickable = send && !send.disabled && send.getAttribute("aria-disabled") !== "true";
      const selectedOutput = () => {
        const chip = find('button[aria-label^="取消选择"],button[aria-label^="Deselect" i],button[aria-label^="Remove tool" i]');
        const label = normalize(chip?.innerText);
        return /^movie\b/.test(label) ? "video" : /^image_create\b/.test(label) ? "image" : "";
      };
      const output = provider === "gemini" ? selectedOutput() : "";
      if (request.operation === "snapshot") return {url, transient, work, output, videoInput, media:media.map(mediaKind), ready:!!composer, login, users, answers, question, reply, generating, uploading:!!uploading, tiles:tiles.length, canSend:!!clickable};
      if (work || login || !composer || generating || url !== request.url || users !== request.users || answers !== request.answers)
        return {error:"网页对话状态有变化，已停止发送"};
      const text = request.operation === "preferences" ? "preferences" : request.text;
      if (typeof text !== "string" || !text.trim()) return {error:"请输入问题"};
      const draft = normalize(composer.value || composer.innerText);
      if (draft && draft !== normalize(text)) return {error:"网页里已有其他草稿，请先处理"};
      // Only use public menu options in this tab. Re-open after changes to read
      // back the actual selection, since some model switches reset reasoning.
      async function preferences() {
        const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
        const fresh = () => location.origin+location.pathname === url && composer.isConnected &&
          all(modernGPT ? "[data-user-message-bubble]" : rules[3]).length === users;
        const model = String(request.webModel || "").trim(), thinking = request.thinking || "";
        const fail = reason => ({error:reason+"，未发送"});
        if (provider === "deepseek") {
          const toggle = all('.ds-toggle-button').find(e=>visible(e) && /^(深度思考|DeepThink)(?:\s|$)/i.test(e.innerText.trim()));
          if (!toggle || model || (thinking && !["on","off"].includes(thinking))) return fail("当前 DeepSeek 仅支持开关深度思考");
          const state = () => toggle.classList.contains("ds-toggle-button--selected") ? "on" : "off";
          if (thinking && thinking !== state()) { toggle.click(); await pause(350); }
          if (!fresh() || !toggle.isConnected || (thinking && thinking !== state())) return fail("无法确认深度思考状态");
          return {models:[],levels:["on","off"],thinking:state()};
        }
        const gem = provider === "gemini", gpt = provider === "chatgpt";
        const picker = () => find(gpt ? 'button[aria-label="选择 ChatGPT 模型"],button[aria-label*="ChatGPT model" i],button[data-testid="model-switcher-dropdown-button"]' :
          gem ? 'button[data-test-id="bard-mode-menu-button"]' : '[data-testid="chat_input_action_model"]');
        const disabled = b => b.disabled || b.hasAttribute("data-disabled") || b.getAttribute("aria-disabled")==="true" ||
          b.getAttribute("aria-haspopup")==="dialog" || /upsell|locked|upgrade|购买|升级|限额|已锁定|工作模式|订阅|^lock\b/i.test([b.innerText,b.getAttribute("data-test-id"),b.getAttribute("aria-label")].join(" "));
        const menu = () => find('[role=menu]');
        const rows = () => all('[role=menu] [role=menuitemradio],[role=menu] [role=menuitem]').filter(b=>visible(b)&&!disabled(b));
        const models = () => rows().filter(b=>gem ? b.matches('[data-test-id^="bard-mode-option-"][role=menuitemradio]') :
          gpt ? b.getAttribute('role')==="menuitemradio" : !b.getAttribute("aria-haspopup"));
        const lines = b => (b?.innerText||"").split("\n").map(t=>t.trim()).filter(t=>t&&!/^(check_small|新|new)$/i.test(t));
        const name = b => {
          const list = lines(b);
          return gem && !/^(自动|auto)$/i.test(list[0]) ? list.at(-1) : list[0];
        };
        const currentModel = () => (gem || gpt) ? name(models().find(b=>b.getAttribute("aria-checked")==="true")) : name(picker());
        const key = (node,code) => {
          node.focus();
          for(const type of ["keydown","keyup"]) node.dispatchEvent(new KeyboardEvent(type,{key:code,code,bubbles:true,cancelable:true}));
        };
        const close = async () => {
          for(let i=0; i<2 && menu();i++){
            const active = document.activeElement;
            key(active?.closest('[role=menu]') ? active : menu(),"Escape");
            await pause(180);
          }
        };
        const open = async () => {
          if (!fresh() || !picker() || menu()) return false;
          if (!gem && !gpt) picker().dispatchEvent(new PointerEvent("pointerdown",{button:0,pointerType:"mouse",bubbles:true,cancelable:true}));
          else picker().click();
          for(let i=0;i<15 && !models().length;i++) await pause(120);
          return !!models().length && fresh();
        };
        if (menu()) return fail("网页菜单已打开，请先关闭");
        try {
          if (!await open()) return fail("找不到可用模型菜单，请检查网页");
          if (model && currentModel() !== model) {
            const option = models().find(b=>name(b)===model);
            if (!option || !fresh()) return fail("模型不可用，请从可选列表中选择");
            option.click();
            await pause(550);
            await close();
            if (!await open() || currentModel() !== model) return fail("未能确认已选模型");
          }
          const info = {models:models().map(name).filter(Boolean),webModel:currentModel()||"",levels:[],thinking:""};
          if (gem) {
            const trigger = rows().find(b=>/^(思考等级|思考程度|thinking level)/i.test(normalize(b.innerText)));
            if (trigger) { trigger.click(); await pause(400); }
            const levels = () => rows().filter(b=>!b.hasAttribute("data-test-id") && b.getAttribute("role")==="menuitemradio");
            const level = b => ({低:"low",中:"medium",高:"high",low:"low",medium:"medium",high:"high"})[lines(b)[0]?.toLowerCase()];
            info.levels = levels().map(level).filter(Boolean);
            info.thinking = level(levels().find(b=>b.getAttribute("aria-checked")==="true"))||"";
            if (thinking && info.thinking !== thinking) {
              const option = levels().find(b=>level(b)===thinking);
              if (!option || !fresh()) return fail("当前模型不支持所选思考等级");
              option.click();
              await pause(600);
              await close();
              if (!await open() || info.webModel !== currentModel()) return fail("模型状态已变化");
              const row = rows().find(b=>/^(思考等级|思考程度|thinking level)/i.test(normalize(b.innerText)));
              if (row) { row.click(); await pause(400); }
              info.thinking = level(levels().find(b=>b.getAttribute("aria-checked")==="true"))||"";
            }
          } else if (gpt) {
            const slider = () => find('[data-reasoning-slider]');
            const read = () => {
              const id = slider()?.getAttribute("aria-describedby")?.split(" ")[0];
              const label = document.getElementById(id)?.textContent?.split(/[,，]/)[0].trim().toLowerCase();
              return ({即时:"instant",instant:"instant",低:"low",low:"low",中:"medium",medium:"medium",高:"high",high:"high"})[label]||"";
            };
            const pos = () => Number(slider()?.querySelector('[role=slider]')?.getAttribute("aria-valuenow") ?? -1);
            // Higher positions can switch to a different model family or a paid mode.
            if (slider() && pos() >= 0 && pos() <= 2 && read() === ["instant","medium","high"][pos()]) {
              info.levels = ["instant","medium","high"].slice(0,1+Number(slider().querySelector('[role=slider]').getAttribute("aria-valuemax")));
              if (thinking && info.levels.includes(thinking)) {
                const goal = info.levels.indexOf(thinking);
                for(let i=0;i<2 && pos()!==goal;i++) {
                  if (!fresh() || pos()<0 || info.levels[pos()]!==read()) return fail("思考强度滑杆已变化");
                  key(slider(),pos()>goal?"ArrowLeft":"ArrowRight");
                  await pause(450);
                }
              }
            }
            info.thinking = read();
          }
          if (!fresh() || (thinking && info.thinking!==thinking)) return fail("未能确认思考等级");
          return info;
        } finally { await close(); }
      }
      if (request.operation === "preferences") {
        if (draft || uploading || removeButtons.length) return {error:"请先处理网页草稿"};
        return preferences();
      }
      if (provider === "gemini" && request.operation === "output") {
        if (!["video","image"].includes(request.output) || draft || removeButtons.length || uploading)
          return {error:"请先处理 Gemini 网页中的草稿和附件"};
        if (output === request.output) return {output};
        if (output) return {error:"请先在 Gemini 取消已选的生成工具，或新开对话"};
        const trigger = find('button[aria-label^="打开输入菜单"],button[aria-label*="input menu" i],button[aria-label*="upload" i][aria-haspopup=menu]');
        if (!trigger || find('[role=menu]')) return {error:"请在 Gemini 网页手动选择生成工具"};
        return (async () => {
          trigger.click();
          let expanded = false, selected = false;
          for (let i=0; i<40; i++) {
            await new Promise(resolve=>setTimeout(resolve,100));
            if (location.origin+location.pathname !== url) break;
            if (selectedOutput() === request.output) return {output:request.output};
            if (selected) continue;
            const options = all('[role=menu] [role^=menuitem]').filter(e=>visible(e) && !e.disabled && e.getAttribute("aria-disabled")!=="true");
            const expected = request.output === "video" ? /^(movie )?(创作视频|生成视频|create videos?|generate videos?)$/i :
              /^(image_create )?(创作图片|生成图片|create images?|generate images?)$/i;
            const choice = options.find(b=>expected.test(normalize(b.innerText)));
            if (choice) { choice.click(); selected = true; continue; }
            const more = options.find(b=>/^(more_horiz )?(更多工具|more tools)( keyboard_arrow_right)?$/i.test(normalize(b.innerText)));
            if (!expanded && more) { more.click(); expanded = true; }
          }
          return {error:"无法确认 Gemini 的生成工具，未发送。请在右侧网页检查账号权限"};
        })();
      }
      if (provider === "gemini" && output !== (request.output || "")) return {error:"Gemini 生成工具已变化，未发送"};
      if ((request.operation === "upload" || !request.minTiles) && (removeButtons.length || uploading))
        return {error:"网页里已有附件，请先处理"};
      if (request.operation === "upload") {
        const dt = new DataTransfer();
        for (const file of request.files) {
          const bytes = Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0));
          dt.items.add(new File([bytes],file.name,{type:file.type}));
        }
        const inputs = all("input[type=file]").filter(e=>!e.disabled && (e.multiple || request.files.length===1));
        const input = inputs.find(e=>request.files.every(f=>e.accept.split(',').some(t=>[f.type,f.type.split('/')[0]+'/*','.'+f.name.split('.').pop()].includes(t.trim())))) || inputs.find(e=>!e.accept);
        if (!input) return {error:"网页没有合适的附件入口"};
        input.files = dt.files;
        input.dispatchEvent(new Event("change",{bubbles:true}));
        return {attached:true};
      }
      if (request.operation === "fill") {
        if (!draft) {
          composer.focus();
          if (composer.tagName === "TEXTAREA") {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(composer,text);
            composer.dispatchEvent(new Event("input",{bubbles:true}));
          } else {
            window.getSelection().selectAllChildren(composer);
            if (!document.execCommand("insertText", false, text)) return {error:"网页输入框暂时不可用"};
          }
        }
        return {filled:true};
      }
      if (request.operation !== "send" || !draft) return {error:"网页草稿已变化，已停止发送"};
      if (!clickable || uploading || tiles.length < (request.minTiles || 0)) return {sent:false};
      send.click();
      return {sent:true};
    })
    """#
}
