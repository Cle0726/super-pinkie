import AppKit
import Foundation
import WebKit

/// Provider descriptors for the dedicated web-collaboration sign-in window.
/// All providers share `WKWebsiteDataStore.default()` with `BrowserDesk` and
/// `ChatGPTBackgroundWorker`, so signing in here persists membership sessions
/// across app restarts and immediately unlocks background collaboration.
enum WebCollabProvider: String, CaseIterable {
    case chatgpt
    case gemini
    case doubao
    case deepseek

    var label: String {
        switch self {
        case .chatgpt: return "ChatGPT"
        case .gemini: return "Gemini"
        case .doubao: return "豆包"
        case .deepseek: return "DeepSeek"
        }
    }

    var homeURL: URL {
        switch self {
        case .chatgpt: return URL(string: "https://chatgpt.com/")!
        case .gemini: return URL(string: "https://gemini.google.com/app")!
        case .doubao: return URL(string: "https://www.doubao.com/chat/")!
        case .deepseek: return URL(string: "https://chat.deepseek.com/")!
        }
    }

    var host: String { homeURL.host ?? "" }

    var chatPathPattern: String {
        switch self {
        case .chatgpt: return #"^/(?:c/[\w%:-]+)?/?$"#
        case .gemini: return #"^/(?:u/\d+/)?app(?:/[\w-]+)?/?$"#
        case .doubao: return #"^/chat(?:/[\w-]+)?/?$"#
        case .deepseek: return #"^/(?:a/chat/s/[\w-]+)?/?$"#
        }
    }

    var cookieDomains: [String] {
        switch self {
        case .chatgpt: return ["chatgpt.com", "openai.com"]
        case .gemini: return ["google.com", "gemini.google.com"]
        case .doubao: return ["doubao.com"]
        case .deepseek: return ["deepseek.com"]
        }
    }

    var authCookiePrefixes: [String] {
        switch self {
        case .chatgpt:
            return ["__Secure-next-auth.session-token", "__Secure-authjs.session-token", "next-auth.session-token"]
        case .gemini:
            return ["__Secure-1PSID", "__Secure-3PSID", "SID", "HSID", "SSID"]
        case .doubao:
            return ["sessionid", "sessionid_ss", "sid_tt", "uid_tt", "sid_guard"]
        case .deepseek:
            return ["ds_session_id", "ds_user_id"]
        }
    }

    var usesLocalStorageToken: Bool { self == .deepseek }

    var composerSelector: String {
        switch self {
        case .chatgpt:
            return #".ProseMirror[contenteditable=true][aria-label*="ChatGPT"],#prompt-textarea,#mobile-composer-prompt,#pending-home-input,textarea[placeholder*="ChatGPT"]"#
        case .gemini:
            return #"[data-test-id=prompt-input][contenteditable=true],.ql-editor[role="textbox"][contenteditable=true]"#
        case .doubao:
            return #"[data-testid="chat_input_input"] [contenteditable=true],textarea[data-testid="chat_input_input"],.tiptap.ProseMirror"#
        case .deepseek:
            return #"textarea.ds-scroll-area,textarea[placeholder*="DeepSeek"]"#
        }
    }

    var profileSelector: String {
        switch self {
        case .chatgpt:
            return #"[data-testid="profile-button"],button[aria-label*="Open profile" i],button[aria-label*="个人资料"],button[data-testid="accounts-profile-button"]"#
        case .gemini:
            return #"a[aria-label*="Google 账号"],a[aria-label*="Google Account" i],button[aria-label*="Google 账号"],button[aria-label*="Google Account" i]"#
        case .doubao:
            return #"[data-testid="user_avatar"],[data-testid="sidebar_user_avatar"],img[alt*="头像"]"#
        case .deepseek:
            return #".ds-avatar,[class*="avatar"] img"#
        }
    }

