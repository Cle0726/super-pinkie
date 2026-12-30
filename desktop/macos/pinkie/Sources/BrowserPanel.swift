import AppKit
import WebKit

// Use the system material rather than a picture of glass. Keep older SDKs buildable.
private func glassSurface(radius: CGFloat, content: NSView) -> NSView {
    #if compiler(>=6.2)
    if #available(macOS 26.0, *) {
        let glass = NSGlassEffectView()
        glass.style = .regular
        glass.cornerRadius = radius
        glass.contentView = content
        return glass
    }
    #endif
    let blur = NSVisualEffectView()
    blur.material = .popover
    blur.state = .active
    blur.blendingMode = .behindWindow
    blur.wantsLayer = true
    blur.layer?.cornerRadius = radius
    blur.layer?.masksToBounds = true
    content.autoresizingMask = [.width,.height]
    content.frame = blur.bounds
    blur.addSubview(content)
    return blur
}

private var deskMotion: Bool { !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
private let rose = NSColor(srgbRed:0.96,green:0.27,blue:0.56,alpha:1)

private class DeskButton: NSButton {
    private var tracking: NSTrackingArea?
    private var inside = false
    var accent = false { didSet { updateFill() } }
    override var acceptsFirstResponder: Bool { false }
    override var isHighlighted: Bool { didSet { updateFill() } }
    override var isEnabled: Bool { didSet { updateFill() } }
    init(_ label:String, symbol:String? = nil) {
        super.init(frame:.zero)
        title = symbol == nil ? label : ""
        toolTip = label
        setAccessibilityLabel(label)
        if let symbol { icon(symbol) }
        isBordered = false
        bezelStyle = .regularSquare
        focusRingType = .none
        wantsLayer = true
        font = .systemFont(ofSize:12,weight:.semibold)
        contentTintColor = .labelColor
        (cell as? NSButtonCell)?.highlightsBy = []
        updateFill()
    }
    required init?(coder:NSCoder) { fatalError() }
    func icon(_ name:String) {
        image = NSImage(systemSymbolName:name,accessibilityDescription:nil)?.withSymbolConfiguration(
            .init(pointSize:13,weight:.medium))
        imagePosition = .imageOnly
    }
    override func layout() { super.layout(); layer?.cornerRadius = bounds.height / 2 }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect:.zero,options:[.activeAlways,.inVisibleRect,.mouseEnteredAndExited],owner:self,userInfo:nil)
        addTrackingArea(area)
        tracking = area
    }
    override func mouseEntered(with event:NSEvent) { inside = true; updateFill() }
    override func mouseExited(with event:NSEvent) { inside = false; updateFill() }
    override func mouseDown(with event:NSEvent) {
        isHighlighted = true
        super.mouseDown(with:event)
        isHighlighted = false
    }
    override func viewDidChangeEffectiveAppearance() { super.viewDidChangeEffectiveAppearance(); updateFill() }
    private func updateFill() {
        let opacity = !isEnabled ? 0.04 : isHighlighted ? 0.30 : inside ? 0.16 : 0.0
        let color = accent ? rose.withAlphaComponent(min(1,0.18 + opacity)) : NSColor.labelColor.withAlphaComponent(opacity)
        CATransaction.begin()
        CATransaction.setAnimationDuration(deskMotion ? 0.12 : 0)
        layer?.backgroundColor = color.cgColor
        CATransaction.commit()
    }
}

