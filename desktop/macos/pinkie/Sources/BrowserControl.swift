import AppKit
import Darwin
import Foundation
import WebKit
enum BrowserControlPolicy {
    static let writes: Set<String> = ["upload", "open", "click", "type", "select", "press", "scroll", "back", "forward", "reload", "eval", "show_file", "close", "move", "hover", "drag", "set_slider"]
    static func timeout(for action: String, requestedMilliseconds: Double?) -> TimeInterval {
        let maximum: TimeInterval = ["open", "back", "forward", "reload", "show_file", "gpt_web_account"].contains(action) ? 30 : 15
        guard let requestedMilliseconds, requestedMilliseconds.isFinite else { return maximum }
        return min(maximum, max(0.1, requestedMilliseconds / 1000))
    }
    static func validatedURL(_ text: String, access: MaterialPreviewFileAccess) throws -> URL {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let local = clean.hasPrefix("localhost:") || clean.hasPrefix("127.0.0.1:") || clean == "localhost" || clean == "127.0.0.1"
        guard let url = URL(string: local ? "http://" + clean : clean),
              let scheme = url.scheme?.lowercased(), ["http", "https", "file"].contains(scheme) else {
            throw error("请输入 http、https 或家目录中的文件网址。")
        }
        if url.isFileURL { return try access.validatedFile(path: url.path) }
        guard url.host != nil, url.user == nil, url.password == nil else { throw error("网页地址无效。") }
        return url
    }
    static func allowsEvaluation(on url: URL?, access: MaterialPreviewFileAccess) -> Bool {
        guard let url else { return false }
        if url.isFileURL { return (try? access.validatedFile(path: url.path)) != nil }
        return ["http", "https"].contains(url.scheme?.lowercased() ?? "")
            && ["localhost", "127.0.0.1", "::1", "[::1]"].contains(url.host?.lowercased() ?? "")
    }
    static func isChatGPT(_ url: URL?) -> Bool {
        guard let host = url?.host?.lowercased() else { return false }
        return host == "chatgpt.com" || host.hasSuffix(".chatgpt.com")
    }
    static func error(_ message: String) -> NSError {
        NSError(domain: "PinkieBrowserControl", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
/// Shared by the App toolbar and the separate WebKit test host. It does not blink.
final class BrowserActivityIndicator: NSStackView {
    private let dot = NSView(frame: .zero)
    private let label = NSTextField(labelWithString: "碧琪正在使用浏览器")
    init() {
        super.init(frame: .zero)
        orientation = .horizontal
        alignment = .centerY
        spacing = 5
        translatesAutoresizingMaskIntoConstraints = false
        dot.translatesAutoresizingMaskIntoConstraints = false
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 3
        label.font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
        label.lineBreakMode = .byTruncatingTail
        addArrangedSubview(dot)
        addArrangedSubview(label)
        NSLayoutConstraint.activate([dot.widthAnchor.constraint(equalToConstant: 6), dot.heightAnchor.constraint(equalToConstant: 6)])
        setNight(false)
        isHidden = true
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    func setNight(_ dark: Bool) {
        let accent = dark ? NSColor(srgbRed: 1, green: 0.61, blue: 0.77, alpha: 1)
            : NSColor(srgbRed: 0.82, green: 0.33, blue: 0.57, alpha: 1)
        dot.layer?.backgroundColor = accent.cgColor
        label.textColor = accent
    }
}
private final class BrowserFeedbackView: NSView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
enum BrowserClickFeedback {
    static func show(in browser: WKWebView, x: Double, y: Double) {
        guard !browser.subviews.contains(where: { $0 is BrowserAgentPointer && !$0.isHidden }) else { return }
        guard !PinkieMotion.reduce,
              x.isFinite, y.isFinite else { return }
        let spot = BrowserFeedbackView(frame: NSRect(x: x - 12, y: Double(browser.bounds.height) - y - 12, width: 24, height: 24))
        spot.wantsLayer = true
        spot.layer?.cornerRadius = 12
        spot.layer?.backgroundColor = NSColor(srgbRed: 0.88, green: 0.40, blue: 0.63, alpha: 0.18).cgColor
        spot.layer?.borderWidth = 1
        spot.layer?.borderColor = NSColor(srgbRed: 0.88, green: 0.40, blue: 0.63, alpha: 0.28).cgColor
        browser.addSubview(spot)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.28) { spot.removeFromSuperview() }
    }
}
/// A browser-local pointer. It never moves the macOS cursor or intercepts input.
private final class BrowserAgentPointer: NSView {
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    private let arrow = CAShapeLayer()
    private let target = CAShapeLayer()
    private let trail = CAShapeLayer()
    private var last: CGPoint?
    private var recent: [CGPoint] = []
    private var generation = 0
    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layer?.masksToBounds = true
        autoresizingMask = [.width, .height]
        let path = CGMutablePath()
        path.move(to: CGPoint(x:1,y:0)); path.addLine(to: CGPoint(x:1.5,y:15.5))
        path.addLine(to: CGPoint(x:5.5,y:11.8)); path.addLine(to: CGPoint(x:8.8,y:18))
        path.addLine(to: CGPoint(x:11.1,y:16.7)); path.addLine(to: CGPoint(x:7.9,y:10.7))
        path.addLine(to: CGPoint(x:14.2,y:10.6)); path.closeSubpath()
        arrow.path = path; arrow.shadowPath=path; arrow.lineWidth = 0.8; arrow.lineJoin = .round
        arrow.shadowOpacity = 0.14; arrow.shadowRadius = 1.6; arrow.shadowOffset = CGSize(width: 0, height: 1)
        target.fillColor = NSColor.clear.cgColor; target.lineWidth = 1
        trail.fillColor = NSColor.clear.cgColor; trail.lineWidth = 1; trail.lineCap = .round
        target.opacity = 0
        layer?.addSublayer(target); layer?.addSublayer(trail); layer?.addSublayer(arrow)
        isHidden = true
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    func show(in browser: WKWebView, info: [String: Any], phase: String) {
        guard let x = info["x"] as? Double, let y = info["y"] as? Double,
              let viewport = info["viewport"] as? [String: Any],
              let width = viewport["width"] as? Double, let height = viewport["height"] as? Double,
              width > 0, height > 0, x.isFinite, y.isFinite else { return }
        if superview !== browser { removeFromSuperview(); frame = browser.bounds; browser.addSubview(self) }
        frame = browser.bounds
        let point = CGPoint(x: x * bounds.width / width, y: y * bounds.height / height)
        let night = browser.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let accent = night
            ? NSColor(srgbRed: 0.714, green: 0.608, blue: 0.792, alpha: 1)
            : NSColor(srgbRed: 0.741, green: 0.549, blue: 0.655, alpha: 1)
        for shape in [arrow,target,trail] {shape.contentsScale=browser.window?.backingScaleFactor ?? 2}
        generation += 1; let ticket = generation
        isHidden = false
        layer?.removeAnimation(forKey:"idle-fade")
        let from=arrow.presentation()?.position ?? last
        CATransaction.begin(); CATransaction.setDisableActions(true)
        arrow.fillColor = NSColor(srgbRed:night ? 0.97:1,green:night ? 0.94:0.98,blue:night ? 1:0.98,alpha:1).cgColor
        arrow.strokeColor = accent.withAlphaComponent(0.9).cgColor
        arrow.position = point
        target.path = CGPath(ellipseIn:CGRect(x:-6,y:-6,width:12,height:12),transform:nil)
        target.position = point; target.strokeColor = accent.withAlphaComponent(0.6).cgColor
        if phase == "drag", let last, !PinkieMotion.reduce {
            if recent.isEmpty { recent.append(last) }; recent.append(point); recent=Array(recent.suffix(7))
            let path = CGMutablePath(); path.move(to:recent[0]); for p in recent.dropFirst(){path.addLine(to:p)}
            trail.path = path; trail.strokeColor = accent.withAlphaComponent(0.22).cgColor
        } else { recent.removeAll(keepingCapacity:true); trail.path = nil }
        CATransaction.commit()
        if phase != "drag",let from,!PinkieMotion.reduce,from != point {
            let motion=CABasicAnimation(keyPath:"position");motion.fromValue=NSValue(point:from);motion.toValue=NSValue(point:point);motion.duration=0.09;motion.timingFunction=CAMediaTimingFunction(name:.easeOut);arrow.add(motion,forKey:"travel")
        }
        if phase == "click", !PinkieMotion.reduce {
            let fade = CABasicAnimation(keyPath:"opacity");fade.fromValue=0.65;fade.toValue=0
            let scale = CABasicAnimation(keyPath:"transform.scale");scale.fromValue=0.7;scale.toValue=1.7
            let pulse=CAAnimationGroup();pulse.animations=[fade,scale];pulse.duration=0.32;pulse.timingFunction=CAMediaTimingFunction(name:.easeOut)
            target.add(pulse,forKey:"click")
        }
        last = point
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.1) { [weak self] in
            guard let self,self.generation==ticket,!PinkieMotion.reduce else{return}
            let fade=CABasicAnimation(keyPath:"opacity");fade.fromValue=1;fade.toValue=0;fade.duration=0.2;fade.fillMode = .forwards;fade.isRemovedOnCompletion=false;self.layer?.add(fade,forKey:"idle-fade")
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.32) { [weak self] in
            guard let self, self.generation == ticket else { return }; self.hide()
        }
    }
    func hide() { generation += 1; isHidden = true; last = nil; recent.removeAll(keepingCapacity:true); trail.path = nil }
}
/// WebKit hands simulated pointer input to a page only while it considers the
/// page's window active, and it reads that from `isKeyWindow`. When the user is
/// working in another app the floating browser's window is not key, so an agent
/// hover or drag reached the page as nothing at all (0 mouse moves). For the
/// length of an agent gesture this lets that one window answer "key" to WebKit,
/// without ordering it front, taking keyboard focus or touching other windows,
/// then hands the real state back.
enum BrowserAgentActivation {
    private typealias KeyGetter = @convention(c) (NSWindow, Selector) -> Bool
    private static var forced = Set<ObjectIdentifier>()
    private static var releases: [ObjectIdentifier: DispatchWorkItem] = [:]
    private static var original: KeyGetter?
    private static func install() -> Bool {
        if original != nil { return true }
        let selector = #selector(getter: NSWindow.isKeyWindow)
        guard let method = class_getInstanceMethod(NSWindow.self, selector) else { return false }
        let real = unsafeBitCast(method_getImplementation(method), to: KeyGetter.self)
        original = real
        let replacement: @convention(block) (NSWindow) -> Bool = { window in
            forced.contains(ObjectIdentifier(window)) || real(window, selector)
        }
        method_setImplementation(method, imp_implementationWithBlock(replacement))
        return true
    }
    /// Keeps `window` active for WebKit until `linger` after the latest call,
    /// so a hover still holds when the next step of a batch arrives.
    static func hold(_ window: NSWindow, linger: TimeInterval = 1.5) {
        guard Thread.isMainThread, install(), let real = original else { return }
        let id = ObjectIdentifier(window)
        releases[id]?.cancel()
        if !forced.contains(id) {
            if real(window, #selector(getter: NSWindow.isKeyWindow)) { return }
            forced.insert(id)
            // WebKit re-reads isKeyWindow when its window posts this.
            NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: window)
        }
        let release = DispatchWorkItem { [weak window] in
            releases[id] = nil
            guard forced.remove(id) != nil, let window else { return }
            NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: window)
        }
        releases[id] = release
        DispatchQueue.main.asyncAfter(deadline: .now() + linger, execute: release)
    }
    /// The user took over: give the window its real state back at once.
    static func releaseAll() {
        for (_, release) in releases { release.cancel(); release.perform() }
    }
    static var isHolding: Bool { !forced.isEmpty }
}
/// All WebKit work stays on the main thread. The caller's deadline owns every
/// continuation, so late navigation/JS callbacks cannot complete or mutate twice.
final class BrowserControlController {
    private final class Request {
        let key = UUID()
        let id: Any
        let deadline: Date
        let completion: ([String: Any]) -> Void
        var finished = false
        var navigation: ObjectIdentifier?
        var cancellation: (() -> Void)?
        var completesOnCommit = false
        var waitsForDOM = false
        let isWrite: Bool
        let observeNavigation: Bool
        var mayHaveExecuted = false
        var hoverAttempts = 0
        let createdAt = Date()
        // 页面在这次操作里弹出的 alert / confirm / prompt，以及怎么答（默认确定；dialog: "dismiss" 取消）。
        var agent = false
        var dialogs: [[String: Any]] = []
        let dialogAccept: Bool
        let promptText: String?
        init(body: [String: Any], timeout: TimeInterval, completion: @escaping ([String: Any]) -> Void) {
            id = body["id"] ?? ""
            dialogAccept = (body["dialog"] as? String ?? "accept").lowercased() != "dismiss"
            promptText = body["promptText"] as? String ?? body["prompt_text"] as? String
            deadline = Date().addingTimeInterval(timeout)
            self.completion = completion
            isWrite = BrowserControlPolicy.writes.contains(body["action"] as? String ?? "")
            observeNavigation = body["observe"] as? Bool != false && ["open","back","forward","reload"].contains(body["action"] as? String ?? "")
        }
    }
    var webView: () -> WKWebView? = { nil }
    var isOpen: () -> Bool = { false }
    var openWorkspace: (_ focus: Bool) -> WKWebView? = { _ in nil }
    var closeWorkspace: () -> Void = {}
    var registerFilePreview: (String) -> [String: Any] = { _ in ["ok": false, "message": "文件预览暂时不可用。"] }
    var collaborationActive: (@escaping (Bool) -> Void) -> Void = { done in done(false) }
    var activityChanged: (Bool) -> Void = { _ in }
    var clicked: (WKWebView, Double, Double) -> Void = { BrowserClickFeedback.show(in: $0, x: $1, y: $2) }
    private let access: MaterialPreviewFileAccess
    private let world = WKContentWorld.world(name: "com.openclaw.super-pinkie.browser-control")
    private var requests: [UUID: Request] = [:]
    private var navigations: [ObjectIdentifier: (Request, ([String: Any]) -> Void)] = [:]
    private var userUntil = Date.distantPast
    private var activityGeneration = 0
    private var snapshotDirectory: URL?
    private var currentNavigation: ObjectIdentifier?
    // loadHTMLString installs a separate about:blank document. Its successful
    // commit must not replace the failed network destination for either caller.
    private var errorPageNavigation: WKNavigation?
    private(set) var failedPageURL: URL?
    private var navigationGeneration = 0
    private var mutatingRequest: UUID?
    private let agentPointer = BrowserAgentPointer(frame: .zero)
    private var lastNativeMousePoint: NSPoint?
    // 11-17：删除按钮的「确定删除吗？」被 WebKit 默认直接取消（没有实现对话框回调），删除永远不生效，
    // 模型只好换到看不见的后台浏览器。现在：碧琪 / Metre 自己的操作引起的对话框按它的要求自动答，并把内容带回结果；
    // 用户自己点出来的，弹正常的系统对话框。
    private var agentUntil = Date.distantPast
    private var lateDialogs: [[String: Any]] = []
    private var lastDialogAccept = true
    /// nil：不是碧琪的操作引起的，交给界面弹给用户。
    func answerDialog(kind: String, message: String, defaultText: String?) -> (accept: Bool, text: String?)? {
        let active = requests.values.filter { $0.agent && !$0.finished }.max { $0.createdAt < $1.createdAt }
        guard active != nil || agentUntil > Date() else { return nil }
        let accept = active?.dialogAccept ?? lastDialogAccept
        let text = active?.promptText ?? defaultText
        var entry: [String: Any] = ["kind": kind, "message": String(message.prefix(500)), "answer": accept ? "accept" : "dismiss"]
        if kind == "prompt", accept { entry["text"] = text ?? "" }
        if let active { active.dialogs.append(entry) } else { lateDialogs.append(entry); if lateDialogs.count > 10 { lateDialogs.removeFirst() } }
        return (accept, text)
    }
    init(access: MaterialPreviewFileAccess = MaterialPreviewFileAccess()) { self.access = access }
    // The user touching the browser no longer locks 碧琪 out or cancels its
    // running operation: accidental clicks were stopping real work. Both can
    // operate the page at the same time; userUntil stays in the past.
    func userDidInteract(now: Date = Date()) {}
    func stopTask() {
        for request in Array(requests.values) { finish(request, reason: "网页任务已暂停，请交还后重新观察。") }
    }
    func showErrorPage(_ html: String, error: NSError, in browser: WKWebView) {
        let failed = error.userInfo[NSURLErrorFailingURLErrorKey] as? URL
        failedPageURL = nil
        if let failed, ["http", "https"].contains(failed.scheme?.lowercased() ?? "") {
            failedPageURL = try? BrowserControlPolicy.validatedURL(failed.absoluteString, access: access)
        }
        errorPageNavigation = browser.loadHTMLString(html, baseURL: nil)
    }
    func reload(_ browser: WKWebView) -> WKNavigation? {
        if let failedPageURL { return browser.load(URLRequest(url: failedPageURL)) }
        return browser.reload()
    }
    func didStart(_ navigation: WKNavigation?) {
        navigationGeneration += 1
        currentNavigation = navigation.map(ObjectIdentifier.init)
        agentPointer.hide()
    }
    func didCommit(_ navigation: WKNavigation?) {
        if navigation !== errorPageNavigation {
            errorPageNavigation = nil
            failedPageURL = nil
        }
        guard let navigation, let (request, done) = navigations[ObjectIdentifier(navigation)], request.completesOnCommit, live(request) else { return }
        if request.waitsForDOM, let browser = webView() { waitForDOM(browser, request: request, done: done) }
        else { done(pageStatus()) }
    }
    private func waitForDOM(_ browser: WKWebView, request: Request, done: @escaping ([String: Any]) -> Void) {
        guard live(request) else { return }
        evaluate("document.readyState !== 'loading' && Boolean(document.body)", browser: browser, request: request) { [weak self, weak request] value in
            guard let self, let request, self.live(request) else { return }
            if value as? Bool == true { done(self.pageStatus()); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self, weak request] in
                guard let self, let request else { return }
                self.waitForDOM(browser, request: request, done: done)
            }
        }
    }
    func didFinish(_ navigation: WKNavigation?, error: Error? = nil) {
        if error == nil { BrowserLogins.keepSoon() }
        if let navigation, currentNavigation == ObjectIdentifier(navigation) { currentNavigation = nil }
        guard let navigation, let (request, done) = navigations.removeValue(forKey: ObjectIdentifier(navigation)), live(request) else { return }
        if let error { finish(request, reason: "页面没有加载成功：" + error.localizedDescription) }
        else { done(pageStatus()) }
    }
    func handle(_ body: [String: Any], userInitiated: Bool = false, completion: @escaping ([String: Any]) -> Void) {
        precondition(Thread.isMainThread)
        let action = body["action"] as? String ?? ""
        if userInitiated, BrowserControlPolicy.writes.contains(action) { userDidInteract() }
        // A caller that times out or aborts must also stop actionability retries
        // in the native process. Closing its socket alone cannot cancel WebKit.
        if action == "cancel", let target = body["requestId"] as? String {
            if let pending = requests.values.first(where: { $0.id as? String == target }) {
                finish(pending, reason: "浏览器操作已取消；请重新观察页面确认已完成的部分。")
            }
            completion(["id": body["id"] ?? "", "ok": true, "result": ["cancelled": true]])
            return
        }
        let timeout = BrowserControlPolicy.timeout(for: action, requestedMilliseconds: (body["timeoutMs"] as? NSNumber)?.doubleValue)
        let request = Request(body: body, timeout: timeout, completion: completion)
        request.agent = !userInitiated && action != "status"
        if request.agent { lastDialogAccept = request.dialogAccept }
        request.waitsForDOM = ["open", "back", "forward", "reload"].contains(action)
            && (body["waitUntil"] as? String ?? "domcontentloaded") != "load"
        request.completesOnCommit = (userInitiated && action == "show_file") || request.waitsForDOM
        requests[request.key] = request
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { [weak self, weak request] in
            guard let self, let request, !request.finished else { return }
            let waitMilliseconds = min(15_000, max(0, (body["ms"] as? NSNumber)?.doubleValue ?? 0))
            if action == "wait", body["ms"] != nil, ["text","selector","role","ref","name"].allSatisfy({body[$0] == nil}), waitMilliseconds <= timeout * 1000 {
                self.finish(request, result: ["waitedMs": waitMilliseconds])
                return
            }
            self.finish(request, reason: "等待浏览器操作超时，请确认页面状态后再试。")
        }
        if !userInitiated, BrowserControlPolicy.writes.contains(action), userUntil > Date() {
            finish(request, reason: "用户正在操作浏览器")
            return
        }
        let perform = { [weak self, weak request] in
            guard let self, let request, self.live(request) else { return }
            // Check again after the async collaboration probe: a user may have
            // clicked during that probe, before any browser write is dispatched.
            if !userInitiated, BrowserControlPolicy.writes.contains(action), self.userUntil > Date() {
                self.finish(request, reason: "用户正在操作浏览器")
                return
            }
            if request.isWrite {
                guard self.mutatingRequest == nil || self.mutatingRequest == request.key else {
                    self.finish(request, reason: "另一项浏览器操作正在执行，请等待完成后再操作。"); return
                }
                self.mutatingRequest = request.key
            }
            if !userInitiated && action != "status" { self.markActivity() }
            self.perform(action, body: body, request: request)
        }
        if !userInitiated, BrowserControlPolicy.writes.contains(action), BrowserControlPolicy.isChatGPT(webView()?.url) {
            collaborationActive { [weak self, weak request] active in
                guard let self, let request, self.live(request) else { return }
                if active { self.finish(request, reason: "ChatGPT 协作正在使用浏览器，请等协作结束后再操作。") }
                else { perform() }
            }
        } else { perform() }
    }
    private func live(_ request: Request) -> Bool { !request.finished && requests[request.key] != nil && Date() < request.deadline }
    private var panel: UploadPanel?
    private final class UploadPanel: NSObject, WKUIDelegate {
        weak var view: WKWebView?
        weak var previous: WKUIDelegate?
        var files: [URL] = []
        var origin: URL?
        func clear() {
            files = []
            if view?.uiDelegate === self { view?.uiDelegate = previous }
        }
        func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
            let url = frame.request.url
            let allowed = webView === view && url?.scheme == origin?.scheme && url?.host == origin?.host && url?.port == origin?.port && (parameters.allowsMultipleSelection || files.count == 1)
            let result = allowed && !files.isEmpty ? files : nil
            files = []
            completionHandler(result)
        }
    }
    private func finish(_ request: Request, result: [String: Any] = [:], reason: String? = nil) {
        guard !request.finished else { return }
        if request.key == mutatingRequest { panel?.clear(); panel = nil }
        request.finished = true
        requests.removeValue(forKey: request.key)
        if mutatingRequest == request.key { mutatingRequest = nil }
        if let navigation = request.navigation { navigations.removeValue(forKey: navigation) }
        if reason != nil { request.cancellation?() }
        request.cancellation = nil
        var dialogs = request.dialogs
        if request.agent {
            // 点完之后页面才用 setTimeout 弹的框也算这次操作的；再下一次操作的结果里带回去。
            agentUntil = Date().addingTimeInterval(4)
            dialogs = lateDialogs + dialogs
            lateDialogs.removeAll()
        }
        if let reason {
            var failure: [String: Any] = ["id": request.id, "ok": false, "reason": reason, "mayHaveExecuted": request.mayHaveExecuted, "nextAction": "snapshot-before-retry"]
            if !dialogs.isEmpty { failure["dialogs"] = dialogs }
            request.completion(failure)
        } else {
            var output = result
            if !dialogs.isEmpty { output["dialogs"] = dialogs }
            request.completion(["id": request.id, "ok": true, "result": output])
        }
    }
    private func markActivity() {
        activityGeneration += 1
        let generation = activityGeneration
        activityChanged(true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self, self.activityGeneration == generation else { return }
            if self.requests.isEmpty { self.activityChanged(false) }
            else { self.markActivity() }
        }
    }
    private func pageStatus() -> [String: Any] {
        let browser = webView()
        let url = failedPageURL ?? browser?.url
        // Preview tokens are bearer secrets, and never belong in tool output.
        let visibleURL = url?.scheme == "clekk-material" ? url?.lastPathComponent ?? "" : url?.absoluteString ?? ""
        return ["open": isOpen(), "loadFailed": failedPageURL != nil, "url": visibleURL, "title": browser?.title ?? "", "loading": browser?.isLoading ?? false,
                "canGoBack": browser?.canGoBack ?? false, "canGoForward": browser?.canGoForward ?? false,
                "capabilities":["nativePointer":browser?.responds(to:NSSelectorFromString("_simulateMouseMove:")) == true,"setSlider":"native-range"]]
    }
    private func navigation(_ navigation: WKNavigation?, browser: WKWebView, request: Request) {
        guard let navigation else { finish(request, reason: "浏览器没有开始导航，请再试一次。"); return }
        let key = ObjectIdentifier(navigation)
        currentNavigation = key
        request.navigation = key
        request.cancellation = { [weak self, weak browser] in
            if self?.currentNavigation == key { browser?.stopLoading() }
        }
        navigations[key] = (request, { [weak self, weak request] result in
            guard let self, let request else { return }
            if request.observeNavigation {
                self.evaluate(Self.domScript+"\n globalThis.__pinkieBrowserControl.run({action:'snapshot',compact:true});",browser:browser,request:request){observation in
                    self.finish(request,result:result.merging(["observation":observation ?? [:]]){_,value in value})
                }
            }else{self.finish(request, result: result)}
        })
    }
    private func evaluate(_ script: String, browser: WKWebView, request: Request, done: @escaping (Any?) -> Void) {
        guard live(request) else { return }
        browser.evaluateJavaScript(script, in: nil, in: world) { [weak self, weak request] result in
            guard let self, let request, self.live(request) else { return }
            switch result {
            case .success(let value): done(value)
            case .failure: self.finish(request, reason: "网页操作没有完成，请重新获取页面快照后再试。")
            }
        }
    }
    private func perform(_ action: String, body: [String: Any], request: Request) {
        if action == "status" { finish(request, result: pageStatus()); return }
        if action == "close" { closeWorkspace(); finish(request, result: ["open": false]); return }
        if action == "open" {
            do {
                let url = try BrowserControlPolicy.validatedURL(body["url"] as? String ?? "", access: access)
                guard let browser = openWorkspace(body["focus"] as? Bool ?? false) else { finish(request, reason: "App 浏览器暂时不可用。"); return }
                if url.isFileURL { navigation(browser.loadFileURL(url, allowingReadAccessTo: url), browser: browser, request: request) }
                else { navigation(browser.load(URLRequest(url: url)), browser: browser, request: request) }
            } catch { finish(request, reason: error.localizedDescription) }
            return
        }
        if action == "show_file" {
            let result = registerFilePreview(body["path"] as? String ?? "")
            guard result["ok"] as? Bool == true, let text = result["url"] as? String, let url = URL(string: text) else {
                finish(request, reason: result["message"] as? String ?? "文件预览没有打开。"); return
            }
            guard let browser = openWorkspace(body["focus"] as? Bool ?? false) else { finish(request, reason: "App 浏览器暂时不可用。"); return }
            navigation(browser.load(URLRequest(url: url)), browser: browser, request: request)
            return
        }
        guard let browser = webView(), isOpen() else { finish(request, reason: "请先用 open 打开 App 浏览器。"); return }
        if ["back", "forward", "reload"].contains(action) {
            let target: WKNavigation?
            if action == "back" { target = browser.canGoBack ? browser.goBack() : nil }
            else if action == "forward" { target = browser.canGoForward ? browser.goForward() : nil }
            else { target = reload(browser) }
            navigation(target, browser: browser, request: request)
            return
        }
        if action == "upload" {
            let args = body.filter { ["ref","selector","name","items","origin","directory"].contains($0.key) }
            guard let files = body["files"] as? [String], !files.isEmpty, let data = try? JSONSerialization.data(withJSONObject: args), let json = String(data:data,encoding:.utf8) else { finish(request,reason:"缺少文件。"); return }
            let grant = UploadPanel()
            grant.previous = browser.uiDelegate
            grant.view = browser
            grant.files = files.map { URL(fileURLWithPath:$0) }
            grant.origin = URL(string: body["origin"] as? String ?? "")
            panel = grant
            browser.uiDelegate = grant
            request.mayHaveExecuted = true
            let script = Self.domScript + "\n;(()=>{const c=globalThis.__pinkieBrowserControl,p=" + json + ",el=c.fileTarget(p),plan=c.filePlan(el,p);if(plan.reason)return plan.reason;if(plan.mode==='drop')return '请改用 Chromium 拖放。';el.click();return '';})()"
            evaluate(script,browser:browser,request:request) { [weak self] value in
                guard let self, self.live(request) else { return }
                if let reason=value as? String, !reason.isEmpty { self.finish(request,reason:reason); return }
                DispatchQueue.main.asyncAfter(deadline:.now()+0.8) {
                    guard self.live(request) else { return }
                    grant.clear()
                    self.evaluate("globalThis.__pinkieBrowserControl.fileReceipt()",browser:browser,request:request) { value in
                        self.finish(request,result:value as? [String:Any] ?? [:])
                    }
                }
            }
            return
        }
        if action == "eval" {
            guard BrowserControlPolicy.allowsEvaluation(on: browser.url, access: access) else {
                finish(request, reason: "自定义脚本只允许在本机服务或家目录的文件页面运行。"); return
            }
            guard let script = body["js"] as? String, !script.isEmpty, script.utf8.count <= 128 * 1024 else {
                finish(request, reason: "脚本为空或过长。"); return
            }
            evaluate(script, browser: browser, request: request) { [weak self, weak request] value in
                guard let self, let request else { return }
                self.finish(request, result: ["value": value ?? NSNull()])
            }
            return
        }
        if action == "screenshot" { screenshot(body, browser: browser, request: request); return }
        if ["move", "hover", "drag", "set_slider"].contains(action) || (action == "click" && ((body["input"] as? String) == "native" || body["x"] != nil || body["button"] != nil || body["clickCount"] != nil)) {
            performPointer(action, body: body, browser: browser, request: request); return
        }
        if action == "press", body["deskGuard"] as? Bool != true, let window = browser.window {
            let key = body["key"] as? String ?? ""
            let keys: [String: (UInt16, String)] = ["Enter": (36, "\r"), "Escape": (53, "\u{1b}"), "Tab": (48, "\t"),
                "ArrowLeft": (123, "\u{f702}"), "ArrowRight": (124, "\u{f703}"), "ArrowUp": (126, "\u{f700}"), "ArrowDown": (125, "\u{f701}")]
            guard let (code, characters) = keys[key],
                  let down = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                             windowNumber: window.windowNumber, context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code),
                  let up = NSEvent.keyEvent(with: .keyUp, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: window.windowNumber, context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code) else {
                finish(request, reason: "只支持回车、退出、制表和方向键。"); return
            }
            let deliver = { [weak self, weak request] in
                guard let self, let request, self.live(request) else { return }
                window.makeFirstResponder(browser)
                // Direct responder delivery keeps real editing/selection defaults,
                // without passing through the human-input NSEvent monitor.
                window.firstResponder?.keyDown(with: down)
                window.firstResponder?.keyUp(with: up)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { [weak self, weak request] in
                    guard let self, let request, self.live(request) else { return }
                    if key == "Tab" {
                        // macOS can exclude buttons from native Tab traversal.
                        // Only supply the missing default if the page did not
                        // handle the key and WebKit left focus unchanged.
                        let script = #"""
                        (()=>{const s=globalThis.__pinkieTabKey;if(s && !s.prevented && (document.activeElement===s.origin || document.activeElement===document.body)){const a=Array.from(document.querySelectorAll('a[href],button,input,textarea,select,[tabindex]')).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.disabled&&e.tabIndex>=0});a[(a.indexOf(s.origin)+1)%a.length]?.focus();}return true})()
                        """#
                        self.evaluate(script, browser: browser, request: request) { [weak self, weak request] _ in
                            guard let self, let request else { return }
                            self.finish(request, result: ["pressed": key])
                        }
                    } else { self.finish(request, result: ["pressed": key]) }
                }
            }
            if key == "Tab" {
                evaluate("(()=>{globalThis.__pinkieTabKey={origin:document.activeElement,prevented:false};document.addEventListener('keydown',e=>{if(e.key==='Tab')queueMicrotask(()=>{globalThis.__pinkieTabKey.prevented=e.defaultPrevented})},{once:true});return true})()", browser: browser, request: request) { _ in deliver() }
            } else { deliver() }
            return
        }
        if action == "wait" {
            let milliseconds = min(15_000, max(0, (body["ms"] as? NSNumber)?.doubleValue ?? 0))
            if body["text"] == nil && body["selector"] == nil && body["ref"] == nil && body["name"] == nil && body["role"] == nil {
                DispatchQueue.main.asyncAfter(deadline: .now() + milliseconds / 1000) { [weak self, weak request] in
                    guard let self, let request, self.live(request) else { return }
                    self.finish(request, result: ["waitedMs": milliseconds])
                }
            } else { waitForPage(body, browser: browser, request: request) }
            return
        }
        guard ["snapshot", "locate", "read", "click", "type", "select", "press", "scroll"].contains(action) else {
            finish(request, reason: "不支持这个浏览器操作。"); return
        }
        performDOM(action, body: body, browser: browser, request: request)
    }
    private func performDOM(_ action: String, body: [String: Any], browser: WKWebView, request: Request) {
        guard live(request) else { return }
        if BrowserControlPolicy.writes.contains(action), userUntil > Date() {
            finish(request, reason: "用户正在操作浏览器"); return
        }
        var params = body
        params.removeValue(forKey: "token")
        params["action"] = action
        guard let data = try? JSONSerialization.data(withJSONObject: params), let json = String(data: data, encoding: .utf8) else {
            finish(request, reason: "浏览器参数无效。"); return
        }
        if request.isWrite {request.mayHaveExecuted=true}
        evaluate(Self.domScript + "\n globalThis.__pinkieBrowserControl.run(" + json + ");", browser: browser, request: request) { [weak self, weak request] value in
            guard let self, let request else { return }
            let result = value as? [String: Any] ?? [:]
            if result["reason"] != nil {request.mayHaveExecuted=result["mayHaveExecuted"] as? Bool == true}
            let targetWait = min(5_000, max(0, (body["targetTimeoutMs"] as? NSNumber)?.doubleValue ?? 1_200)) / 1000
            if result["retryable"] as? Bool == true, Date().timeIntervalSince(request.createdAt) < targetWait {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self, weak request] in
                    guard let self, let request else { return }
                    self.performDOM(action, body: body, browser: browser, request: request)
                }
                return
            }
            if let reason = result["reason"] as? String { self.finish(request, reason: reason); return }
            if let pointer = result["pointer"] as? [String: Any] { self.agentPointer.show(in: browser, info: pointer, phase: action) }
            if action == "click", let x = result["x"] as? Double, let y = result["y"] as? Double { self.clicked(browser, x, y) }
            if ["click", "type", "select", "press", "scroll"].contains(action), body["observe"] as? Bool != false {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) { [weak self, weak request] in
                    guard let self, let request, self.live(request) else { return }
                    self.evaluate(Self.domScript + "\n globalThis.__pinkieBrowserControl.run({action:'snapshot',compact:true});", browser: browser, request: request) { observation in
                        self.finish(request, result: result.merging(["observation": observation ?? [:], "page": self.pageStatus()]) { _, new in new })
                    }
                }
            } else { self.finish(request, result: result) }
        }
    }
    private func deliverMouse(_ type: NSEvent.EventType, browser: WKWebView, point: NSPoint, recipient: NSView? = nil, count: Int = 1) -> NSView? {
        guard let window = browser.window, browser.bounds.contains(point) else { return nil }
        BrowserAgentActivation.hold(window)
        let parentPoint = browser.superview.map { browser.convert(point, to: $0) } ?? point
        guard let receiver = recipient ?? browser.hitTest(parentPoint),
              let event = NSEvent.mouseEvent(with: type, location: browser.convert(point, to: nil), modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
                eventNumber: 0, clickCount: type == .mouseMoved ? 0 : count, pressure: [.leftMouseDown,.rightMouseDown,.leftMouseDragged,.rightMouseDragged].contains(type) ? 1 : 0) else { return nil }
        if let cgEvent = event.cgEvent, let last = lastNativeMousePoint {
            cgEvent.setIntegerValueField(.mouseEventDeltaX, value: Int64((point.x-last.x).rounded()))
            cgEvent.setIntegerValueField(.mouseEventDeltaY, value: Int64(((point.y-last.y)*(browser.isFlipped ? 1 : -1)).rounded()))
        }
        // Deliver to WebKit's native responder. No global CGEvent posting,
        // system-cursor movement or synthetic DOM pointer dispatch is involved.
        switch type {
        case .mouseMoved:
            // WebKit intentionally receives moves through its tracking observer,
            // not NSResponder.mouseMoved. This guarded adapter is the entry used
            // by WebKit's own automation driver on macOS 13+. Never claim a hover
            // succeeded if the installed WebKit does not expose it.
            let move = NSSelectorFromString("_simulateMouseMove:")
            guard browser.responds(to: move) else { return nil }
            browser.perform(move, with: event)
        case .leftMouseDown: receiver.mouseDown(with: event)
        case .leftMouseUp: receiver.mouseUp(with: event)
        case .leftMouseDragged: receiver.mouseDragged(with: event)
        case .rightMouseDown: receiver.rightMouseDown(with: event)
        case .rightMouseUp: receiver.rightMouseUp(with: event)
        default: return nil
        }
        lastNativeMousePoint = point
        return receiver
    }
    private func finishPointer(_ request: Request, body: [String: Any], browser: WKWebView, result: [String: Any]) {
        guard live(request) else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self, weak request] in
            guard let self, let request, self.live(request) else { return }
            guard body["observe"] as? Bool != false else { self.finish(request, result: result); return }
            self.evaluate(Self.domScript + "\n globalThis.__pinkieBrowserControl.run({action:'snapshot',compact:true});", browser: browser, request: request) { observation in
                self.finish(request, result: result.merging(["observation": observation ?? [:], "page": self.pageStatus()]) { _, value in value })
            }
        }
    }
    private func performPointer(_ action: String, body: [String: Any], browser: WKWebView, request: Request) {
        guard live(request), userUntil <= Date() else { finish(request, reason: "用户正在操作浏览器"); return }
        guard browser.responds(to:NSSelectorFromString("_simulateMouseMove:")) else {finish(request,reason:"当前WebKit不支持独立鼠标输入，请使用快速控件操作或computer。");return}
        var params = body; params.removeValue(forKey: "token")
        params["action"] = "pointer-plan"; params["operation"] = action
        guard let data = try? JSONSerialization.data(withJSONObject: params), let json = String(data: data, encoding: .utf8) else { finish(request, reason: "鼠标参数无效。"); return }
        let plannedNavigation = navigationGeneration
        evaluate(Self.domScript + "\n globalThis.__pinkieBrowserControl.run(" + json + ");", browser: browser, request: request) { [weak self, weak request] value in
            guard let self, let request, self.live(request) else { return }
            guard self.navigationGeneration == plannedNavigation else { self.finish(request, reason: "页面已切换，请重新观察后操作。"); return }
            let result = value as? [String: Any] ?? [:]
            if result["retryable"] as? Bool == true,
               Date().timeIntervalSince(request.createdAt) < min(5_000,max(0,(body["targetTimeoutMs"] as? NSNumber)?.doubleValue ?? 1_200))/1000 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self, weak request] in
                    guard let self, let request else { return }; self.performPointer(action, body: body, browser: browser, request: request)
                }; return
            }
            if let reason = result["reason"] as? String { self.finish(request, reason: reason); return }
            guard self.userUntil <= Date(), browser.window != nil,
                  let x = result["x"] as? Double, let y = result["y"] as? Double,
                  let viewport = result["viewport"] as? [String: Any],
                  let width = viewport["width"] as? Double, let height = viewport["height"] as? Double,
                  width > 0, height > 0, x.isFinite, y.isFinite else {
                self.finish(request, reason: "浏览器窗口或目标位置已变化，尚未操作。"); return
            }
            let initialBounds = browser.bounds, initialURL = browser.url, initialNavigation = self.navigationGeneration
            func local(_ px: Double, _ py: Double) -> NSPoint {
                NSPoint(x: px * initialBounds.width / width, y: browser.isFlipped ? py * initialBounds.height / height : initialBounds.height-py*initialBounds.height/height)
            }
            var lastPoint = local(x,y), held: NSView?, down = false
            let right = (body["button"] as? String) == "right"
            let upType: NSEvent.EventType = right ? .rightMouseUp : .leftMouseUp
            let downType: NSEvent.EventType = right ? .rightMouseDown : .leftMouseDown
            let release = { [weak self, weak browser] in
                guard down, let self, let browser else { return }
                _ = self.deliverMouse(upType, browser: browser, point: lastPoint, recipient: held)
                down = false; held = nil
            }
            request.cancellation = release
            request.mayHaveExecuted = true
            browser.window?.acceptsMouseMovedEvents = true
            guard self.deliverMouse(.mouseMoved, browser: browser, point: lastPoint) != nil else {
                request.mayHaveExecuted = false; self.finish(request, reason: "目标不在浏览器可操作区域。"); return
            }
            self.agentPointer.show(in: browser, info: result, phase: action)
            if action == "move" || action == "hover" {
                if action == "hover", let ref=result["ref"] as? String {
                    self.verifyHover(request,body:body,browser:browser,ref:ref,result:["moved":true,"hovered":true,"input":"native","x":x,"y":y])
                }else{self.finishPointer(request, body: body, browser: browser, result: ["moved": true, "input": "native", "x": x, "y": y])};return
            }
            let counts = min(3,max(1,(body["clickCount"] as? NSNumber)?.intValue ?? 1))
            if action == "click" {
                for count in 1...counts {
                    guard self.live(request), self.userUntil <= Date(), browser.bounds == initialBounds else { release(); self.finish(request, reason: "鼠标操作已中断，请先观察页面。"); return }
                    browser.window?.makeFirstResponder(browser)
                    held = self.deliverMouse(downType, browser: browser, point: lastPoint, count: count); down = held != nil
                    guard down else { self.finish(request, reason: "鼠标按下未完成。"); return }
                    _ = self.deliverMouse(upType, browser: browser, point: lastPoint, recipient: held, count: count); down = false
                }
                self.clicked(browser,x,y)
                self.finishPointer(request, body: body, browser: browser, result: ["clicked": true, "input": "native", "clickCount": counts, "x": x, "y": y]); return
            }
            guard ["drag", "set_slider"].contains(action), !right, let to = result["to"] as? [String: Any], let tx = to["x"] as? Double, let ty = to["y"] as? Double else {
                self.finish(request, reason: "拖拽终点无效。"); return
            }
            let hold = (body["holdMs"] as? NSNumber)?.doubleValue ?? 0
            guard (0...5000).contains(hold), hold.rounded() == hold, hold == 0 || action == "drag",
                  request.deadline.timeIntervalSinceNow > (hold + ((body["durationMs"] as? NSNumber)?.doubleValue ?? 320))/1000 else {
                self.finish(request, reason: "长按时间不合法或剩余时间不足，尚未按下。"); return
            }
            browser.window?.makeFirstResponder(browser)
            held = self.deliverMouse(.leftMouseDown, browser: browser, point: lastPoint); down = held != nil
            guard down else { self.finish(request, reason: "拖拽按下未完成。"); return }
            let duration = min(1500,max(100,(body["durationMs"] as? NSNumber)?.doubleValue ?? 320))/1000
            let steps = min(80,max(6,Int(ceil(duration*60))))
            func step(_ index: Int) {
                guard self.live(request), self.userUntil <= Date(), browser.bounds == initialBounds,
                      browser.url == initialURL, self.navigationGeneration == initialNavigation else {
                    release(); if !request.finished { self.finish(request, reason: "拖拽已中断，已完成部分可能生效，请先观察页面。"); }; return
                }
                let t = Double(index)/Double(steps), px = x+(tx-x)*t, py = y+(ty-y)*t
                lastPoint = local(px,py)
                guard self.deliverMouse(.leftMouseDragged, browser: browser, point: lastPoint, recipient: held) != nil else {
                    release(); self.finish(request, reason: "拖拽目标离开可操作区域。"); return
                }
                var feedback = result; feedback["x"] = px; feedback["y"] = py; feedback.removeValue(forKey: "rect")
                self.agentPointer.show(in: browser, info: feedback, phase: "drag")
                if index < steps { DispatchQueue.main.asyncAfter(deadline: .now()+duration/Double(steps)) { step(index+1) } }
                else {
                    release()
                    if action == "set_slider" {
                        self.verifySlider(request,body:body,browser:browser,plan:result)
                    } else {
                        self.finishPointer(request, body: body, browser: browser, result: ["dragged": true, "input": "native", "from": ["x":x,"y":y], "to": ["x":tx,"y":ty]])
                    }
                }
            }
            func beginMotion() {
                DispatchQueue.main.asyncAfter(deadline: .now()+duration/Double(steps)) { step(1) }
            }
            guard hold > 0 else { beginMotion(); return }
            DispatchQueue.main.asyncAfter(deadline: .now()+hold/1000) {
                guard self.live(request), self.userUntil <= Date(), self.navigationGeneration == initialNavigation else {
                    release(); self.finish(request, reason: "长按中断，请重新观察。"); return
                }
                var check = body
                check.removeValue(forKey: "token")
                check["action"] = "drag-check"; check["plan"] = result
                guard let data = try? JSONSerialization.data(withJSONObject: check), let json = String(data: data, encoding: .utf8) else {
                    self.finish(request, reason: "无法确认拖动目标。"); return
                }
                self.evaluate(Self.domScript + "\n globalThis.__pinkieBrowserControl.run(" + json + ");", browser: browser, request: request) { value in
                    guard (value as? [String: Any])?["stable"] as? Bool == true else {
                        self.finish(request, reason: "按住期间网页目标已变化，请重新观察。"); return
                    }
                    beginMotion()
                }
            }
        }
    }
    private func verifySlider(_ request: Request, body: [String: Any], browser: WKWebView, plan: [String: Any], attempts: Int = 0) {
        guard live(request), userUntil <= Date(), let slider = plan["slider"] as? [String: Any],
              let target = slider["target"] as? Double, let tolerance = slider["tolerance"] as? Double,
              let ref = plan["ref"] as? String,
              let data = try? JSONSerialization.data(withJSONObject:["action":"slider-value","ref":ref,"focus":true]),let json = String(data:data,encoding:.utf8) else {
            finish(request,reason:"滑杆状态变化，请重新观察。");return
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+0.05) { [weak self, weak request] in
            guard let self, let request, self.live(request) else { return }
            self.evaluate(Self.domScript+"\n globalThis.__pinkieBrowserControl.run("+json+");",browser:browser,request:request) { observed in
                guard self.live(request), let values = (observed as? [String:Any])?["slider"] as? [String:Any],let value=values["value"] as? Double else {
                    self.finish(request,reason:"滑杆已变化，请先重新观察。");return
                }
                if abs(value-target)<=max(0.000001,tolerance) {
                    self.finishPointer(request,body:body,browser:browser,result:["changed":true,"input":"native","sliderValue":value,"targetValue":target,"requestedValue":slider["requested"] ?? target,"adjustments":attempts]);return
                }
                guard attempts<4, (values["step"] as? Double ?? 0)>0, let window=browser.window else {
                    self.finish(request,reason:"滑杆实际值为 \(value)，未达到目标 \(target)；请根据新观察继续。");return
                }
                let up = value<target, key:UInt16 = up ? 126:125, character = up ? "\u{f700}":"\u{f701}"
                for type:NSEvent.EventType in [.keyDown,.keyUp] {
                    if let event=NSEvent.keyEvent(with:type,location:.zero,modifierFlags:[.function,.numericPad],timestamp:ProcessInfo.processInfo.systemUptime,windowNumber:window.windowNumber,context:nil,characters:character,charactersIgnoringModifiers:character,isARepeat:false,keyCode:key) {
                        window.sendEvent(event)
                    }
                }
                self.verifySlider(request,body:body,browser:browser,plan:plan,attempts:attempts+1)
            }
        }
    }
    private func verifyHover(_ request: Request, body: [String: Any], browser: WKWebView, ref: String, result: [String: Any]) {
        guard live(request),let data=try? JSONSerialization.data(withJSONObject:["action":"pointer-state","ref":ref]),let json=String(data:data,encoding:.utf8)else{return}
        DispatchQueue.main.asyncAfter(deadline:.now()+0.06){[weak self,weak request]in
            guard let self,let request,self.live(request)else{return}
            self.evaluate(Self.domScript+"\n globalThis.__pinkieBrowserControl.run("+json+");",browser:browser,request:request){value in
                let observed=value as? [String:Any] ?? [:]
                if observed["hovered"] as? Bool == true {self.finishPointer(request,body:body,browser:browser,result:result);return}
                if observed["reason"] == nil,request.hoverAttempts<4,self.userUntil <= Date(){request.hoverAttempts+=1;self.performPointer("hover",body:body,browser:browser,request:request);return}
                self.finish(request,reason:"页面未确认悬停状态，请先观察页面再继续。")
            }
        }
    }
    private func waitForPage(_ body: [String: Any], browser: WKWebView, request: Request) {
        var params = body
        params.removeValue(forKey: "token")
        params["action"] = "wait"
        guard live(request), let data = try? JSONSerialization.data(withJSONObject: params),
              let json = String(data: data, encoding: .utf8) else { return }
        let script = Self.domScript + "\n globalThis.__pinkieBrowserControl.run(" + json + ");"
        evaluate(script, browser: browser, request: request) { [weak self, weak request] value in
            guard let self, let request, self.live(request) else { return }
            let result = value as? [String: Any] ?? [:]
            if result["matched"] as? Bool == true { self.finish(request, result: ["matched": true]); return }
            if let reason = result["reason"] as? String { self.finish(request, reason: reason); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self, weak request] in
                guard let self, let request, self.live(request) else { return }
                self.waitForPage(body, browser: browser, request: request)
            }
        }
    }
    private func screenshot(_ body: [String: Any], browser: WKWebView, request: Request) {        let capture = { [weak self, weak request] (width: Double, height: Double, restore: (() -> Void)?) in
            guard let self, let request, self.live(request) else { restore?(); return }
            guard width > 0, height > 0, width <= 16384, height <= 16384, width * height <= 64_000_000 else {
                restore?()
                self.finish(request, reason: "页面太大，请使用可见区域截图。"); return
            }
            let configuration = WKSnapshotConfiguration()
            configuration.rect = NSRect(x: 0, y: 0, width: width, height: height)
            configuration.snapshotWidth = NSNumber(value: width)
            browser.takeSnapshot(with: configuration) { [weak self, weak request] image, _ in
                restore?()
                guard let self, let request, self.live(request) else { return }
                guard let image, let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                      let png = bitmap.representation(using: .png, properties: [:]) else {
                    self.finish(request, reason: "浏览器截图失败，请稍后再试。"); return
                }
                do {
                    let directory: URL
                    if let existing = self.snapshotDirectory { directory = existing }
                    else {
                        directory = URL(fileURLWithPath: "/tmp", isDirectory: true).appendingPathComponent("pinkie-snapshot-" + UUID().uuidString.lowercased(), isDirectory: true)
                        guard Darwin.mkdir(directory.path, 0o700) == 0 else { throw BrowserControlPolicy.error("截图目录创建失败。") }
                        self.snapshotDirectory = directory
                    }
                    let path = directory.appendingPathComponent(UUID().uuidString.lowercased() + ".png")
                    try png.write(to: path, options: .atomic)
                    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path.path)
                    let zoom=max(0.01,Double(browser.pageZoom))
                    self.finish(request, result: ["path": path.path, "width": bitmap.pixelsWide, "height": bitmap.pixelsHigh,
                        "coordinateSpace":body["fullPage"] as? Bool == true ? "document-image":"viewport-css",
                        "viewport":["width":Double(browser.bounds.width)/zoom,"height":Double(browser.bounds.height)/zoom],"message": "用 image 工具查看"])
                } catch { self.finish(request, reason: "截图文件保存失败。") }
            }
        }
        if body["fullPage"] as? Bool == true {
            evaluate("({width: Math.max(document.documentElement.scrollWidth, innerWidth), height: Math.max(document.documentElement.scrollHeight, innerHeight), x:scrollX, y:scrollY})", browser: browser, request: request) { [weak self, weak request] value in
                guard let self, let request, self.live(request) else { return }
                let size = value as? [String: Any] ?? [:]
                let width = (size["width"] as? NSNumber)?.doubleValue ?? 0
                let height = (size["height"] as? NSNumber)?.doubleValue ?? 0
                guard width > 0, height > 0, width <= 16384, height <= 16384, width * height <= 64_000_000 else {
                    self.finish(request, reason: "页面太大，请使用可见区域截图。"); return
                }
                let original = browser.frame
                let originalURL = browser.url
                let originalUserUntil = self.userUntil
                let x = (size["x"] as? NSNumber)?.doubleValue ?? 0
                let y = (size["y"] as? NSNumber)?.doubleValue ?? 0
                var restored = false
                let restore = { [weak self, weak browser] in
                    guard !restored, let browser else { return }
                    restored = true
                    browser.frame = original
                    browser.superview?.layoutSubtreeIfNeeded()
                    if let self, browser.url == originalURL, self.userUntil == originalUserUntil {
                        browser.evaluateJavaScript("window.scrollTo(\(x),\(y));", in: nil, in: self.world) { _ in }
                    }
                }
                request.cancellation = restore
                // WebKit omits unpainted content outside its current bounds.
                // Expanding the rendering viewport first makes the full-page
                // image real; every exit restores the frame and scroll point.
                browser.frame = NSRect(origin: original.origin, size: NSSize(width: width, height: height))
                browser.evaluateJavaScript("window.scrollTo(0,0);", in: nil, in: self.world) { _ in }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { capture(width, height, restore) }
            }
        } else { capture(Double(browser.bounds.width), Double(browser.bounds.height), nil) }
    }
    // Generated from BrowserControl.js; the contract test checks byte parity.
    private static let domScript = #"""
    /* Pinkie browser control v3. Embedded into BrowserControl.swift; no external
     * browser, account, executable page snippets or background polling required.
     * Community design references: agent-browser snapshot refs; Playwright MCP
     * structured observations. This implementation targets the existing WKWebView.
     */
    (() => {
      'use strict';
      if (globalThis.__pinkieBrowserControl?.version === 3) return;
      const selector = 'a[href],button,input:not([type="hidden"]),textarea,select,summary,label[for],[contenteditable="true"],[onclick],[tabindex]:not([tabindex="-1"]),[role="button"],[role="link"],[role="textbox"],[role="searchbox"],[role="combobox"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[role="option"],[role="slider"],[role="spinbutton"],[role="treeitem"]';
      const page = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2,7);
      const state = {refs:new Map(), ids:new WeakMap(), seq:0, revision:0, fingerprint:'', stable:new Map()};
      const clean = (v,n=240) => String(v??'').replace(/\s+/g,' ').trim().slice(0,n);
      const bound = (v,d,max) => Math.max(1,Math.min(max,Number(v)||d));
      const role = el => el.getAttribute('role') || ({A:'link',BUTTON:'button',TEXTAREA:'textbox',SELECT:'combobox',SUMMARY:'button',LABEL:'label',INPUT:({checkbox:'checkbox',radio:'radio',button:'button',submit:'button',search:'searchbox',range:'slider',number:'spinbutton'}[el.type]||'textbox')}[el.tagName]) || (el.isContentEditable?'textbox':'button');
      function name(el) {
        const explicit=el.getAttribute('aria-label');if(explicit)return clean(explicit);
        const labels=el.getAttribute('aria-labelledby');if(labels){const text=labels.split(/\s+/).map(id=>el.ownerDocument.getElementById(id)?.textContent||'').join(' ');if(clean(text))return clean(text);}
        return clean(el.labels?.[0]?.textContent || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.textContent || (['button','submit'].includes(el.type)?el.value:''));
      }
      function geometry(el,viewport=false) {
        if(!el?.isConnected || el.closest?.('[hidden],[inert],[aria-hidden="true"]'))return null;
        const rect=el.getBoundingClientRect(),win=el.ownerDocument.defaultView;
        if(!rect.width||!rect.height||!win)return null;
        if(viewport&&(rect.bottom<=0||rect.right<=0||rect.top>=win.innerHeight||rect.left>=win.innerWidth))return null;
        const style=win.getComputedStyle(el);
        if(style.visibility==='hidden'||style.visibility==='collapse'||style.display==='none'||Number(style.opacity)===0)return null;
        if(typeof el.checkVisibility==='function'&&!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return null;
        return rect;
      }
      function refFor(el) {let ref=state.ids.get(el);if(!ref){ref=page+'e'+(++state.seq);state.ids.set(el,ref);state.refs.set(ref,el);}return ref;}
      function prune() {if(state.refs.size>600)for(const [ref,el]of state.refs)if(!el.isConnected)state.refs.delete(ref);if(state.stable.size>64)state.stable.clear();}
      function walk(root,visit,{maxNodes=14000}={}) {
        const seen=new Set();let nodes=0,truncated=false,stopped=false;
        function descend(current,depth) {
          if(!current||seen.has(current)||stopped||depth>12)return;seen.add(current);
          const doc=current.ownerDocument||current,walker=doc.createTreeWalker(current,1);
          let el=current.nodeType===1?current:walker.nextNode();
          while(el&&!stopped){
            if(++nodes>maxNodes){truncated=stopped=true;break;}
            if(visit(el)===false){truncated=stopped=true;break;}
            if(el.shadowRoot)descend(el.shadowRoot,depth+1);
            if(el.tagName==='IFRAME'){try{if(el.contentDocument?.documentElement&&geometry(el))descend(el.contentDocument,depth+1);}catch{}}
            el=walker.nextNode();
          }
        }
        descend(root,0);return {nodes,truncated};
      }
      function readText(root,maxChars) {
        if(!root)return '';
        const output=[],doc=root.ownerDocument||root,walker=doc.createTreeWalker(root,4);let n,count=0,size=0,previous;
        const visible=new WeakMap();
        while((n=walker.nextNode())&&count++<18000&&size<maxChars){const el=n.parentElement;if(!el||el.closest('script,style,noscript,template,svg,[hidden],[inert],[aria-hidden="true"]'))continue;
          const value=clean(n.nodeValue,maxChars-size);if(!value)continue;
          if(!visible.has(el))visible.set(el,Boolean(geometry(el)));if(!visible.get(el))continue;
          const sep=previous===el?' ':'\n';output.push(sep+value);size+=sep.length+value.length;previous=el;
        }
        return output.join('').trim().slice(0,maxChars);
      }
      function textRoot() {return [...document.querySelectorAll('main,article,[role="main"]')].find(el=>geometry(el))||document.body;}
      // Explicit draft calls only. Never infer "empty" from a normalized,
      // truncated or protected value. No focus, keyboard, scroll or submission.
      function draftField(el) {
        if(el.ownerDocument!==document || !(el.tagName==='TEXTAREA'||(el.tagName==='INPUT'&&el.type==='text')) ||
           el.matches(':disabled,[readonly],[aria-readonly="true"],[aria-disabled="true"]') ||
           !geometry(el,true) || el===document.activeElement || clean(el.value,200)!==el.value)return false;
        return !/密码|口令|验证码|卡号|密钥|token|pass(?:word|code)|secret|cc-|card.?number|one.time|\botp\b|cvc|cvv/i.test(
          [name(el),el.name,el.id,el.autocomplete,el.placeholder].join(' '));
      }
      function snapshot(p={}) {
        const start=performance.now(),compact=p.compact!==false,limit=bound(p.maxElements,compact?80:200,300),maxChars=bound(p.maxChars,compact?2400:12000,30000),elements=[],frames=[];let optionBudget=32;
        const target=(p.ref||p.selector)?resolve(p):{el:document};if(target.reason)return target;
        const stats=walk(target.el,el=>{if(el.tagName==='IFRAME'&&geometry(el,p.scope!=='page')){let accessible=false;try{accessible=Boolean(el.contentDocument);}catch{}frames.push({ref:refFor(el),title:name(el),accessible});}if(!el.matches(selector))return;const r=geometry(el,p.scope!=='page');if(!r)return;
          const item={ref:refFor(el),role:role(el),name:name(el)};
          if(el.disabled||el.getAttribute('aria-disabled')==='true')item.disabled=true;
          if('checked'in el&&['checkbox','radio'].includes(el.type))item.checked=el.checked;
          if(['INPUT','TEXTAREA','SELECT'].includes(el.tagName)&&el.type!=='password')item.value=clean(el.value,200);
          if(el.type==='password')item.protected=true;
          if(p.draftCheck && item.role==='textbox' && draftField(el)){item.draftReady=true;item.draftMax=el.maxLength;}
          if(el.type==='range')item.slider=sliderMetrics(el);
          if(el.tagName==='SELECT'){
            const options=el.options,shown=Array.from({length:Math.min(options.length,12,optionBudget)},(_,i)=>options[i]);optionBudget-=shown.length;
            item.options=shown.map(o=>({value:clean(o.value,80),label:clean(o.label,72),...(o.disabled?{disabled:true}:{})}));
            if(options.length>shown.length)item.optionsTruncated=true;
          }
          if(p.includeRects)item.rect={x:r.x,y:r.y,width:r.width,height:r.height};
          elements.push(item);if(elements.length>=limit)return false;
        });
        const root=target.el===document?textRoot():target.el;
        const text=p.includeText===false?'':readText(root,maxChars),fingerprint=JSON.stringify([p.scope||'viewport',text,elements,frames]);
        if(fingerprint!==state.fingerprint){state.revision++;state.fingerprint=fingerprint;}
        const snapshotId=page+':'+state.revision,unchanged=p.since===snapshotId;prune();
        return {title:document.title,snapshotId,readyState:document.readyState,scope:p.scope==='page'?'page':'viewport',text:unchanged?'':text,elements:unchanged?[]:elements,frames:unchanged?[]:frames,unchanged,truncated:stats.truncated,scannedNodes:stats.nodes,elementCount:elements.length,durationMs:Math.round((performance.now()-start)*10)/10};
      }
      function locate(p) {
        const matches=[],limit=bound(p.limit,8,40),needle=clean(p.name||p.text||'',500).toLocaleLowerCase();
        const stats=walk(document,el=>{if(p.selector?!el.matches(p.selector):!el.matches(selector))return;if(p.role&&role(el)!==p.role)return;
          const value=name(el),text=value.toLocaleLowerCase();if(needle&&(p.exact?text!==needle:!text.includes(needle)))return;
          const rect=geometry(el);if(!rect)return;matches.push({ref:refFor(el),role:role(el),name:value,inViewport:Boolean(geometry(el,true))});if(matches.length>=limit)return false;
        });
        return {matches,ambiguous:matches.length>1,truncated:stats.truncated,scannedNodes:stats.nodes};
      }
      function resolve(p) {
        if(p.ref){const el=state.refs.get(p.ref);if(!el?.isConnected)return {reason:'元素引用已失效，请重新 snapshot 或 locate；没有执行操作。',code:'stale-ref'};return {el};}
        if(p.selector){const found=[];walk(document,el=>{if(el.matches(p.selector)){found.push(el);if(found.length>1)return false;}});if(found.length>1)return {reason:'selector 匹配了多个控件，请使用唯一 ref 或更具体的 selector。'};return found[0]?{el:found[0]}:{reason:'目标控件还没有出现。',retryable:true};}
        if(p.name||p.role){const found=locate({...p,limit:2});if(found.matches.length!==1)return {reason:found.matches.length?'有多个同名控件，请用快照 ref 明确目标。':'目标控件还没有出现。',retryable:!found.matches.length};return {el:state.refs.get(found.matches[0].ref)};}
        if(Number.isFinite(p.x)&&Number.isFinite(p.y))return {el:document.elementFromPoint(p.x,p.y)};
        return {reason:'请提供快照 ref、selector 或唯一的 role/name。'};
      }
      function point(el) {
        const win=el.ownerDocument.defaultView,box=r=>({x:(Math.max(0,r.left)+Math.min(win.innerWidth,r.right))/2,y:(Math.max(0,r.top)+Math.min(win.innerHeight,r.bottom))/2,r});
        const full=box(el.getBoundingClientRect()),rects=el.getClientRects?.();
        if(rects&&rects.length>1&&!hitTest(el,full.x,full.y))for(const r of rects)if(r.width>0&&r.height>0&&r.right>0&&r.left<win.innerWidth&&r.bottom>0&&r.top<win.innerHeight){const c=box(r);if(hitTest(el,c.x,c.y))return c;}
        return full;
      }
      function includes(el,hit) {for(let n=hit;n;n=n.parentElement||n.getRootNode?.().host)if(n===el)return true;return false;}
      function hitTest(el,x,y) {
        const root=el.getRootNode(),hit=(root.elementFromPoint?.(x,y)||el.ownerDocument.elementFromPoint(x,y));
        if(!includes(el,hit)&&!(root.host&&hit===root.host))return null;
        let win=el.ownerDocument.defaultView,px=x,py=y,sx=1,sy=1;
        try {while(win.frameElement){const frame=win.frameElement,rect=frame.getBoundingClientRect(),fx=rect.width/frame.offsetWidth,fy=rect.height/frame.offsetHeight;px=rect.left+(px+frame.clientLeft)*fx;py=rect.top+(py+frame.clientTop)*fy;sx*=fx;sy*=fy;const cover=frame.ownerDocument.elementFromPoint(px,py);if(!includes(frame,cover))return null;win=win.parent;}}
        catch{return null;}
        return {x:px,y:py,sx,sy};
      }
      function targetPoint(el,p={}) {
        const center=point(el);
        if(!p.ref&&!p.selector&&!p.name&&!p.role&&Number.isFinite(p.x)&&Number.isFinite(p.y))return {...center,x:p.x,y:p.y};
        return center;
      }
      function pointerInfo(el,p={}) {
        const {x,y,r}=targetPoint(el,p),hit=hitTest(el,x,y);
        if(!hit)return null;
        return {x:hit.x,y:hit.y,rect:{x:hit.x-(x-r.left)*hit.sx,y:hit.y-(y-r.top)*hit.sy,width:r.width*hit.sx,height:r.height*hit.sy},viewport:{width:innerWidth,height:innerHeight}};
      }
      function sliderMetrics(el) {
        if(el.tagName!=='INPUT'||el.type!=='range')return null;
        const parsedMin=Number(el.min||0),parsedMax=Number(el.max||100),parsedStep=Number(el.step||1);
        const min=Number.isFinite(parsedMin)?parsedMin:0,max=Number.isFinite(parsedMax)?parsedMax:100,value=Number(el.value),step=el.step==='any'?0:Number.isFinite(parsedStep)&&parsedStep>0?parsedStep:1,style=el.ownerDocument.defaultView.getComputedStyle(el);
        const vertical=style.writingMode.startsWith('vertical')||String(style.webkitAppearance).includes('vertical');
        const reverse=vertical?(style.writingMode.startsWith('vertical')?style.direction==='rtl':true):style.direction==='rtl';
        return {min,max,value,step,orientation:vertical?'vertical':'horizontal',reverse};
      }
      function pointerPlan(p) {
        const target=resolve(p);if(target.reason)return target;
        const el=target.el;if(!el||!geometry(el))return {reason:'目标暂时不可见。',retryable:true};
        el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
        if(['click','drag','set_slider'].includes(p.operation)&&(el.disabled||el.getAttribute('aria-disabled')==='true'))return {reason:'目标控件暂时不可用。',retryable:true};
        let slider,sliderFrom,sliderTo;
        if(p.operation==='set_slider'){
          slider=sliderMetrics(el);
          if(!slider)return {reason:'set_slider适用于原生range滑杆；自定义滑杆请用drag和回读数值。'};
          const requested=Number(p.sliderValue);if(!Number.isFinite(requested)||requested<slider.min||requested>slider.max||slider.max<=slider.min)return {reason:'滑杆目标超出有效范围。'};
          const r=el.getBoundingClientRect(),vertical=slider.orientation==='vertical',length=vertical?r.height:r.width,inset=Math.min(8,length/8);
          const target=slider.step>0?Math.min(slider.max,slider.min+Math.round((requested-slider.min)/slider.step)*slider.step):requested;
          const spot=value=>{let ratio=(value-slider.min)/(slider.max-slider.min);if(slider.reverse)ratio=1-ratio;return vertical?{x:r.left+r.width/2,y:r.top+inset+ratio*(length-2*inset)}:{x:r.left+inset+ratio*(length-2*inset),y:r.top+r.height/2};};
          sliderFrom=spot(slider.value);sliderTo=spot(target);slider={...slider,target,requested,tolerance:slider.step>0?slider.step*.49:(slider.max-slider.min)/Math.max(1,length)*1.5};
        }
        const info=pointerInfo(el,sliderFrom||p);if(!info)return {reason:'目标被其他内容遮住，尚未操作。',retryable:true};
        const id=String(p.id||'pointer'),old=state.stable.get(id);
        if(['click','drag','set_slider'].includes(p.operation)){
          const value={el,x:info.x,y:info.y,w:info.rect.width,h:info.rect.height};state.stable.set(id,value);
          if(!old||old.el!==el||['x','y','w','h'].some(k=>Math.abs(old[k]-value[k])>1))return {reason:'目标位置还在变化，等待稳定。',retryable:true};
          state.stable.delete(id);
        }
        let to;
        if(sliderTo){to=pointerInfo(el,sliderTo);if(!to)return {reason:'滑杆终点被遮挡，尚未操作。'};}
        if(p.operation==='drag'){
          const endParams={ref:p.toRef,selector:p.toSelector,name:p.toName,role:p.toRole,exact:p.toExact,x:p.toX,y:p.toY},end=resolve(endParams);
          if(end.reason)return end;
          if (p.deskGuard && sensitive({...endParams,operation:'drag'})) return {reason:'拖拽终点需要本人确认，请接管。',code:'handoff'};
          if(!end.el || end.el.disabled || end.el.getAttribute('aria-disabled')==='true' || !geometry(end.el,true))return {reason:'拖拽终点不在当前可见区域，请先滚动后重新定位。'};
          to=pointerInfo(end.el,endParams);if(!to)return {reason:'拖拽终点被遮挡，尚未按下鼠标。'};
          if(p.holdMs)to.ref=refFor(end.el);
        }
        return {...info,...(to?{to}:{}),...(slider?{slider}:{}),ref:refFor(el),documentToken:page};
      }
      // Never scroll or resolve a replacement by name while the button is down.
      function dragCheck(p) {
        const {plan}=p;
        for(const [point,coords] of [[plan,{x:p.x,y:p.y}],[plan.to,{x:p.toX,y:p.toY}]]){
          const el=state.refs.get(point.ref);
          if(!el?.isConnected || el.disabled || el.getAttribute('aria-disabled')==='true' ||
             (p.deskGuard && sensitive({operation:'drag',ref:point.ref})))return {stable:false};
          const hit=pointerInfo(el,coords);
          if(!hit || Math.abs(hit.x-point.x)>1 || Math.abs(hit.y-point.y)>1)return {stable:false};
        }
        return {stable:true};
      }
      function key(el,value) {
        const codes={Enter:13,Escape:27,Tab:9,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40};if(!(value in codes))return false;
        const win=el.ownerDocument.defaultView,event=new win.KeyboardEvent('keydown',{key:value,code:value,keyCode:codes[value],which:codes[value],bubbles:true,cancelable:true,composed:true});
        const allowed=el.dispatchEvent(event);el.dispatchEvent(new win.KeyboardEvent('keyup',{key:value,code:value,bubbles:true,composed:true}));
        if(value==='Enter'&&allowed){const form=el.closest('form');form?.requestSubmit?.();}
        return true;
      }
      // A manual handoff never replays a pending click. Resolve the actual node,
      // including coordinate targets, rather than trusting a model-provided label.
      function sensitive(p) {
        const op=p.operation || p.action;
        if (!['click','press','type','drag'].includes(op)) return false;
        const current=op==='press' && !p.ref && !p.selector && !p.name;
        const el=current ? document.activeElement : resolve(p).el;
        if(!el) return false;
        if (op==='type' && (el.type==='password'||/one-time-code|cc-number|cc-csc/.test(el.autocomplete))) return true;
        if ((op==='type'&&p.submit)||(op==='press'&&p.key==='Enter'&&el.closest('form'))) return true;
        if (op==='type'||(op==='press'&&p.key!=='Enter')) return false;
        const button=el.closest('a,button,input,[role="button"],[role="menuitem"],[onclick]') || el;
        return (button.type==='submit' && !!button.form) ||
          /付款|支付|下单|购买|转账|汇款|充值|提交|确认订单|删除|清空|注销|永久移除|发帖|发送邮件|\b(pay|purchase|checkout|delete|submit|place order|transfer|send money|buy now)\b/i.test(name(button));
      }
      function applyDraft(p) {
        const d=p.draftWrite;
        if(!d || p.submit || typeof d.value!=='string'||!d.value.trim()||d.value.length>180||
           d.url!==location.href || typeof d.name!=='string' || !d.name || !p.ref)
          return {reason:'草稿目标未确认。'};
        const now=snapshot({draftCheck:true,scope:'page',maxElements:120,maxChars:4200});
        const matches=now.elements.filter(e=>e.name===d.name && e.role==='textbox');
        const el=state.refs.get(p.ref);
        if(now.truncated || now.frames.length || now.snapshotId!==d.snapshotId || matches.length!==1 ||
           matches[0].ref!==p.ref || !matches[0].draftReady || !el || !draftField(el) || el.value!=='' ||
           (el.maxLength>=0 && d.value.length>el.maxLength))return {draftChanged:true};
        const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(el,d.value);
        el.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:d.value}));
        return {draftWritten:true};
      }
      const statusSelector='[role=status],[role=alert],[aria-live],output,[role=dialog],.error';
      const completedText=/已上传|上传(成功|完成)|附件已添加|\buploaded\b|upload complete/i;
      function auditFiles(p) {
        const groups=[],status=[],progress=[],recipients=[],extra=[],chips=[],fresh=[];
        const visible=el=>!!geometry(el);
        const picked=state.attachments||new Map();
        const meta=list=>Array.from(list||[],f=>({name:f.name,size:f.size}));
        const controls=walk(document,el=>{
          if(el.matches('input[type=file]')&&el.files.length&&!picked.has(el))extra.push(true);
          if(!visible(el))return;
          if(el.matches(statusSelector)){
            const value=clean(el.innerText,300),old=state.priorStatus?.get(el);
            status.push(value);
            if(!old||old.value!==value||old.node!==el.firstChild)fresh.push(value);
          }
          if(el.matches('[data-filename],[data-file-name]'))chips.push(el.dataset.filename||el.dataset.fileName);
          if(el.matches('progress,[role=progressbar]'))progress.push(Math.round(100*(el.value??el.getAttribute('aria-valuenow'))/(el.max||el.getAttribute('aria-valuemax')||100)));
          if(el.matches('[contenteditable],input,textarea,[data-email],[role=option]')&&
            /收件人|抄送|密送|recipient|\b(to|cc|bcc)\b|e-?mail/i.test([name(el),el.name,el.type,el.getAttribute('aria-label')].join(' ').trim()))
            recipients.push(clean(el.getAttribute('data-email')||el.value||el.innerText,300));
        });
        const text=status.join(' '),body=document.body?.innerText||'';
        for(const [el,row] of picked){
          const actual=el.isConnected&&el.files?.length?meta(el.files):row.files.every(f=>body.includes(f.name))?row.files:[];
          groups.push({field:row.field,files:actual});
        }
        const blocked=/登录已过期|重新登录|请登录|扫码登录|验证码|滑块验证|sign in again|captcha/i.test(body)||!!document.querySelector('input[type=password]:not([hidden])');
        const conflict=/同名|已存在|覆盖|替换文件|already exists|overwrite/i.test(text);
        const failed=!navigator.onLine||/失败|格式不符|文件过大|已取消|网络错误|failed|too large|cancelled/i.test(text);
        const busy=progress.some(n=>n<100)||/正在上传|上传中|uploading/i.test(text);
        const done=fresh.some(s=>completedText.test(s)&&!/未上传|尚未|未完成|not (?:yet )?uploaded|incomplete/i.test(s));
        if(chips.length&&JSON.stringify(chips)!==JSON.stringify(groups.flatMap(g=>g.files.map(f=>f.name))))extra.push(true);
        const stage=blocked?'handoff':conflict?'conflict':failed?'failed':busy?'uploading':done?'complete':'unknown';
        const addresses=recipients.filter(Boolean).flatMap(s=>s.split(/[;；,，\n]+/)).map(s=>s.trim()).filter(Boolean);
        return {stage,progress,documentToken:page,origin:location.origin,groups,extra:!!extra.length||controls.truncated,
          recipientOK:p.recipient?addresses.length===1&&addresses[0]===p.recipient:!addresses.length};
      }
      // Generated only in the session's isolated world. The two CDP transports
      // consume the same bounded list, with no caller-supplied method names.
      function inputPlan(p){
        const op=p.operation, events=[];
        const mods=p.modifiers||[];
        if(!Array.isArray(mods)||mods.some(k=>!['Ctrl','Shift','Alt'].includes(k)))return {reason:'修饰键无效。'};
        const modifiers=mods.reduce((m,k)=>m|({Alt:1,Ctrl:2,Shift:8}[k]),0);
        const mouse=(type,{x,y},extra={})=>({method:'dispatchMouseEvent',params:{type,x,y,modifiers,...extra}});
        if(op==='type'||op==='press'){
          const current=op==='press'&&!p.ref&&!p.selector&&!p.name;
          const el=current?document.activeElement:resolve(p).el;
          if(!el||el.disabled||el.readOnly||el.type==='password'||/one-time-code|cc-number|cc-csc/.test(el.autocomplete))
            return {reason:'输入目标不可用，请接管。'};
          if(!current){
            el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
            if(!pointerInfo(el))return {reason:'输入控件被遮挡。'};
            el.focus({preventScroll:true});
          }
          if(el.ownerDocument.activeElement!==el||!el.isConnected||sensitive({...p,ref:refFor(el)}))
            return {reason:'网页焦点已变化，请接管。'};
          const ref=refFor(el);
          if(op==='type'){
            if(!el.matches('textarea,input[type=text],input:not([type]),input[type=search],input[type=tel],input[type=url]')||
              p.submit||!p.text||p.text.length>8192)return {reason:'独立输入需要普通文本框和非空文字。'};
            el.select();
            if(el.ownerDocument.activeElement!==el||el.selectionStart!==0||el.selectionEnd!==el.value.length)
              return {reason:'文本框选区已变化。'};
            events.push({method:'insertText',params:{text:p.text}});
            return {events,ref};
          }
          const key=p.key, vk={Enter:13,Escape:27,Tab:9,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,
            Home:36,End:35,a:65,b:66,i:73,u:85,z:90,y:89}[key];
          if(!Number.isInteger(vk)||(key.length===1&&!(modifiers&2)))return {reason:'不支持此网页快捷键。'};
          const spec={key,code:key.length===1?'Key'+key.toUpperCase():key,windowsVirtualKeyCode:vk,modifiers};
          const release={method:'dispatchKeyEvent',params:{...spec,type:'keyUp'}};
          events.push({method:'dispatchKeyEvent',params:{...spec,type:'rawKeyDown'},release},release);
          return {events,ref};
        }
        const plan=pointerPlan(p);
        if(plan.reason)return plan;
        const {x,y,to}=plan;
        if(op==='scroll'){
          events.push(mouse('mouseWheel',plan,{deltaX:p.dx||0,deltaY:p.dy||0}));
          return {events};
        }
        events.push(mouse('mouseMoved',plan));
        const button=p.button||'left',buttons=button==='right'?2:1;
        const up=(pt,count=1)=>mouse('mouseReleased',pt,{button,buttons:0,clickCount:count});
        const down=count=>({...mouse('mousePressed',plan,{button,buttons,clickCount:count}),release:up(plan,count)});
        if(op==='click'){
          for(let i=1;i<=(p.clickCount||1);i++)events.push(down(i),up(plan,i));
          return {events};
        }
        if(op!=='drag'||!to)return {reason:'无法定位终点。'};
        const data={items:[{mimeType:'text/plain',data:p.dragText}],dragOperationsMask:1};
        const html=typeof p.dragText==='string';
        const drag=(type,{x,y})=>({method:'dispatchDragEvent',params:{type,x,y,data,modifiers}});
        const cancel=drag('dragCancel',plan);
        events.push(html?{...drag('dragEnter',plan),release:cancel}:down(1));
        let from={x,y};
        if(p.holdMs)events.push({wait:p.holdMs,stable:true});
        for(const pt of [...(p.via||[]),{x:to.x,y:to.y,ms:p.durationMs??320}]){
          if(!Number.isFinite(pt.x)||!Number.isFinite(pt.y)||pt.x<0||pt.y<0||pt.x>=innerWidth||pt.y>=innerHeight||
             sensitive({operation:'drag',x:pt.x,y:pt.y}))return {reason:'路径超出可见区域或需要本人接管。'};
          const ms=pt.ms??200,n=Math.max(2,Math.ceil(ms/24));
          for(let i=1;i<=n;i++){
            const pos={x:from.x+(pt.x-from.x)*i/n,y:from.y+(pt.y-from.y)*i/n};
            events.push({wait:ms/n});
            events.push(html?drag('dragOver',pos):{...mouse('mouseMoved',pos,{button,buttons}),release:up(pos)});
          }
          if(pt.pause)events.push({wait:pt.pause});
          from=pt;
        }
        events.push(html?drag('drop',to):up(to));
        return {events,plan};
      }
      function action(p) {
        if(p.action==='snapshot'&&p.fileAudit)return auditFiles(p);
        if(p.fileSubmit&&p.action==='click'){
          const proof=auditFiles(p);
          if(proof.stage!=='complete'||!proof.recipientOK||proof.extra||JSON.stringify(proof)!==p.fileSubmit||state.submitted)
            return {reason:'网页、收件人或附件已变化，请重新核对，未提交。'};
        }
        if(state.attachments?.size&&['click','press'].includes(p.operation||p.action)){
          const el=resolve(p).el,target=el?.closest('button,a,[role=button],input,[onclick]')||el,final=target&&/^(发送|发送邮件|提交|交作业|提交作业|发布|Send|Submit|Publish|Post)$/i.test(name(target));
          if(p.fileSubmit&&!final||!p.fileSubmit&&(final||p.key==='Enter'||target?.type==='submit'&&target.form))return {reason:'请先核对收件人、附件和上传结果，用 submit_files 提交。'};
        }
        if (state.attachments?.size&&p.submit || p.deskGuard && sensitive(p) && !p.fileSubmit) return {reason:'这一步需要本人确认，请在「网页」点接管并手动完成，交还后重新观察。',code:'handoff'};
        if(p.deskGuard && p.action==='independent-input')return inputPlan(p);
        if(p.deskGuard && p.action==='input-check'){
          const el=state.refs.get(p.ref);
          return {verified:!!el?.isConnected && el.value===p.text};
        }
        if(p.action==='type' && p.draftWrite)return applyDraft(p);
        if(p.action==='pointer-plan')return pointerPlan(p);
        if(p.action==='drag-check')return dragCheck(p);
        if(p.action==='pointer-state'){const target=resolve(p);if(target.reason)return target;return {hovered:target.el.matches(':hover')};}
        if(p.action==='slider-value'){const target=resolve(p);if(target.reason)return target;if(p.focus)target.el.focus?.({preventScroll:true});return {slider:sliderMetrics(target.el)};}
        if(p.action==='snapshot')return snapshot(p);
        if(p.action==='locate')return locate(p);
        if(p.action==='read'){const target=(p.ref||p.selector)?resolve(p):{el:textRoot()};if(target.reason)return target;return {title:document.title,text:readText(target.el,bound(p.maxChars,10000,30000))};}
        if(p.action==='wait'){
          const desired=p.waitFor||'visible',hasTarget=Boolean(p.ref||p.selector||p.name||p.role),target=hasTarget?resolve(p):{el:textRoot()};
          if(target.reason){if(target.retryable||target.code==='stale-ref')return {matched:['hidden','detached'].includes(desired)};return target;}
          const el=target.el,visible=Boolean(geometry(el));
          let matched=!hasTarget||({attached:Boolean(el?.isConnected),detached:!el?.isConnected,hidden:!visible,visible,enabled:visible&&!el.disabled&&el.getAttribute('aria-disabled')!=='true'&&!el.readOnly}[desired]??visible);
          if(p.text)matched=matched&&readText(el,30000).includes(String(p.text));return {matched};
        }
        if(p.action==='scroll'&&!p.ref&&!p.selector){if(!Number.isFinite(p.dy)&&!Number.isFinite(p.dx))return {reason:'请提供滚动距离或元素编号。'};window.scrollBy({top:p.dy||0,left:p.dx||0,behavior:'instant'});return {scrolled:true,x:scrollX,y:scrollY};}
        if(p.action==='press'&&!p.ref&&!p.selector&&!p.name){const el=document.activeElement||document.body;if(!key(el,p.key))return {reason:'只支持回车、退出、制表和方向键。'};if(p.key==='Tab'){const list=[];walk(document,n=>{if(n.matches(selector)&&geometry(n)&&!n.disabled&&n.tabIndex>=0)list.push(n);});list[(list.indexOf(el)+1)%list.length]?.focus({preventScroll:true});}return {pressed:p.key};}
        const target=resolve(p);if(target.reason)return target;const el=target.el;if(!el)return {reason:'没有找到目标。'};
        if(!geometry(el))return {reason:'目标暂时不可见。',retryable:true};
        if(p.action==='scroll'&&(Number.isFinite(p.dy)||Number.isFinite(p.dx))){el.scrollBy({top:p.dy||0,left:p.dx||0,behavior:'instant'});return {scrolled:true,ref:refFor(el),x:el.scrollLeft,y:el.scrollTop};}
        el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
        if(p.action==='scroll')return {scrolled:true,ref:refFor(el)};
        if(el.disabled||el.getAttribute('aria-disabled')==='true')return {reason:'目标控件暂时不可用。',retryable:true};
        if(['type','select','press'].includes(p.action)){const {x,y}=point(el);if(!hitTest(el,x,y))return {reason:'目标被其他内容遮住，尚未操作。',retryable:true};}
        if(p.action==='click'){
          const {x,y,r}=targetPoint(el,p),globalPoint=hitTest(el,x,y);if(!globalPoint)return {reason:'目标被其他内容遮住，尚未点击。',retryable:true};
          const id=String(p.id||p.ref||p.selector||'click'),old=state.stable.get(id),now=performance.now();state.stable.set(id,{el,x,y,w:r.width,h:r.height,time:old?.time||now});
          if(p.stable!==false&&(!old||old.el!==el||Math.abs(old.x-x)>1||Math.abs(old.y-y)>1||Math.abs(old.w-r.width)>1||Math.abs(old.h-r.height)>1)){state.stable.set(id,{el,x,y,w:r.width,h:r.height,time:now});return {reason:'目标位置还在变化，等待稳定。',retryable:true};}
          state.stable.delete(id);el.focus?.({preventScroll:true});const win=el.ownerDocument.defaultView;
          for(const type of ['pointerdown','mousedown','pointerup','mouseup']){el.dispatchEvent(new (type.startsWith('pointer')?win.PointerEvent:win.MouseEvent)(type,{bubbles:true,cancelable:true,composed:true,clientX:x,clientY:y,button:0}));if(!el.isConnected)return {reason:'控件在按下时被页面替换，请先重新观察页面；操作可能已生效。',mayHaveExecuted:true};}
          if(p.fileSubmit){
            if(!/^(发送|发送邮件|提交|交作业|提交作业|发布|Send|Submit|Publish|Post)$/i.test(name(el))||JSON.stringify(auditFiles(p))!==p.fileSubmit)return {reason:'提交入口或附件已变化。'};
            state.submitted=true;
          }
          const pointer=pointerInfo(el,p);el.click();return {clicked:true,ref:refFor(el),x:globalPoint.x,y:globalPoint.y,pointer};
        }
        if(p.action==='select'){
          if(el.tagName!=='SELECT')return {reason:'select 只适用于原生下拉框；自定义下拉框请定位选项后点击。'};
          const options=[...el.options],exact=p.value!==undefined?options.filter(o=>o.value===String(p.value)):[],labels=options.filter(o=>clean(o.label)===clean(p.text??p.value)),matches=exact.length?exact:labels,option=matches.length===1?matches[0]:null;
          if(!option||option.disabled)return {reason:'没有唯一可用的匹配选项。可用选项：'+options.filter(o=>!o.disabled).slice(0,10).map(o=>clean(o.label,60)+' (value='+clean(o.value,80)+')').join('；')};const pointer=pointerInfo(el);el.value=option.value;const win=el.ownerDocument.defaultView;for(const event of ['input','change'])el.dispatchEvent(new win.Event(event,{bubbles:true,composed:true}));return {selected:true,value:option.value,label:option.label,pointer};
        }
        if(p.action==='type'){
          if(typeof p.text!=='string'||p.text.length>131072)return {reason:'输入内容为空或过长。'};if(el.readOnly)return {reason:'目标输入框是只读的。'};
          el.focus?.({preventScroll:true});const win=el.ownerDocument.defaultView;
          if(el.isContentEditable)el.textContent=p.text;
          else {const proto=el.tagName==='TEXTAREA'?win.HTMLTextAreaElement.prototype:el.tagName==='INPUT'?win.HTMLInputElement.prototype:null;if(!proto||el.type==='file')return {reason:'这个控件不支持自动输入。'};Object.getOwnPropertyDescriptor(proto,'value').set.call(el,p.text);}
          const pointer=pointerInfo(el);el.dispatchEvent(new win.InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:p.text}));el.dispatchEvent(new win.Event('change',{bubbles:true,composed:true}));if(p.submit)key(el,'Enter');return {typed:true,length:p.text.length,ref:refFor(el),pointer};
        }
        if(p.action==='press')return key(el,p.key)?{pressed:p.key}:{reason:'按键不支持。'};
        return {reason:'不支持这个页面操作。'};
      }
      // Only locators and basenames cross into the isolated page world.
      function fileTarget(p) {
        if(p.name&&!p.ref&&!p.selector){
          const found=[];
          walk(document,el=>{if(el.matches('input[type=file],button,label,[role=button],[ondrop]')&&name(el)===p.name)found.push(el);});
          if(found.length===1&&!found[0].matches(':disabled,[aria-disabled=true]'))return found[0];
          if(found.length>1)throw Error('同名控件不唯一。');
        }
        const {el}=resolve(p);
        if(!el||!el.isConnected||el.matches(':disabled,[aria-disabled=true]'))throw Error('上传控件不可用。');
        return el;
      }
      function filePlan(el,p){
        if(location.origin!==p.origin||el.ownerDocument.location.origin!==p.origin)return {reason:'网页已变化，请核对网站。'};
        const input=el.matches('input[type=file]');
        if(!input&&(sensitive({...p,operation:'click'})||el.matches('input[type=password],input[type=submit]')||
          /^(?:发送|发布|付款|删除|分享|Send|Publish|Pay|Delete)$/i.test(name(el))))return {reason:'这一步需要本人核对，请接管。'};
        if(input){
          const accept=el.accept.toLowerCase().split(',').map(s=>s.trim()).filter(Boolean);
          if(!!el.webkitdirectory!==!!p.directory)return {reason:'目录和单个文件的选择方式不匹配。'};
          if(!el.multiple&&!p.directory&&p.items.length>1)return {reason:'这里只能传一个文件。'};
          if(accept.length&&p.items.some(f=>!accept.some(a=>a.startsWith('.')?f.name.toLowerCase().endsWith(a):
            a==='*/*'||a===f.type||(a.endsWith('/*')&&f.type?.startsWith(a.slice(0,-1))))))return {reason:'文件格式不符合要求，请选择 '+clean(el.accept)};
        }
        let pos;
        if(!input){
          el.scrollIntoView({block:'center',behavior:'instant'});
          const {x,y}=point(el);
          pos=hitTest(el,x,y);
          if(!pos)return {reason:'上传入口被遮挡。'};
        }
        const mode=input?'input':p.drop||!el.matches('button,[role=button],label,a,input[type=button]')?'drop':'chooser';
        state.endPick?.();state.picked=[];
        state.priorStatus=new Map();
        for(const doc of new Set([document,el.ownerDocument]))
          for(const node of doc.querySelectorAll(statusSelector))if(geometry(node))state.priorStatus.set(node,{node:node.firstChild,value:clean(node.innerText,300)});
        const event=mode==='drop'?'drop':'change';
        const capture=e=>{
          if(event==='drop'?!includes(el,e.target):input&&e.target!==el)return;
          const files=e.dataTransfer?.files||e.target?.files;
          if(files){
            state.picked=Array.from(files,f=>({name:f.name,size:f.size}));
            (state.attachments||=new Map()).set(event==='drop'?el:e.target,{field:p.ref||p.selector||p.name,files:state.picked});
          }
        };
        el.ownerDocument.addEventListener(event,capture,true);
        const end=()=>el.ownerDocument.removeEventListener(event,capture,true);
        state.endPick=end;setTimeout(end,12000);
        return {mode,...pos};
      }
      function fileReceipt(el){
        state.endPick?.();const selected=state.picked?.length?state.picked:Array.from(el?.files||[],f=>({name:f.name,size:f.size}));
        const page=el?.ownerDocument||document;
        const result=Array.from(page.querySelectorAll('[role=status],[role=alert],progress,[aria-live],output'))
          .filter(e=>geometry(e)).slice(0,6).map(e=>clean(e.innerText||e.getAttribute('aria-valuetext')||e.value,120))
          .flatMap(s=>s.match(/上传成功|上传完成|上传失败|正在上传|上传中|已上传|已取消|已存在|请登录|文件过大|附件已添加|upload complete|upload failed|uploading|uploaded|cancelled|\d{1,3}%/ig)||[]);
        return {selected,count:selected.length,visibleResult:result,uploadComplete:null,documentToken:globalThis.__pinkieBrowserControl.documentToken};
      }
      globalThis.__pinkieBrowserControl={fileTarget,filePlan,fileReceipt,version:3,documentToken:page,run(p){try{return action(p||{});}catch{return {reason:'网页控件已变化或参数无效，请重新获取快照。'};}}};
    })();
    """#
}

/// A fresh random token plus owner-only socket directory is passed only to the
/// gateway Process launched by this App. Peer PID ancestry also has to match it.
final class BrowserControlEndpoint {
    private static let stateLock = NSLock()
    private static var environment: String?
    private static var gatewayPID: pid_t?
    private var directory: URL?
    private var listener: Int32 = -1
    private var source: DispatchSourceRead?
    private var token = ""
    private let queue = DispatchQueue(label: "com.openclaw.super-pinkie.app-browser.socket", qos: .userInitiated, attributes: .concurrent)

    static func environmentValue() -> String? { stateLock.lock(); defer { stateLock.unlock() }; return environment }
    static func authorizeGateway(_ pid: pid_t) { stateLock.lock(); gatewayPID = pid; stateLock.unlock() }

    private static func allowedPeer(_ pid: pid_t) -> Bool {
        stateLock.lock(); let root = gatewayPID; stateLock.unlock()
        guard let root, root > 0 else { return false }
        var cursor = pid
        for _ in 0..<32 {
            if cursor == root { return true }
            guard cursor > 1 else { return false }
            var info = proc_bsdinfo()
            let size = Int32(MemoryLayout<proc_bsdinfo>.size)
            guard proc_pidinfo(cursor, PROC_PIDTBSDINFO, 0, &info, size) == size else { return false }
            let parent = pid_t(info.pbi_ppid)
            guard parent != cursor else { return false }
            cursor = parent
        }
        return false
    }

    func start(handler: @escaping ([String: Any], @escaping ([String: Any]) -> Void) -> Void) throws {
        guard listener < 0 else { return }
        let suffix = UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12)
        let root = URL(fileURLWithPath: "/tmp", isDirectory: true).appendingPathComponent("pinkie-browser-\(suffix)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        directory = root
        let socketURL = root.appendingPathComponent("control.sock")
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { stop(); throw BrowserControlPolicy.error("无法创建浏览器控制端点。") }
        listener = fd
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let bytes = Array(socketURL.path.utf8CString)
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { stop(); throw BrowserControlPolicy.error("浏览器端点路径过长。") }
        withUnsafeMutableBytes(of: &address.sun_path) { buffer in buffer.copyBytes(from: bytes.map { UInt8(bitPattern: $0) }) }
        let bound = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard bound == 0, Darwin.listen(fd, 8) == 0 else { stop(); throw BrowserControlPolicy.error("浏览器控制端点启动失败。") }
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: socketURL.path)
        _ = fcntl(fd, F_SETFL, O_NONBLOCK)
        _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
        token = UUID().uuidString + UUID().uuidString
        let encoded = try JSONSerialization.data(withJSONObject: ["v": 1, "socketPath": socketURL.path, "token": token])
        Self.stateLock.lock(); Self.environment = String(data: encoded, encoding: .utf8); Self.stateLock.unlock()
        let source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
        self.source = source
        source.setEventHandler { [weak self] in
            guard let self else { return }
            while true {
                let client = Darwin.accept(fd, nil, nil)
                if client < 0 { break }
                // BSD accept can inherit O_NONBLOCK from the listening socket.
                // Per-client reads use a bounded receive timeout instead.
                _ = fcntl(client, F_SETFL, fcntl(client, F_GETFL) & ~O_NONBLOCK)
                _ = fcntl(client, F_SETFD, FD_CLOEXEC)
                var noSIGPIPE: Int32 = 1
                _ = setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &noSIGPIPE, socklen_t(MemoryLayout<Int32>.size))
                self.queue.async { [weak self] in self?.serve(client, handler: handler) }
            }
        }
        source.setCancelHandler { Darwin.close(fd) }
        source.resume()
    }

    private func serve(_ client: Int32, handler: @escaping ([String: Any], @escaping ([String: Any]) -> Void) -> Void) {
        defer { Darwin.close(client) }
        var uid: uid_t = 0, gid: gid_t = 0, peer: pid_t = 0
        var peerLength = socklen_t(MemoryLayout<pid_t>.size)
        guard getpeereid(client, &uid, &gid) == 0, uid == getuid(),
              getsockopt(client, SOL_LOCAL, LOCAL_PEERPID, &peer, &peerLength) == 0,
              Self.allowedPeer(peer) else {
            NSLog("[碧琪浏览器] 拒绝非 App 网关的连接（进程 %d）。", peer)
            return
        }
        var limit = timeval(tv_sec: 10, tv_usec: 0)
        _ = setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size))
        _ = setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size))
        var incoming = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while incoming.count <= 256 * 1024 {
            let count = Darwin.recv(client, &buffer, buffer.count, 0)
            if count <= 0 { return }
            incoming.append(contentsOf: buffer.prefix(count))
            if incoming.contains(10) { break }
        }
        guard incoming.count <= 256 * 1024, let newline = incoming.firstIndex(of: 10),
              let body = (try? JSONSerialization.jsonObject(with: incoming.prefix(upTo: newline))) as? [String: Any] else { return }
        guard let candidate = body["token"] as? String, candidate == token else {
            write(["id": body["id"] ?? "", "ok": false, "reason": "浏览器控制请求未获授权。"], client: client)
            return
        }
        let semaphore = DispatchSemaphore(value: 0)
        let replyLock = NSLock()
        var reply: [String: Any]?
        DispatchQueue.main.async {
            handler(body) { result in replyLock.lock(); if reply == nil { reply = result; semaphore.signal() }; replyLock.unlock() }
        }
        let timeout = BrowserControlPolicy.timeout(for: body["action"] as? String ?? "", requestedMilliseconds: (body["timeoutMs"] as? NSNumber)?.doubleValue) + 1
        _ = semaphore.wait(timeout: .now() + timeout)
        replyLock.lock(); let result = reply; replyLock.unlock()
        write(result ?? ["id": body["id"] ?? "", "ok": false, "reason": "等待浏览器操作超时，请稍后再试。"], client: client)
    }

    private func write(_ result: [String: Any], client: Int32) {
        guard var data = try? JSONSerialization.data(withJSONObject: result, options: [.fragmentsAllowed]) else { return }
        data.append(10)
        data.withUnsafeBytes { bytes in
            guard let base = bytes.baseAddress else { return }
            var offset = 0
            while offset < data.count {
                let count = Darwin.send(client, base.advanced(by: offset), data.count - offset, 0)
                if count <= 0 { return }
                offset += count
            }
        }
    }

    func stop() {
        Self.stateLock.lock(); Self.environment = nil; Self.gatewayPID = nil; Self.stateLock.unlock()
        if let source { source.cancel() } else if listener >= 0 { Darwin.close(listener) }
        source = nil
        listener = -1
        if let directory { try? FileManager.default.removeItem(at: directory) }
        directory = nil
        token = ""
    }

    deinit { stop() }
}

/// Many sites sign people in with a cookie that dies with the app. The person signed in once and
/// expects to stay signed in, so those cookies get a real expiry in the same store.
enum BrowserLogins {
    private static var waiting = false
    private static let keepFor: TimeInterval = 180 * 24 * 3600

    static func lasting(_ cookie: HTTPCookie, now: Date = Date()) -> HTTPCookie? {
        guard cookie.isSessionOnly, var fields = cookie.properties else { return nil }
        fields.removeValue(forKey: .discard)
        fields.removeValue(forKey: .maximumAge)
        fields[.expires] = now.addingTimeInterval(keepFor)
        return HTTPCookie(properties: fields)
    }

    static func keepSoon() {
        guard !waiting else { return }
        waiting = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            waiting = false
            let store = WKWebsiteDataStore.default().httpCookieStore
            store.getAllCookies { cookies in
                for cookie in cookies.compactMap({ lasting($0) }) { store.setCookie(cookie) }
            }
        }
    }
}