    var signedInMarkerKey: String { "pinkie.webCollab.signedIn.\(rawValue)" }
}

/// Dedicated login window for web-collaboration providers (ChatGPT, Gemini,
/// 豆包, DeepSeek). Supports OAuth popups, detects sign-in completion, persists
/// cookies in `WKWebsiteDataStore.default()`, notifies the main UI, and closes
/// automatically once sign-in finishes.
final class WebCollabLogin: NSObject, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    var onStateChange: (@MainActor (String, String, Bool, Bool) -> Void)?

    private var window: NSWindow?
    private var webView: WKWebView?
    private var popupWindow: NSWindow?
    private var popupWebView: WKWebView?
    private var statusDot: NSView?
    private var statusLabel: NSTextField?
    private var doneButton: NSButton?
    private var provider: WebCollabProvider?
    private var pollTimer: Timer?
    private var autoCloseWork: DispatchWorkItem?
    private var autoCloseIfAlreadySignedIn = true
    private var firstObservationDone = false
    private var sawLoggedOut = false
    private var consecutiveSignedIn = 0
    private var confirmedSignedIn = false
    private var closingForSuccess = false
    private var notifiedClose = false
    private var probeInFlight = false

    @MainActor func clearSavedMarker(_ service: String) {
        guard let target = WebCollabProvider(rawValue: service) else { return }
        UserDefaults.standard.removeObject(forKey: target.signedInMarkerKey)
    }

    @MainActor func hasSavedSession(_ service: String) async -> Bool {
        guard let target = WebCollabProvider(rawValue: service) else { return false }
        if await hasAuthCookie(for: target) { return true }
        // DeepSeek commonly stores its auth JWT in localStorage rather than an HttpOnly cookie.
        if target.usesLocalStorageToken && UserDefaults.standard.bool(forKey: target.signedInMarkerKey) {
            return true
        }
        return false
    }

    @MainActor func present(_ service: String, autoCloseIfAlreadySignedIn: Bool = true) -> Bool {
        guard let target = WebCollabProvider(rawValue: service) else { return false }
        if let existing = window {
            if provider == target {
                self.autoCloseIfAlreadySignedIn = self.autoCloseIfAlreadySignedIn || autoCloseIfAlreadySignedIn
                existing.makeKeyAndOrderFront(nil)
                NSApp.activate(ignoringOtherApps: true)
                return true
            }
            // Smoothly switch providers instead of refusing with an error.
            teardownWindow(notify: false)
        }

        self.provider = target
        self.autoCloseIfAlreadySignedIn = autoCloseIfAlreadySignedIn
        self.firstObservationDone = false
        self.sawLoggedOut = false
        self.consecutiveSignedIn = 0
        self.confirmedSignedIn = false
        self.closingForSuccess = false
        self.notifiedClose = false
        self.probeInFlight = false

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.applicationNameForUserAgent = "Version/17.6 Safari/605.1.15"

        let web = WKWebView(frame: .zero, configuration: config)
        web.translatesAutoresizingMaskIntoConstraints = false
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true

        let container = NSView(frame: NSRect(x: 0, y: 0, width: 920, height: 700))

        let bar = NSVisualEffectView(frame: .zero)
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.material = .headerView
        bar.blendingMode = .withinWindow
        bar.state = .active

        let dot = NSView(frame: .zero)
        dot.translatesAutoresizingMaskIntoConstraints = false
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 4.5
        dot.layer?.backgroundColor = NSColor.systemOrange.cgColor

        let label = NSTextField(labelWithString: "请登录 \(target.label) 会员账号 · 登录成功后会自动关闭并保持")
        label.translatesAutoresizingMaskIntoConstraints = false
        label.font = NSFont.systemFont(ofSize: 12.5, weight: .medium)
        label.textColor = .labelColor
        label.lineBreakMode = .byTruncatingTail
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let reloadBtn = NSButton(frame: .zero)
        reloadBtn.translatesAutoresizingMaskIntoConstraints = false
        reloadBtn.bezelStyle = .rounded
        reloadBtn.controlSize = .small
        reloadBtn.image = NSImage(systemSymbolName: "arrow.clockwise", accessibilityDescription: "刷新")
        reloadBtn.imagePosition = .imageOnly
        reloadBtn.toolTip = "重新加载登录页"
        reloadBtn.target = self
        reloadBtn.action = #selector(reloadPage(_:))

        let finishBtn = NSButton(title: "已登录，关闭并保持", target: self, action: #selector(confirmAndClose(_:)))
        finishBtn.translatesAutoresizingMaskIntoConstraints = false
        finishBtn.bezelStyle = .rounded
        finishBtn.controlSize = .small
        finishBtn.font = NSFont.systemFont(ofSize: 12, weight: .medium)
        finishBtn.setContentHuggingPriority(.required, for: .horizontal)

        let divider = NSBox(frame: .zero)
        divider.translatesAutoresizingMaskIntoConstraints = false
        divider.boxType = .separator

        bar.addSubview(dot)
        bar.addSubview(label)
        bar.addSubview(reloadBtn)
        bar.addSubview(finishBtn)
        container.addSubview(bar)
        container.addSubview(divider)
        container.addSubview(web)

        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: container.topAnchor),
            bar.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            bar.heightAnchor.constraint(equalToConstant: 44),

            dot.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 14),
            dot.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            dot.widthAnchor.constraint(equalToConstant: 9),
            dot.heightAnchor.constraint(equalToConstant: 9),

            label.leadingAnchor.constraint(equalTo: dot.trailingAnchor, constant: 8),
            label.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            label.trailingAnchor.constraint(lessThanOrEqualTo: reloadBtn.leadingAnchor, constant: -10),

            finishBtn.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -12),
            finishBtn.centerYAnchor.constraint(equalTo: bar.centerYAnchor),

            reloadBtn.trailingAnchor.constraint(equalTo: finishBtn.leadingAnchor, constant: -6),
            reloadBtn.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            reloadBtn.widthAnchor.constraint(equalToConstant: 28),

            divider.topAnchor.constraint(equalTo: bar.bottomAnchor),
            divider.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            divider.trailingAnchor.constraint(equalTo: container.trailingAnchor),

            web.topAnchor.constraint(equalTo: divider.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: container.bottomAnchor),
        ])

        let panel = NSWindow(
            contentRect: container.frame,
            styleMask: [.titled, .closable, .resizable],
            backing: .buffered,
            defer: false
        )
        panel.minSize = NSSize(width: 560, height: 460)
        panel.isReleasedWhenClosed = false
        panel.isRestorable = false
        panel.collectionBehavior = [.fullScreenAuxiliary, .moveToActiveSpace]
        panel.delegate = self
        panel.title = "网页协作登录 · \(target.label)"
        panel.contentView = container
        panel.center()

        self.window = panel
        self.webView = web
        self.statusDot = dot
        self.statusLabel = label
        self.doneButton = finishBtn

        panel.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        web.load(URLRequest(url: target.homeURL))
        startPolling()
        return true
    }

    @objc private func reloadPage(_ sender: Any?) {
        Task { @MainActor [weak self] in
            guard let self, let web = self.webView else { return }
            if web.url == nil, let home = self.provider?.homeURL {
                web.load(URLRequest(url: home))
            } else {
                web.reload()
            }
        }
    }

    @objc private func confirmAndClose(_ sender: Any?) {
        Task { @MainActor [weak self] in
            guard let self, let target = self.provider else { return }
            self.confirmedSignedIn = true
            UserDefaults.standard.set(true, forKey: target.signedInMarkerKey)
            _ = await self.flushCookies()
            self.setStatus("✓ 已保持 \(target.label) 登录会话，正在关闭…", signedIn: true)
            self.notifyState(target: target, loggedIn: true, closed: true)
            self.teardownWindow(notify: false)
        }
    }

    @MainActor private func setStatus(_ text: String, signedIn: Bool) {
        statusLabel?.stringValue = text
        statusDot?.layer?.backgroundColor = (signedIn ? NSColor.systemGreen : NSColor.systemOrange).cgColor
        doneButton?.title = signedIn ? "关闭并保持" : "已登录，关闭并保持"
    }

    @MainActor private func startPolling() {
        pollTimer?.invalidate()
        let timer = Timer.scheduledTimer(withTimeInterval: 1.2, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                await self?.checkLoginState()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        pollTimer = timer
    }

    @MainActor private func checkLoginState() async {
        guard !probeInFlight, !closingForSuccess, popupWindow == nil,
              let target = provider, let web = webView, !web.isLoading,
              let currentURL = web.url, currentURL.scheme == "https" else { return }

        let host = currentURL.host?.lowercased() ?? ""
        let path = currentURL.path
        let onAuthHost = host != target.host
        let onLoginPath = ["/login", "/sign_in", "/sign-in", "/auth/login", "/passport/login"]
            .contains(path.lowercased())
        let onChatPath = !onAuthHost && !onLoginPath &&
            path.range(of: target.chatPathPattern, options: .regularExpression) != nil

        if !onChatPath {
            firstObservationDone = true
            sawLoggedOut = true
            consecutiveSignedIn = 0
            setStatus("请登录 \(target.label) 会员账号 · 登录成功后会自动关闭并保持", signedIn: false)
            return
        }

        probeInFlight = true
        defer { probeInFlight = false }

        let hasCookie = await hasAuthCookie(for: target)
        let dom = await probePageDOM(in: web, for: target)
        guard provider == target, webView === web, !closingForSuccess else { return }

        let domReady = dom.hasComposer && !dom.hasLoginButton
        let credVerified = target.usesLocalStorageToken
            ? (dom.hasLocalToken || hasCookie || dom.hasProfile)
            : (hasCookie || dom.hasProfile)
        let signedInNow = domReady && credVerified

        if !signedInNow {
            firstObservationDone = true
            sawLoggedOut = true
            consecutiveSignedIn = 0
            setStatus("请登录 \(target.label) 会员账号 · 登录成功后会自动关闭并保持", signedIn: false)
            return
        }

        consecutiveSignedIn += 1
        confirmedSignedIn = true
        UserDefaults.standard.set(true, forKey: target.signedInMarkerKey)

        // If user clicked "登录账号" manually and is ALREADY signed in on initial load,
        // keep the window open with a clear green banner so they can verify or switch
        // membership accounts instead of slamming the window shut immediately.
        if !firstObservationDone && !autoCloseIfAlreadySignedIn {
            firstObservationDone = true
            setStatus("✓ 当前已登录 \(target.label) · 可点右侧关闭保持，或直接切换会员账号", signedIn: true)
            notifyState(target: target, loggedIn: true, closed: false)
            return
        }
        firstObservationDone = true

        if !sawLoggedOut && !autoCloseIfAlreadySignedIn {
            setStatus("✓ 当前已登录 \(target.label) · 可点右侧关闭保持，或直接切换会员账号", signedIn: true)
            return
        }

        // Wait for 2 consecutive positive checks (~1.2–2.4s) so redirects settle before closing.
        guard consecutiveSignedIn >= 2 else {
            setStatus("✓ 检测到 \(target.label) 已登录，正在确认会话…", signedIn: true)
            return
        }

        closingForSuccess = true
        pollTimer?.invalidate()
        pollTimer = nil
        _ = await flushCookies()
        setStatus("✓ \(target.label) 登录成功！已保存会员会话，即将自动关闭…", signedIn: true)
        notifyState(target: target, loggedIn: true, closed: true)

        autoCloseWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            Task { @MainActor [weak self] in
                self?.teardownWindow(notify: false)
            }
        }
        autoCloseWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.9, execute: work)
    }

    @MainActor private func flushCookies() async -> [HTTPCookie] {
        await withCheckedContinuation { continuation in
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
                continuation.resume(returning: cookies)
            }
        }
    }

    @MainActor private func hasAuthCookie(for target: WebCollabProvider) async -> Bool {
        let cookies = await flushCookies()
        let now = Date()
        return cookies.contains { cookie in
            if let exp = cookie.expiresDate, exp <= now { return false }
            let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
            let domainMatch = target.cookieDomains.contains { expected in
                domain == expected || domain.hasSuffix("." + expected)
            }
            guard domainMatch else { return false }
            let name = cookie.name
            return target.authCookiePrefixes.contains { prefix in
                name == prefix || name.hasPrefix(prefix + ".")
            }
        }
    }

    private struct PageProbe {
        let hasComposer: Bool
        let hasLoginButton: Bool
        let hasProfile: Bool
        let hasLocalToken: Bool
    }

    @MainActor private func probePageDOM(in web: WKWebView, for target: WebCollabProvider) async -> PageProbe {
        let script = #"""
        ((composerSel, profileSel, checkToken) => {
          const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
          const find = (sel) => sel ? Array.from(document.querySelectorAll(sel)).some(visible) : false;
          const hasComposer = find(composerSel);
          const hasLoginButton = find('[data-testid="login-button"],[data-testid="to_login_button"],a[href*="accounts.google.com/ServiceLogin"]')
            || Array.from(document.querySelectorAll('button,a')).some((e) => visible(e) && /^(登录|登入|Log in|Sign in)$/i.test((e.innerText || '').trim()));
          const hasProfile = find(profileSel);
          let hasLocalToken = false;
          if (checkToken) {
            try {
              const raw = localStorage.getItem('userToken') || '';
              hasLocalToken = raw.length > 4 && raw !== 'null' && raw !== '""' && raw !== '{}';
            } catch (_) {}
          }
          return { hasComposer, hasLoginButton, hasProfile, hasLocalToken };
        })
        """#
        let args: [String: Any] = [
            "composerSel": target.composerSelector,
            "profileSel": target.profileSelector,
            "checkToken": target.usesLocalStorageToken,
        ]
        return await withCheckedContinuation { continuation in
            web.callAsyncJavaScript(
                "return (" + script + ")(composerSel, profileSel, checkToken);",
                arguments: args,
                in: nil,
                in: .page
            ) { result in
                if case let .success(val) = result, let dict = val as? [String: Any] {
                    continuation.resume(returning: PageProbe(
                        hasComposer: dict["hasComposer"] as? Bool == true,
                        hasLoginButton: dict["hasLoginButton"] as? Bool == true,
                        hasProfile: dict["hasProfile"] as? Bool == true,
                        hasLocalToken: dict["hasLocalToken"] as? Bool == true
                    ))
                } else {
                    continuation.resume(returning: PageProbe(
                        hasComposer: false, hasLoginButton: true, hasProfile: false, hasLocalToken: false
                    ))
                }
            }
        }
    }

    @MainActor private func notifyState(target: WebCollabProvider, loggedIn: Bool, closed: Bool) {
        if closed {
            if notifiedClose { return }
            notifiedClose = true
        }
        onStateChange?(target.rawValue, target.label, loggedIn, closed)
    }

    @MainActor private func closePopup() {
        if let popWeb = popupWebView {
            popWeb.navigationDelegate = nil
            popWeb.uiDelegate = nil
            popWeb.stopLoading()
        }
        popupWindow?.delegate = nil
        popupWindow?.contentView = nil
        popupWindow?.orderOut(nil)
        popupWindow = nil
        popupWebView = nil
    }

    @MainActor private func teardownWindow(notify: Bool) {
        pollTimer?.invalidate()
        pollTimer = nil
        autoCloseWork?.cancel()
        autoCloseWork = nil
        closePopup()

        let activeTarget = provider
        let wasConfirmed = confirmedSignedIn

        if let web = webView {
            web.navigationDelegate = nil
            web.uiDelegate = nil
            web.stopLoading()
        }
        let panel = window
        panel?.delegate = nil
        panel?.contentView = nil
        panel?.orderOut(nil)

        window = nil
        webView = nil
        statusDot = nil
        statusLabel = nil
        doneButton = nil
        provider = nil

        if notify, let activeTarget {
            Task { @MainActor [weak self] in
                guard let self else { return }
                let loggedIn: Bool
                if wasConfirmed {
                    loggedIn = true
                } else {
                    loggedIn = await self.hasSavedSession(activeTarget.rawValue)
                }
                if loggedIn {
                    UserDefaults.standard.set(true, forKey: activeTarget.signedInMarkerKey)
                }
                self.notifyState(target: activeTarget, loggedIn: loggedIn, closed: true)
            }
        }
    }

    // MARK: - WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let scheme = action.request.url?.scheme?.lowercased()
        let allowed = scheme == "https" || action.request.url?.absoluteString == "about:blank"
        if allowed && action.targetFrame == nil {
            webView.load(action.request)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        Task { @MainActor [weak self] in
            guard let self, webView === self.webView, let target = self.provider else { return }
            let host = webView.url?.host ?? target.host
            self.window?.title = "网页协作登录 · \(target.label) · \(host)"
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Task { @MainActor [weak self] in
            guard let self, webView === self.webView else { return }
            await self.checkLoginState()
        }
    }

    // MARK: - WKUIDelegate (OAuth popups: Google / Apple / Microsoft / Douyin / WeChat)

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url,
           url.scheme?.lowercased() != "https" && url.absoluteString != "about:blank" {
            return nil
        }
        return MainActor.assumeIsolated {
            closePopup()
            let popWeb = WKWebView(frame: NSRect(x: 0, y: 0, width: 540, height: 680), configuration: configuration)
            popWeb.navigationDelegate = self
            popWeb.uiDelegate = self
            let popWin = NSWindow(
                contentRect: popWeb.frame,
                styleMask: [.titled, .closable, .resizable],
                backing: .buffered,
                defer: false
            )
            popWin.isReleasedWhenClosed = false
            popWin.isRestorable = false
            popWin.collectionBehavior = [.fullScreenAuxiliary, .moveToActiveSpace]
            popWin.delegate = self
            popWin.title = "第三方账号登录"
            popWin.contentView = popWeb
            if let parentFrame = self.window?.frame {
                let origin = NSPoint(
                    x: parentFrame.midX - popWin.frame.width / 2,
                    y: parentFrame.midY - popWin.frame.height / 2
                )
                popWin.setFrameOrigin(origin)
            } else {
                popWin.center()
            }
            self.popupWindow = popWin
            self.popupWebView = popWeb
            popWin.makeKeyAndOrderFront(nil)
            return popWeb
        }
    }

    func webViewDidClose(_ webView: WKWebView) {
        Task { @MainActor [weak self] in
            guard let self else { return }
            if webView === self.popupWebView {
                self.closePopup()
                self.window?.makeKeyAndOrderFront(nil)
                await self.checkLoginState()
            } else if webView === self.webView {
                self.teardownWindow(notify: true)
            }
        }
    }

    // MARK: - NSWindowDelegate

    func windowWillClose(_ notification: Notification) {
        Task { @MainActor [weak self] in
            guard let self, let closing = notification.object as? NSWindow else { return }
            if closing === self.popupWindow {
                self.closePopup()
                self.window?.makeKeyAndOrderFront(nil)
                await self.checkLoginState()
            } else if closing === self.window {
                self.teardownWindow(notify: true)
            }
        }
    }
}