// A preview is inert. Keyboard and mouse events reach Chromium only after takeover.
// Coordinates are mapped from the letterboxed JPEG back to the fixed CSS viewport.
private final class DeskPreview: NSImageView {
    var input: ((DeskData) -> Void)?
    override var acceptsFirstResponder: Bool { input != nil }
    private func point(_ event:NSEvent) -> NSPoint? {
        guard image != nil else { return nil }
        let p = convert(event.locationInWindow,from:nil)
        let scale = min(bounds.width / 1100, bounds.height / 740)
        let x = (p.x - bounds.midX) / scale + 550
        let y = (p.y - bounds.midY) / scale * (isFlipped ? 1 : -1) + 370
        return x >= 0 && y >= 0 && x < 1100 && y < 740 ? NSPoint(x:x,y:y) : nil
    }
    override func mouseDown(with event:NSEvent) {
        guard let input else { window?.performDrag(with:event); return }
        guard let p = point(event) else { return }
        window?.makeFirstResponder(self)
        input(["event":"click","x":p.x,"y":p.y])
    }
    override func scrollWheel(with event:NSEvent) {
        guard let p = point(event) else { return }
        let factor:CGFloat = event.hasPreciseScrollingDeltas ? -1 : -25
        input?(["event":"wheel","x":p.x,"y":p.y,"dx":factor * event.scrollingDeltaX,"dy":factor * event.scrollingDeltaY])
    }
    override func keyDown(with event:NSEvent) {
        guard !event.modifierFlags.contains(.command) else { super.keyDown(with:event); return }
        let keys:[UInt16:String] = [36:"Enter",51:"Backspace",53:"Escape",48:"Tab",123:"ArrowLeft",124:"ArrowRight",125:"ArrowDown",126:"ArrowUp"]
        if let key = keys[event.keyCode] { input?(["event":"key","key":key]) }
        else if let text = event.characters, !text.isEmpty { input?(["event":"text","text":text]) }
    }
}

final class DeskCardWindow: NSPanel {
    private weak var previousKey: NSWindow?
    private var editing = false
    override var canBecomeKey: Bool { editing }
    override var canBecomeMain: Bool { false }

    func beginTakeover() {
        previousKey = NSApp.keyWindow
        editing = true
        becomesKeyOnlyIfNeeded = false
        makeKeyAndOrderFront(nil)
    }

    func endTakeover(closing: Bool) {
        let ownedKeyboard = isKeyWindow || NSApp.keyWindow === self
        editing = false
        becomesKeyOnlyIfNeeded = true
        defer { previousKey = nil }
        // resignKey() alone leaves AppKit routing keys to the panel. Restore
        // the original window without changing its first responder or selection.
        guard ownedKeyboard else { return }
        if NSApp.isActive, let target = previousKey, target !== self,
           target.isVisible, !target.isMiniaturized, target.canBecomeKey {
            target.makeKey()
        }
        // A nonactivating panel may also have taken input over another app.
        if !closing, isVisible, isKeyWindow || NSApp.keyWindow === self {
            orderOut(nil)
            orderFront(nil)
        }
    }
}
private final class CardContent:NSView {
    override var isFlipped:Bool { true }
    var resize:(NSRect)->Void = { _ in }
    override func layout() { super.layout(); resize(bounds) }
    override func mouseDown(with event:NSEvent) {
        if event.clickCount == 2 { onDoubleClick() } else { window?.performDrag(with:event) }
    }
    var onDoubleClick:()->Void = {}
    var onHover: (Bool)->Void = { _ in }
    private var zone:NSTrackingArea?
    private var zoneRect = NSRect.zero
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        // Observe only this card. No event tap or pointer tracking in the chat.
        let rect = NSRect(x:0,y:0,width:bounds.width,height:min(66,bounds.height))
        guard rect != zoneRect else { return }
        if let zone { removeTrackingArea(zone) }
        zoneRect = rect
        let area = NSTrackingArea(rect:rect,options:[.activeAlways,.mouseEnteredAndExited,.enabledDuringMouseDrag],owner:self,userInfo:nil)
        addTrackingArea(area)
        zone = area
    }
    override func mouseEntered(with event:NSEvent) { onHover(true) }
    override func mouseExited(with event:NSEvent) { onHover(false) }

}

final class BrowserPanel:NSObject, NSWindowDelegate {
    private unowned let desk:BrowserDesk
    private var window:DeskCardWindow?
    private let chrome = CardContent()
    private let toolbar = CardContent()
    private lazy var surface = glassSurface(radius:19,content:toolbar)
    private let avatar = NSImageView()
    private var hot = false
    private var hideWork:DispatchWorkItem?
    private var menuOpen = false
    private var exposed:Bool {
        selected == nil || folded || manual || hot || menuOpen || reviewText != nil || selected?.failedTarget != nil || NSWorkspace.shared.isVoiceOverEnabled
    }
    private var overlay:Bool { !manual && !folded }
    private var pageTop:CGFloat { manual ? header : inset }
    private let dot = NSView()
    private let picker = DeskButton("切换网页")
    private let take = DeskButton("接管")
    private let pause = DeskButton("暂停",symbol:"pause.fill")
    private let more = DeskButton("更多",symbol:"ellipsis")
    private let fold = DeskButton("收起网页",symbol:"chevron.up")
    private let close = DeskButton("隐藏窗口，保留网页",symbol:"xmark")
    private let preview = DeskPreview()
    private let canvas = NSView()
    private let hint = NSTextField(labelWithString:"")
    private weak var selected:BrowserTask?
    private var timer:Timer?, playback:Timer?
    private var fetching:String?
    private var folded = false
    private var wide = false
    private var reviewText:String?
    private let header:CGFloat = 44
    private let inset:CGFloat = 4
    private var manual:Bool { selected?.manual == true }
    init(desk:BrowserDesk) { self.desk = desk; super.init() }

    // Match the page aspect without letterboxing or shrinking the chat.
    private func size(_ width:CGFloat) -> NSSize {
        NSSize(width:width,height:folded ? header : pageTop + inset + round((width - inset*2)*740/1100))
    }
    private var desiredSize:NSSize {
        let screen = window?.screen ?? NSScreen.main
        let bounds = screen?.visibleFrame.size ?? NSSize(width:1280,height:800)
        let maxWidth = min(bounds.width-24,(bounds.height-90)*1100/740)
        return size(min(maxWidth,folded ? 302 : manual || wide ? 830 : 458))
    }
    private func build() {
        let panel = DeskCardWindow(contentRect:NSRect(origin:.zero,size:desiredSize),
            styleMask:[.borderless,.nonactivatingPanel,.resizable],backing:.buffered,defer:false)
        window = panel
        panel.isReleasedWhenClosed = false
        panel.title = "碧琪的网页"
        panel.delegate = self
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.level = .floating
        panel.isExcludedFromWindowsMenu = true
        panel.acceptsMouseMovedEvents = true
        panel.collectionBehavior = [.fullScreenAuxiliary]
        panel.contentView = glassSurface(radius:22,content:chrome)
        chrome.resize = { [weak self] rect in self?.layout(rect) }
        chrome.onDoubleClick = { [weak self] in self?.expand() }
        toolbar.onDoubleClick = chrome.onDoubleClick
        chrome.onHover = { [weak self] inside in self?.hover(inside) }
        avatar.image = NSApp.applicationIconImage
        avatar.imageScaling = .scaleProportionallyUpOrDown
        dot.wantsLayer = true
        dot.layer?.cornerRadius = 4
        dot.layer?.borderWidth = 1
        dot.layer?.borderColor = NSColor.white.withAlphaComponent(0.9).cgColor
        picker.alignment = .left
        picker.font = .systemFont(ofSize:13,weight:.semibold)
        picker.cell?.lineBreakMode = .byTruncatingTail
        picker.icon("chevron.down")
        picker.imagePosition = .imageTrailing
        take.accent = true
        canvas.wantsLayer = true
        canvas.layer?.masksToBounds = true
        canvas.layer?.cornerRadius = 18
        canvas.layer?.cornerCurve = .continuous
        canvas.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.06).cgColor
        preview.imageScaling = .scaleProportionallyUpOrDown
        preview.autoresizingMask = [.width,.height]
        preview.frame = canvas.bounds
        hint.textColor = .secondaryLabelColor
        hint.alignment = .center
        hint.font = .systemFont(ofSize:13,weight:.medium)
        canvas.addSubview(hint)
        canvas.addSubview(preview)
        for item in [canvas,surface,avatar,dot] { chrome.addSubview(item) }
        surface.isHidden = true
        surface.alphaValue = 0
        toolbar.resize = { [weak self] rect in self?.layoutButtons(rect) }
        for (button,handler) in [(picker,#selector(choose)),(take,#selector(takeOver)),(pause,#selector(togglePause)),
                                 (more,#selector(options)),(fold,#selector(collapse)),(close,#selector(hide))] {
            button.target = self
            button.action = handler
            toolbar.addSubview(button)
        }
        if let frame = panel.screen?.visibleFrame ?? NSScreen.main?.visibleFrame {
            panel.setFrameTopLeftPoint(NSPoint(x:frame.maxX-panel.frame.width-22,y:frame.maxY-48))
        }
        applySize(animate:false)
    }
    private func hover(_ inside:Bool) {
        hideWork?.cancel()
        if inside {
            hot = true
            reveal()
        } else {
            let work = DispatchWorkItem { [weak self] in
                self?.hot = false
                self?.reveal()
            }
            hideWork = work
            DispatchQueue.main.asyncAfter(deadline:.now() + 0.35,execute:work)
        }
    }
    private func reveal(animated:Bool = true) {
        let visible = exposed
        let opacity:CGFloat = visible ? 1 : 0
        guard opacity != surface.alphaValue || visible == surface.isHidden else { return }
        if visible { surface.isHidden = false }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = animated && deskMotion ? (visible ? 0.15 : 0.2) : 0
            context.timingFunction = CAMediaTimingFunction(name:.easeOut)
            surface.animator().alphaValue = opacity
        } completionHandler: { [weak self] in
            guard let self, !self.exposed else { return }
            self.surface.isHidden = true
        }
    }
    private func layout(_ rect:NSRect) {
        let offset:CGFloat = overlay ? 11 : 3
        let margin:CGFloat = overlay ? 11 : 4
        let bar = NSRect(x:margin,y:offset,width:max(0,rect.width-margin*2),height:38)
        surface.frame = bar
        toolbar.needsLayout = true
        avatar.frame = NSRect(x:bar.minX+5,y:bar.minY+5,width:28,height:28)
        dot.frame = NSRect(x:bar.minX+25,y:bar.minY+25,width:8,height:8)
        canvas.frame = NSRect(x:inset,y:pageTop,width:rect.width-inset*2,height:max(0,rect.height-pageTop-inset))
        hint.frame = NSRect(x:0,y:canvas.bounds.midY-10,width:canvas.bounds.width,height:22)
    }
    private func layoutButtons(_ rect:NSRect) {
        var right = rect.width - 5
        for button in [close,fold,more,pause,take] {
            if button.isHidden { continue }
            let width:CGFloat = button === take ? 54 : 28
            right -= width
            button.frame = NSRect(x:right,y:5,width:width,height:28)
            right -= 2
        }
        let titleWidth = ceil((picker.title as NSString).size(withAttributes:[.font:picker.font!]).width) + 30
        picker.frame = NSRect(x:39,y:4,width:min(titleWidth,max(32,right-45)),height:30)
    }
    private func applySize(animate:Bool = true) {
        guard let window else { return }
        let size = desiredSize, frame = window.frame
        let visible = window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? frame
        let x = max(visible.minX,min(frame.maxX-size.width,visible.maxX-size.width))
        let y = max(visible.minY,min(frame.maxY-size.height,visible.maxY-size.height))
        let target = NSRect(origin:NSPoint(x:x,y:y),size:size)
        window.minSize = folded ? size : self.size(374)
        window.maxSize = folded ? size : self.size(1600)
        refresh()
        if animate && deskMotion {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.21
                context.timingFunction = CAMediaTimingFunction(name:.easeInEaseOut)
                window.animator().setFrame(target,display:true)
            }
        } else { window.setFrame(target,display:true) }
    }
    func windowWillResize(_ sender:NSWindow,to frameSize:NSSize)->NSSize { folded ? desiredSize : size(frameSize.width) }
    func show(selecting target:BrowserTask? = nil) {
        if window == nil { build() }
        if let target, !manual, target !== selected {
            selected = target
            preview.image = nil
            fetching = nil
            reviewText = nil
            if folded { folded = false; applySize(animate:false) }
        }
        guard let window else { return }
        let entering = !window.isVisible
        if entering && deskMotion { window.alphaValue = 0 }
        if entering { hot = false; hideWork?.cancel() }
        window.orderFront(nil)
        let mouse = chrome.convert(window.mouseLocationOutsideOfEventStream,from:nil)
        if chrome.bounds.contains(mouse) && mouse.y <= 66 { hover(true) }
        if let event = NSApp.currentEvent, event.type == .keyDown {
            hover(true)
            DispatchQueue.main.asyncAfter(deadline:.now()+2.5) { [weak self] in
                guard let self, let window = self.window else { return }
                let p = self.chrome.convert(window.mouseLocationOutsideOfEventStream,from:nil)
                if !self.chrome.bounds.contains(p) || p.y > 66 { self.hover(false) }
            }
        }
        if entering {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = deskMotion ? 0.16 : 0
                window.animator().alphaValue = 1
            }
        }
        refresh()
        capture()
        schedule()
    }
    private func schedule() {
        timer?.invalidate()
        guard !folded && window?.isVisible == true && !(manual && selected?.web != nil) else { return }
        timer = Timer.scheduledTimer(withTimeInterval:manual ? 0.13 : 0.48,repeats:true) { [weak self] _ in self?.capture() }
    }
    func hideWorkTab() { if !manual { window?.close() } }
    @objc private func hide() { window?.close() }
    func windowWillClose(_ notification:Notification) {
        if let tab = selected, tab.manual { releaseTab(tab,paused:true,closing:true) }
        timer?.invalidate()
        playback?.invalidate()
        reviewText = nil
        preview.image = nil
        fetching = nil
    }
    private func capture() {
        guard window?.isVisible == true, !folded, let tab = selected, fetching == nil, !tab.stopped else { return }
        if tab.failedTarget != nil {
            preview.image = nil
            hint.stringValue = "加载失败，检查网络或本地服务后重试"
            hint.isHidden = false
            return
        }
        let id = tab.id
        fetching = id
        let display:(NSImage?)->Void = { [weak self] image in
            guard let self, self.fetching == id else { return }
            self.fetching = nil
            if self.selected?.id == id && self.window?.isVisible == true && !self.folded {
                self.preview.image = image
                self.hint.isHidden = image != nil
                if image == nil { self.hint.stringValue = "等待网页画面" }
            }
        }
        if let web = tab.web {
            if tab.manual { fetching = nil; return }
            let config = WKSnapshotConfiguration()
            config.snapshotWidth = NSNumber(value:max(458,min(1100,canvas.bounds.width)))
            web.takeSnapshot(with:config) { image,_ in display(image) }
        } else {
            desk.chromium.send(["action":"preview","tabId":id]) { reply in
                guard let encoded = (reply["result"] as? DeskData)?["image"] as? String,
                      let data = Data(base64Encoded:encoded) else { display(nil); return }
                display(NSImage(data:data))
            }
        }
    }
    private func title(_ tab:BrowserTask)->String {
        if tab.failedTarget != nil { return "页面没有加载成功" }
        let page = tab.web?.title ?? tab.title
        return page.isEmpty ? URL(string:tab.lastURL)?.host ?? "新网页" : String(page.prefix(60))
    }
    private func engine(_ tab:BrowserTask)->String { tab.engine == "webkit" ? "WebKit" : "Chromium" }
    func refresh() {
        guard window?.isVisible == true else { return }
        if selected == nil || selected?.stopped == true {
            selected = desk.tabs.last
            preview.image = nil
            fetching = nil
            reviewText = nil
        }
        let tab = selected
        let paused = tab?.paused == true
        picker.isEnabled = !manual && tab != nil
        picker.title = reviewText ?? tab.map { (manual ? ($0.sharedInput ? "共同操作 · " : "接管中 · ") : paused ? "已暂停 · " : "") + title($0) } ?? "碧琪的网页"
        picker.toolTip = tab.map { engine($0) + " · " + ($0.web?.url?.host ?? URL(string:$0.lastURL)?.host ?? "") + " · " + $0.state }
        dot.layer?.backgroundColor = (manual ? NSColor.systemGreen : paused ? .systemOrange : tab?.busy == nil ? .systemGray : rose).cgColor
        take.isEnabled = tab?.busy == nil && (tab?.failedTarget == nil || !paused)
        take.isHidden = folded
        take.title = tab == nil ? "打开" : manual ? "交还" : tab?.failedTarget != nil ? "重试" : "接管"
        take.setAccessibilityLabel(take.title)
        take.toolTip = tab == nil ? "打开网址" : manual ? "交还给碧琪" : tab?.failedTarget != nil ? "重新加载原始网址" : "放大网页，由你操作"
        pause.isHidden = manual || tab == nil
        pause.icon(paused ? "play.fill" : "pause.fill")
        pause.toolTip = paused ? "继续" : "暂停"
        pause.setAccessibilityLabel(paused ? "继续" : "暂停")
        fold.isHidden = manual
        fold.icon(folded ? "chevron.down" : "chevron.up")
        fold.toolTip = folded ? "展开网页" : "收成一条"
        fold.setAccessibilityLabel(folded ? "展开网页" : "收起网页")
        canvas.isHidden = folded
        if tab == nil { hint.stringValue = "让碧琪打开网页，或点上方「打开」输入网址"; hint.isHidden = false }
        chrome.needsLayout = true
        toolbar.needsLayout = true
        reveal()
    }
    @objc private func collapse() {
        guard !manual else { return }
        folded.toggle()
        applySize()
        schedule()
        if !folded { capture() }
    }
    @objc private func expand() {
        guard !manual else { return }
        if folded { collapse(); return }
        wide.toggle()
        applySize()
    }
    private func item(_ title:String,_ action:Selector,_ menu:NSMenu,enabled:Bool = true) -> NSMenuItem {
        let option = menu.addItem(withTitle:title,action:action,keyEquivalent:"")
        option.target = self
        option.isEnabled = enabled
        return option
    }
    @objc private func choose() {
        guard !manual else { return }
        let menu = NSMenu()
        let modes = ["personal":"我的网页","connector":"网页协作","learning":"学习","main":"聊天","thinking":"思考","project":"项目","metre":"节拍"]
        for tab in desk.tabs {
            let option = item("\(modes[tab.mode] ?? "任务") · \(engine(tab))    \(title(tab))",#selector(selectTab(_:)),menu)
            option.state = tab === selected ? .on : .off
            option.representedObject = tab.id
        }
        showMenu(menu,under:picker)
    }
    @objc private func selectTab(_ sender:NSMenuItem) {
        guard !manual, let tab = desk.tabs.first(where:{$0.id == sender.representedObject as? String}) else { return }
        selected = tab
        preview.image = nil
        fetching = nil
        reviewText = nil
        refresh()
        capture()
    }
    @objc private func options() {
        let menu = NSMenu()
        menu.autoenablesItems = false
        if let tab = selected {
            let info = item(engine(tab) + " · " + tab.state,#selector(options),menu,enabled:false)
            info.image = NSImage(systemSymbolName:"globe",accessibilityDescription:nil)
            menu.addItem(.separator())
        }
        _ = item(window?.level == .floating ? "取消置顶" : "始终置顶",#selector(pin),menu)
        if !manual { _ = item("打开网址…",#selector(openAddress),menu) }
        if !manual { _ = item(wide && !folded ? "恢复小窗" : "放大预览",#selector(expand),menu) }
        if let tab = selected {
            let steps = NSMenu()
            _ = item("依次回放操作记录",#selector(review),steps)
            steps.addItem(.separator())
            for event in tab.history.reversed() { _ = item(event,#selector(review),steps,enabled:false) }
            let entry = item("步骤回放",#selector(review),menu,enabled:!tab.history.isEmpty && !manual)
            entry.submenu = steps
            menu.addItem(.separator())
            _ = item("停止并关闭这个网页",#selector(stopTab),menu)
        }
        showMenu(menu,under:more)
    }
    private func showMenu(_ menu:NSMenu,under button:DeskButton) {
        menuOpen = true
        defer { menuOpen = false; hover(false) }
        menu.popUp(positioning:nil,at:NSPoint(x:button.frame.minX,y:39),in:toolbar)
    }
    @objc private func review() {
        playback?.invalidate()
        guard let tab = selected else { return }
        let events = tab.history
        var index = 0
        playback = Timer.scheduledTimer(withTimeInterval:1.3,repeats:true) { [weak self,weak tab] timer in
            guard let self, let tab, self.selected === tab, !tab.manual, index < events.count else {
                timer.invalidate(); self?.reviewText = nil; self?.refresh(); return
            }
            self.reviewText = "\(index+1)/\(events.count)  " + events[index]
            index += 1
            self.refresh()
        }
        playback?.fire()
    }
    @objc private func pin() { window?.level = window?.level == .floating ? .normal : .floating }
    @objc private func openAddress() {
        let dialog = NSAlert()
        dialog.messageText = "打开网址"
        let field = NSTextField(frame:NSRect(x:0,y:0,width:320,height:26))
        field.placeholderString = "输入网址或搜索词"
        dialog.accessoryView = field
        dialog.window.initialFirstResponder = field
        dialog.addButton(withTitle:"打开")
        dialog.addButton(withTitle:"取消")
        if dialog.runModal() == .alertFirstButtonReturn { desk.openAddress(field.stringValue) }
    }
    @objc private func takeOver() {
        if selected == nil { openAddress(); return }
        guard let tab = selected, tab.busy == nil else { return }
        if tab.manual { releaseTab(tab,paused:false); return }
        if tab.failedTarget != nil {
            _ = desk.route(["deskOwner":tab.owner,"action":"reload","tabId":tab.id]) { [weak self] _ in self?.capture() }
            return
        }
        tab.manual = true
        tab.safeRestore = nil
        if !tab.sharedInput { desk.pause(tab,true) }
        window?.beginTakeover()
        applySize()
        if let web = tab.web {
            web.removeFromSuperview()
            web.frame = canvas.bounds
            canvas.addSubview(web)
            window?.makeFirstResponder(web)
        } else {
            preview.input = { [weak self, weak tab] event in
                guard let self, let tab, tab.manual, !tab.stopped else { return }
                var fields = event
                fields["tabId"] = tab.id
                fields["action"] = "human"
                self.desk.chromium.send(fields) { [weak self] _ in self?.capture() }
            }
            window?.makeFirstResponder(preview)
        }
        schedule()
        tab.record(tab.sharedInput ? "共同操作" : "本人接管")
    }
    private func releaseTab(_ tab:BrowserTask,paused:Bool,closing:Bool = false) {
        tab.manual = false
        preview.input = nil
        preview.image = nil
        let paused = tab.panelPause(paused)
        if tab.web != nil { tab.park() }
        window?.endTakeover(closing:closing)
        desk.pause(tab,paused)
        applySize()
        capture()
        schedule()
    }
    @objc private func togglePause() {
        if let tab = selected { desk.pause(tab,!tab.paused) }
    }
    func detachIfEditing(_ tab:BrowserTask) {
        if selected === tab && tab.manual { releaseTab(tab,paused:true) }
    }
    @objc private func stopTab() {
        if let tab = selected {
            desk.remove(tab)
        }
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
