import AppKit
import CoreImage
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

/// Local C1 Pinkie Browser artwork loaded once from bundled ui/assets/pinkie-browser.
enum PinkieBrowserArt {
    private static let folder: URL? = {
        let candidates: [URL?] = [
            BundledRuntime.resourceRoot?.appendingPathComponent("ui/assets/pinkie-browser", isDirectory: true),
            Bundle.main.resourceURL?.appendingPathComponent("SuperPinkie/ui/assets/pinkie-browser", isDirectory: true),
        ]
        return candidates.compactMap { $0 }.first { FileManager.default.fileExists(atPath: $0.path) }
    }()
    private static func load(_ name: String) -> NSImage? {
        guard let url = folder?.appendingPathComponent(name) else { return nil }
        return NSImage(contentsOf: url)
    }
    private static func softened(_ image: NSImage?, saturation: CGFloat, contrast: CGFloat) -> NSImage? {
        guard let image, let data = image.tiffRepresentation,
              let ci = CIImage(data: data),
              let filter = CIFilter(name: "CIColorControls") else { return image }
        filter.setValue(ci, forKey: kCIInputImageKey)
        filter.setValue(saturation, forKey: kCIInputSaturationKey)
        filter.setValue(contrast, forKey: kCIInputContrastKey)
        guard let output = filter.outputImage else { return image }
        let rep = NSCIImageRep(ciImage: output)
        let result = NSImage(size: image.size)
        result.addRepresentation(rep)
        return result
    }
    static let badge: NSImage? = load("badge.png")
    static let logo: NSImage? = load("logo.png") ?? badge
    static let softLogoDay: NSImage? = softened(logo, saturation: 0.52, contrast: 0.90)
    static let softLogoNight: NSImage? = softened(logo, saturation: 0.58, contrast: 0.92)
    static let daySky: NSImage? = load("day.webp")
    static let nightSky: NSImage? = load("night.webp")
    static let pointer: NSImage? = load("pointer.png")
}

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

    func endInputSilently() {
        editing = false
        becomesKeyOnlyIfNeeded = true
        previousKey = nil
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
            if level == .floating && !hidesOnDeactivate { orderFrontRegardless() } else { orderFront(nil) }
        }
    }
}
private final class DeskTabPill: NSView {
    private var tracking: NSTrackingArea?
    private var inside = false
    private let dot = NSView()
    private let titleLabel = NSTextField(labelWithString: "")
    private let closeBtn = NSButton()
    var isSelected = false { didSet { updateFill() } }
    var onSelect: () -> Void = {}
    var onClose: () -> Void = {}

    init(title: String, dotColor: NSColor, tooltip: String, selected: Bool) {
        self.isSelected = selected
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = 11
        toolTip = tooltip

        dot.wantsLayer = true
        dot.layer?.cornerRadius = 3
        dot.layer?.backgroundColor = dotColor.cgColor

        titleLabel.stringValue = title
        titleLabel.font = .systemFont(ofSize: 11.5, weight: selected ? .semibold : .medium)
        titleLabel.textColor = selected ? .labelColor : .secondaryLabelColor
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.maximumNumberOfLines = 1

        closeBtn.isBordered = false
        closeBtn.bezelStyle = .regularSquare
        closeBtn.focusRingType = .none
        closeBtn.title = ""
        closeBtn.image = NSImage(systemSymbolName: "xmark", accessibilityDescription: "关闭标签页")?
            .withSymbolConfiguration(.init(pointSize: 8.5, weight: .bold))
        closeBtn.contentTintColor = .secondaryLabelColor
        closeBtn.toolTip = "关闭标签页"
        closeBtn.target = self
        closeBtn.action = #selector(closeTapped)

        addSubview(dot)
        addSubview(titleLabel)
        addSubview(closeBtn)
        updateFill()
    }
    required init?(coder: NSCoder) { fatalError() }

    var idealWidth: CGFloat {
        let textW = ceil((titleLabel.stringValue as NSString).size(withAttributes: [.font: titleLabel.font!]).width)
        return min(156, max(72, textW + 44))
    }

    override func layout() {
        super.layout()
        dot.frame = NSRect(x: 8, y: (bounds.height - 6) / 2, width: 6, height: 6)
        closeBtn.frame = NSRect(x: bounds.width - 20, y: (bounds.height - 16) / 2, width: 16, height: 16)
        titleLabel.frame = NSRect(x: 18, y: (bounds.height - 15) / 2, width: max(16, bounds.width - 40), height: 15)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .mouseEnteredAndExited], owner: self, userInfo: nil)
        addTrackingArea(area)
        tracking = area
    }

    override func mouseEntered(with event: NSEvent) { inside = true; updateFill() }
    override func mouseExited(with event: NSEvent) { inside = false; updateFill() }
    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        if closeBtn.frame.insetBy(dx: -2, dy: -2).contains(p) {
            onClose()
        } else {
            onSelect()
        }
    }
    override func viewDidChangeEffectiveAppearance() { super.viewDidChangeEffectiveAppearance(); updateFill() }
    @objc private func closeTapped() { onClose() }

    private func updateFill() {
        let alpha: CGFloat = isSelected ? 0.14 : inside ? 0.08 : 0.0
        layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(alpha).cgColor
        layer?.borderWidth = isSelected ? 0.5 : 0
        layer?.borderColor = NSColor.labelColor.withAlphaComponent(isSelected ? 0.16 : 0).cgColor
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
}

private final class SkyCoverView: NSView {
    var image: NSImage? { didSet { needsDisplay = true } }
    var dark = false { didSet { needsDisplay = true } }
    var fallbackColor: NSColor = NSColor(srgbRed: 0.992, green: 0.965, blue: 0.980, alpha: 1) { didSet { needsDisplay = true } }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func draw(_ dirtyRect: NSRect) {
        fallbackColor.setFill()
        dirtyRect.fill()
        if let image, image.size.width > 0, image.size.height > 0, bounds.width > 0, bounds.height > 0 {
            let scale = max(bounds.width / image.size.width, bounds.height / image.size.height)
            let w = image.size.width * scale
            let h = image.size.height * scale
            let rect = NSRect(x: (bounds.width - w) / 2, y: (bounds.height - h) / 2, width: w, height: h)
            // Soft high-dilution veil matching the chat wallpaper mist board (zero runtime blur).
            image.draw(in: rect, from: .zero, operation: .sourceOver, fraction: dark ? 0.50 : 0.46)
        }
        let stops: [(NSColor, CGFloat)] = dark ? [
            (NSColor(srgbRed: 0.094, green: 0.078, blue: 0.165, alpha: 0.14), 0.0),
            (NSColor(srgbRed: 0.118, green: 0.090, blue: 0.188, alpha: 0.40), 0.52),
            (NSColor(srgbRed: 0.149, green: 0.102, blue: 0.212, alpha: 0.64), 1.0),
        ] : [
            (NSColor(srgbRed: 1.0, green: 0.988, blue: 0.996, alpha: 0.18), 0.0),
            (NSColor(srgbRed: 1.0, green: 0.965, blue: 0.984, alpha: 0.44), 0.52),
            (NSColor(srgbRed: 0.984, green: 0.925, blue: 0.961, alpha: 0.68), 1.0),
        ]
        NSGradient(colorsAndLocations: stops[0], stops[1], stops[2])?.draw(in: bounds, angle: -90)
    }
}

private final class FocusRequestTextField: NSTextField {
    var onRequestFocus: () -> Void = {}
    override func mouseDown(with event: NSEvent) {
        onRequestFocus()
        super.mouseDown(with: event)
    }
}

private final class GradientCircleButton: NSButton {
    private let gradient = CAGradientLayer()
    private var tracking: NSTrackingArea?
    private var inside = false
    override var acceptsFirstResponder: Bool { false }
    override init(frame: NSRect) {
        super.init(frame: frame)
        isBordered = false
        bezelStyle = .regularSquare
        focusRingType = .none
        title = ""
        wantsLayer = true
        gradient.startPoint = CGPoint(x: 0.15, y: 0.15)
        gradient.endPoint = CGPoint(x: 0.88, y: 0.88)
        layer?.insertSublayer(gradient, at: 0)
        layer?.shadowRadius = 3
        layer?.shadowOpacity = 1
        layer?.shadowOffset = CGSize(width: 0, height: -1)
        image = NSImage(systemSymbolName: "arrow.right", accessibilityDescription: "前往")?
            .withSymbolConfiguration(.init(pointSize: 13.5, weight: .medium))
        imagePosition = .imageOnly
        toolTip = "前往"
        setAccessibilityLabel("前往")
        setDark(false)
    }
    required init?(coder: NSCoder) { fatalError() }
    func setDark(_ dark: Bool) {
        gradient.colors = dark ? [
            NSColor(srgbRed: 0.616, green: 0.369, blue: 0.478, alpha: 0.92).cgColor,
            NSColor(srgbRed: 0.510, green: 0.278, blue: 0.388, alpha: 0.94).cgColor,
        ] : [
            NSColor(srgbRed: 0.827, green: 0.545, blue: 0.659, alpha: 0.92).cgColor,
            NSColor(srgbRed: 0.741, green: 0.427, blue: 0.557, alpha: 0.94).cgColor,
        ]
        layer?.shadowColor = (dark
            ? NSColor.black.withAlphaComponent(0.24)
            : NSColor(srgbRed: 0.510, green: 0.290, blue: 0.384, alpha: 0.15)).cgColor
        contentTintColor = dark
            ? NSColor(srgbRed: 0.976, green: 0.933, blue: 0.957, alpha: 0.96)
            : NSColor(srgbRed: 1.0, green: 0.988, blue: 0.994, alpha: 0.98)
    }
    override func layout() {
        super.layout()
        let r = bounds.height / 2
        layer?.cornerRadius = r
        gradient.frame = bounds
        gradient.cornerRadius = r
    }
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .mouseEnteredAndExited], owner: self, userInfo: nil)
        addTrackingArea(area)
        tracking = area
    }
    override func mouseEntered(with event: NSEvent) { inside = true; alphaValue = 0.92 }
    override func mouseExited(with event: NSEvent) { inside = false; alphaValue = 1.0 }
}

private final class BrowserHomeView: NSView, NSTextFieldDelegate {
    override var isFlipped: Bool { true }
    private let sky = SkyCoverView()
    private let logoView = NSImageView()
    private let titleLabel = NSTextField(labelWithString: "")
    private let searchPill = NSView()
    private let searchIcon = NSImageView()
    let queryField = FocusRequestTextField()
    private let goButton = GradientCircleButton(frame: .zero)
    private let backButton = NSButton()
    private let feedbackPill = NSView()
    private let feedbackLabel = NSTextField(labelWithString: "")
    private var focused = false
    private var lastStyleKey = ""
    var showBackButton = false { didSet { backButton.isHidden = !showBackButton; needsLayout = true } }
    var onSubmit: (String) -> Void = { _ in }
    var onDismiss: () -> Void = {}
    var onRequestFocus: () -> Void = {}

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        addSubview(sky)

        logoView.image = PinkieBrowserArt.softLogoDay ?? PinkieBrowserArt.logo
        logoView.imageScaling = .scaleProportionallyUpOrDown
        logoView.wantsLayer = true
        logoView.layer?.shadowColor = NSColor(srgbRed: 0.271, green: 0.212, blue: 0.502, alpha: 0.08).cgColor
        logoView.layer?.shadowRadius = 5
        logoView.layer?.shadowOpacity = 1
        logoView.layer?.shadowOffset = CGSize(width: 0, height: -3)
        addSubview(logoView)

        titleLabel.alignment = .center
        titleLabel.isSelectable = false
        addSubview(titleLabel)

        searchPill.wantsLayer = true
        searchPill.layer?.shadowRadius = 16
        searchPill.layer?.shadowOpacity = 1
        searchPill.layer?.shadowOffset = CGSize(width: 0, height: -6)
        addSubview(searchPill)

        searchIcon.image = NSImage(systemSymbolName: "magnifyingglass", accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 15, weight: .medium))
        searchIcon.imageScaling = .scaleProportionallyDown
        searchPill.addSubview(searchIcon)

        queryField.isBordered = false
        queryField.drawsBackground = false
        queryField.focusRingType = .none
        queryField.usesSingleLineMode = true
        queryField.lineBreakMode = .byClipping
        queryField.delegate = self
        queryField.onRequestFocus = { [weak self] in self?.onRequestFocus() }
        queryField.setAccessibilityLabel("搜索或输入网址")
        searchPill.addSubview(queryField)

        goButton.target = self
        goButton.action = #selector(submitTapped)
        searchPill.addSubview(goButton)

        backButton.isBordered = false
        backButton.bezelStyle = .regularSquare
        backButton.focusRingType = .none
        backButton.wantsLayer = true
        backButton.title = "返回"
        backButton.font = .systemFont(ofSize: 12, weight: .semibold)
        backButton.target = self
        backButton.action = #selector(backTapped)
        backButton.isHidden = true
        addSubview(backButton)

        feedbackPill.wantsLayer = true
        feedbackPill.layer?.cornerRadius = 12
        feedbackPill.isHidden = true
        feedbackLabel.font = .systemFont(ofSize: 12, weight: .medium)
        feedbackLabel.alignment = .center
        feedbackLabel.lineBreakMode = .byTruncatingTail
        feedbackPill.addSubview(feedbackLabel)
        addSubview(feedbackPill)

        applyAppearance()
    }
    required init?(coder: NSCoder) { fatalError() }

    func clearInput() {
        queryField.stringValue = ""
        setFeedback(nil)
    }

    func setFeedback(_ message: String?) {
        let text = message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        feedbackLabel.stringValue = text
        feedbackPill.isHidden = text.isEmpty
        needsLayout = true
    }

    func setFocused(_ value: Bool) {
        guard focused != value else { return }
        focused = value
        applyAppearance()
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyAppearance()
    }

    private func applyAppearance() {
        let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let compact = bounds.width < 580 || bounds.height < 440
        let short = bounds.height < 190
        let titleSize: CGFloat = short ? 16 : compact ? 20 : min(36, max(22, bounds.height * 0.058))
        let styleKey = "\(dark)|\(focused)|\(compact)|\(short)|\(Int(titleSize.rounded()))"
        guard styleKey != lastStyleKey else { return }
        lastStyleKey = styleKey
        sky.dark = dark
        sky.fallbackColor = dark
            ? NSColor(srgbRed: 0.106, green: 0.090, blue: 0.157, alpha: 1)
            : NSColor(srgbRed: 0.992, green: 0.965, blue: 0.980, alpha: 1)
        sky.image = dark ? (PinkieBrowserArt.nightSky ?? PinkieBrowserArt.daySky) : (PinkieBrowserArt.daySky ?? PinkieBrowserArt.nightSky)

        logoView.image = dark
            ? (PinkieBrowserArt.softLogoNight ?? PinkieBrowserArt.logo)
            : (PinkieBrowserArt.softLogoDay ?? PinkieBrowserArt.logo)
        logoView.alphaValue = dark ? 0.72 : 0.62

        let titleColor = dark
            ? NSColor(srgbRed: 0.925, green: 0.878, blue: 0.925, alpha: 0.74)
            : NSColor(srgbRed: 0.361, green: 0.267, blue: 0.361, alpha: 0.72)
        let centerStyle = NSMutableParagraphStyle()
        centerStyle.alignment = .center
        let attr = NSMutableAttributedString(string: "Pinkie ", attributes: [
            .font: NSFont.systemFont(ofSize: titleSize, weight: .semibold),
            .foregroundColor: titleColor,
            .kern: -0.4,
            .paragraphStyle: centerStyle,
        ])
        attr.append(NSAttributedString(string: "浏览器", attributes: [
            .font: NSFont.systemFont(ofSize: titleSize * 0.94, weight: .medium),
            .foregroundColor: titleColor,
            .kern: 0.3,
            .paragraphStyle: centerStyle,
        ]))
        titleLabel.attributedStringValue = attr
        titleLabel.alignment = .center

        searchPill.layer?.backgroundColor = (dark
            ? NSColor(srgbRed: 0.133, green: 0.110, blue: 0.188, alpha: 0.78)
            : NSColor(srgbRed: 1, green: 0.992, blue: 0.996, alpha: 0.82)).cgColor
        searchPill.layer?.borderWidth = focused ? 1.5 : 1.0
        searchPill.layer?.borderColor = (focused
            ? NSColor(srgbRed: 0.776, green: 0.447, blue: 0.580, alpha: 0.48)
            : dark ? NSColor.white.withAlphaComponent(0.22) : NSColor(srgbRed: 0.855, green: 0.745, blue: 0.808, alpha: 0.64)).cgColor
        searchPill.layer?.shadowColor = (dark
            ? NSColor.black.withAlphaComponent(0.26)
            : NSColor(srgbRed: 0.451, green: 0.302, blue: 0.396, alpha: 0.10)).cgColor
        goButton.setDark(dark)

        let inputColor = dark
            ? NSColor(srgbRed: 0.973, green: 0.937, blue: 0.961, alpha: 1)
            : NSColor(srgbRed: 0.227, green: 0.157, blue: 0.235, alpha: 1)
        let placeholderColor = dark
            ? NSColor(srgbRed: 0.859, green: 0.855, blue: 0.937, alpha: 0.78)
            : NSColor(srgbRed: 0.443, green: 0.427, blue: 0.506, alpha: 0.82)
        let inputFont = NSFont.systemFont(ofSize: compact ? 13.5 : 15.5, weight: .regular)
        queryField.font = inputFont
        queryField.textColor = inputColor
        queryField.placeholderAttributedString = NSAttributedString(string: "搜索或输入网址", attributes: [
            .font: inputFont,
            .foregroundColor: placeholderColor,
        ])
        searchIcon.contentTintColor = inputColor.withAlphaComponent(0.56)

        backButton.layer?.backgroundColor = (dark
            ? NSColor(srgbRed: 0.384, green: 0.196, blue: 0.310, alpha: 0.92)
            : NSColor(srgbRed: 0.973, green: 0.898, blue: 0.945, alpha: 0.94)).cgColor
        backButton.contentTintColor = dark
            ? NSColor(srgbRed: 1.0, green: 0.710, blue: 0.831, alpha: 1)
            : NSColor(srgbRed: 0.624, green: 0.141, blue: 0.361, alpha: 1)

        feedbackPill.layer?.backgroundColor = (dark
            ? NSColor(srgbRed: 0.227, green: 0.188, blue: 0.255, alpha: 0.94)
            : NSColor(srgbRed: 1.0, green: 0.984, blue: 0.996, alpha: 0.94)).cgColor
        feedbackLabel.textColor = dark
            ? NSColor(srgbRed: 1.0, green: 0.678, blue: 0.733, alpha: 1)
            : NSColor(srgbRed: 0.624, green: 0.129, blue: 0.282, alpha: 1)
    }

    override func layout() {
        super.layout()
        sky.frame = bounds
        applyAppearance()
        let w = bounds.width, h = bounds.height
        let compact = w < 580 || h < 440
        let short = h < 190
        let logoSize: CGFloat = short || logoView.image == nil ? 0 : compact ? min(64, max(42, h * 0.19)) : min(106, max(56, h * 0.18))
        let titleH: CGFloat = short ? 22 : compact ? 28 : 46
        let pillH: CGFloat = short ? 36 : compact ? 40 : 54
        let pillW: CGFloat = compact ? min(380, max(210, w * 0.84)) : min(540, max(260, w * 0.86))
        let gap1: CGFloat = logoSize > 0 ? (compact ? 6 : max(10, h * 0.017)) : 0
        let gap2: CGFloat = short ? 8 : compact ? 14 : max(18, h * 0.036)
        let totalH = logoSize + gap1 + titleH + gap2 + pillH
        let topOffset = max(12, (h - totalH) / 2 - (short ? 0 : h * 0.04))

        logoView.isHidden = logoSize <= 0
        logoView.frame = NSRect(x: (w - logoSize) / 2, y: topOffset, width: logoSize, height: logoSize)
        let titleY = topOffset + logoSize + gap1
        titleLabel.frame = NSRect(x: 12, y: titleY, width: max(0, w - 24), height: titleH)

        let pillY = titleY + titleH + gap2
        searchPill.frame = NSRect(x: (w - pillW) / 2, y: pillY, width: pillW, height: pillH)
        searchPill.layer?.cornerRadius = pillH / 2

        let iconSize: CGFloat = compact ? 16 : 20
        let padL: CGFloat = compact ? 13 : 18
        let goSize: CGFloat = short ? 28 : compact ? 30 : 40
        let padR: CGFloat = (pillH - goSize) / 2
        searchIcon.frame = NSRect(x: padL, y: (pillH - iconSize) / 2, width: iconSize, height: iconSize)
        goButton.frame = NSRect(x: pillW - padR - goSize, y: (pillH - goSize) / 2, width: goSize, height: goSize)
        let fieldX = padL + iconSize + (compact ? 7 : 11)
        let fieldH: CGFloat = compact ? 20 : 24
        queryField.frame = NSRect(x: fieldX, y: (pillH - fieldH) / 2, width: max(40, goButton.frame.minX - fieldX - 8), height: fieldH)

        backButton.frame = NSRect(x: max(10, w - 64), y: 10, width: 54, height: 26)
        backButton.layer?.cornerRadius = 13

        if !feedbackPill.isHidden {
            let textW = ceil((feedbackLabel.stringValue as NSString).size(withAttributes: [.font: feedbackLabel.font!]).width)
            let boxW = min(max(120, textW + 24), max(120, w - 24))
            feedbackPill.frame = NSRect(x: (w - boxW) / 2, y: max(pillY + pillH + 8, h - 36), width: boxW, height: 26)
            feedbackLabel.frame = NSRect(x: 10, y: 4, width: boxW - 20, height: 18)
        }
    }

    override func mouseDown(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        if searchPill.frame.contains(p) {
            onRequestFocus()
            return
        }
        window?.performDrag(with: event)
    }

    @objc private func submitTapped() {
        let value = queryField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty {
            onRequestFocus()
        } else {
            onSubmit(value)
        }
    }
    @objc private func backTapped() { onDismiss() }

    func controlTextDidBeginEditing(_ obj: Notification) { setFocused(true) }
    func controlTextDidEndEditing(_ obj: Notification) { setFocused(false) }
    func controlTextDidChange(_ obj: Notification) { setFeedback(nil) }
    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            submitTapped()
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            onDismiss()
            return true
        }
        return false
    }
}

final class BrowserPanel:NSObject, NSWindowDelegate {
    private unowned let desk:BrowserDesk
    private var window:DeskCardWindow?
    private weak var fullScreenOwner: NSWindow?
    private var presented = false
    private let chrome = CardContent()
    private let toolbar = CardContent()
    private lazy var surface = glassSurface(radius:19,content:toolbar)
    private let avatar = NSImageView()
    // Keep a visible window's identity and close control outside page content.
    private var tabBarHeight: CGFloat { folded ? 0 : 28 }
    private var pageTop: CGFloat { header + tabBarHeight }
    private let dot = NSView()
    private let back = DeskButton("返回上一页",symbol:"chevron.left")
    private let forward = DeskButton("前进",symbol:"chevron.right")
    private let picker = DeskButton("切换网页")
    private let take = DeskButton("接管")
    private let pause = DeskButton("暂停",symbol:"pause.fill")
    private let more = DeskButton("更多",symbol:"ellipsis")
    private let fold = DeskButton("收起网页",symbol:"chevron.up")
    private let close = DeskButton("隐藏窗口，保留网页",symbol:"xmark")
    private let tabBar = CardContent()
    private let tabScroll = NSScrollView()
    private let tabStrip = CardContent()
    private let addTab = DeskButton("新建标签页",symbol:"plus")
    private var tabSignature = ""
    private let preview = DeskPreview()
    private let homeView = BrowserHomeView()
    private let canvas = NSView()
    private let hint = NSTextField(labelWithString:"")
    private weak var selected:BrowserTask?
    private var timer:Timer?, playback:Timer?
    private var fetching: UUID?
    private var folded = false
    private var wide = false
    private var userSize: NSSize?
    private var programmaticResize = false
    private var addressOverlay = false
    private var homeEditing = false
    private var reviewText:String?
    private let header:CGFloat = 44
    private let inset:CGFloat = 4
    private var minUnfoldedHeight:CGFloat { pageTop + inset + 220 }
    private var manual:Bool { selected?.manual == true }
    private var showingHome:Bool { !folded && (addressOverlay || selected == nil) }
    init(desk:BrowserDesk) { self.desk = desk; super.init() }

    // Default aspect ratio for presets; users can still resize width and height freely.
    private func size(_ width:CGFloat) -> NSSize {
        NSSize(width:width,height:folded ? header : pageTop + inset + round((width - inset*2)*740/1100))
    }
    private var desiredSize:NSSize {
        let screen = window?.screen ?? NSScreen.main
        let bounds = screen?.visibleFrame.size ?? NSSize(width:1280,height:800)
        if !folded, !manual, !wide, let custom = userSize {
            let maxW = max(374, min(1600, bounds.width - 12))
            let maxH = max(minUnfoldedHeight, min(1400, bounds.height - 12))
            return NSSize(width: min(maxW, max(374, custom.width)), height: min(maxH, max(minUnfoldedHeight, custom.height)))
        }
        let maxWidth = min(bounds.width-24,(bounds.height-90)*1100/740)
        return size(min(maxWidth,folded ? 302 : manual || wide ? 830 : 458))
    }
    private func build() {
        let panel = DeskCardWindow(contentRect:NSRect(origin:.zero,size:desiredSize),
            styleMask:[.borderless,.nonactivatingPanel,.resizable],backing:.buffered,defer:false)
        window = panel
        panel.isReleasedWhenClosed = false
        panel.title = "Pinkie 浏览器"
        panel.delegate = self
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.level = .floating
        panel.isExcludedFromWindowsMenu = true
        panel.acceptsMouseMovedEvents = true
        panel.collectionBehavior = [.moveToActiveSpace,.fullScreenAuxiliary]
        panel.contentView = glassSurface(radius:22,content:chrome)
        chrome.resize = { [weak self] rect in self?.layout(rect) }
        chrome.onDoubleClick = { [weak self] in self?.expand() }
        toolbar.onDoubleClick = chrome.onDoubleClick
        avatar.image = PinkieBrowserArt.badge ?? NSApp.applicationIconImage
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
        homeView.autoresizingMask = [.width,.height]
        homeView.frame = canvas.bounds
        homeView.isHidden = true
        homeView.onRequestFocus = { [weak self] in self?.beginHomeInput() }
        homeView.onDismiss = { [weak self] in self?.dismissAddressOverlay() }
        homeView.onSubmit = { [weak self] query in self?.submitAddress(query) }
        canvas.addSubview(hint)
        canvas.addSubview(preview)
        canvas.addSubview(homeView)
        tabScroll.drawsBackground = false
        tabScroll.borderType = .noBorder
        tabScroll.hasHorizontalScroller = false
        tabScroll.hasVerticalScroller = false
        tabScroll.documentView = tabStrip
        addTab.target = self
        addTab.action = #selector(openAddress)
        tabBar.addSubview(tabScroll)
        tabBar.addSubview(addTab)
        tabBar.resize = { [weak self] rect in self?.layoutTabBar(rect) }
        for item in [canvas,tabBar,surface,avatar,dot] { chrome.addSubview(item) }
        toolbar.resize = { [weak self] rect in self?.layoutButtons(rect) }
        for (button,handler) in [(back,#selector(goBack)),(forward,#selector(goForward)),(picker,#selector(choose)),(take,#selector(takeOver)),(pause,#selector(togglePause)),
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
    private func layout(_ rect:NSRect) {
        let bar = NSRect(x: inset, y: 3, width: max(0, rect.width - inset * 2), height: 38)
        surface.frame = bar
        toolbar.needsLayout = true
        avatar.frame = NSRect(x:bar.minX+5,y:bar.minY+5,width:28,height:28)
        dot.frame = NSRect(x:bar.minX+25,y:bar.minY+25,width:8,height:8)
        tabBar.isHidden = folded
        tabBar.frame = NSRect(x: inset + 4, y: header, width: max(0, rect.width - inset * 2 - 8), height: tabBarHeight)
        tabBar.needsLayout = true
        canvas.frame = NSRect(x:inset,y:pageTop,width:rect.width-inset*2,height:max(0,rect.height-pageTop-inset))
        hint.frame = NSRect(x:0,y:canvas.bounds.midY-10,width:canvas.bounds.width,height:22)
        homeView.frame = canvas.bounds
        if let web = selected?.web, web.superview === canvas { web.frame = canvas.bounds }
    }
    private func layoutTabBar(_ rect:NSRect) {
        guard !folded, rect.width > 0 else { return }
        let addW: CGFloat = 24
        addTab.frame = NSRect(x: max(0, rect.width - addW), y: 2, width: addW, height: 22)
        tabScroll.frame = NSRect(x: 0, y: 0, width: max(0, rect.width - addW - 4), height: rect.height)
        var x: CGFloat = 0
        for case let pill as DeskTabPill in tabStrip.subviews {
            let w = pill.idealWidth
            pill.frame = NSRect(x: x, y: 2, width: w, height: 22)
            x += w + 4
        }
        tabStrip.frame = NSRect(x: 0, y: 0, width: max(tabScroll.bounds.width, x), height: rect.height)
        if let activePill = tabStrip.subviews.compactMap({ $0 as? DeskTabPill }).first(where: { $0.isSelected }) {
            tabStrip.scrollToVisible(activePill.frame)
        }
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
        var left: CGFloat = 38
        for button in [back, forward] {
            if button.isHidden { continue }
            button.frame = NSRect(x: left, y: 5, width: 26, height: 28)
            left += 27
        }
        let titleWidth = ceil((picker.title as NSString).size(withAttributes:[.font:picker.font!]).width) + 30
        picker.frame = NSRect(x:left + 1,y:4,width:min(titleWidth,max(32,right-left-6)),height:30)
    }
    private func applySize(animate:Bool = true) {
        guard let window else { return }
        let size = desiredSize, frame = window.frame
        let visible = window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? frame
        let x = max(visible.minX,min(frame.maxX-size.width,visible.maxX-size.width))
        let y = max(visible.minY,min(frame.maxY-size.height,visible.maxY-size.height))
        let target = NSRect(origin:NSPoint(x:x,y:y),size:size)
        window.minSize = folded ? size : NSSize(width: 374, height: minUnfoldedHeight)
        window.maxSize = folded ? size : NSSize(width: max(374, min(1600, visible.width)), height: max(minUnfoldedHeight, min(1400, visible.height)))
        refresh()
        programmaticResize = true
        if animate && deskMotion {
            NSAnimationContext.runAnimationGroup({ context in
                context.duration = 0.21
                context.timingFunction = CAMediaTimingFunction(name:.easeInEaseOut)
                window.animator().setFrame(target,display:true)
            }, completionHandler: { [weak self] in self?.programmaticResize = false })
        } else {
            window.setFrame(target,display:true)
            programmaticResize = false
        }
    }
    func windowWillResize(_ sender:NSWindow,to frameSize:NSSize)->NSSize {
        if folded { return desiredSize }
        let visible = (sender.screen ?? NSScreen.main)?.visibleFrame.size ?? NSSize(width: 1600, height: 1400)
        let maxW = max(374, min(1600, visible.width))
        let maxH = max(minUnfoldedHeight, min(1400, visible.height))
        return NSSize(width: min(maxW, max(374, frameSize.width)), height: min(maxH, max(minUnfoldedHeight, frameSize.height)))
    }
    func windowDidResize(_ notification: Notification) {
        guard !folded, !programmaticResize, let window else { return }
        if !manual && !wide { userSize = window.frame.size }
    }
    // Only the visible preview follows the main window to its full-screen Space.
    // Never attach the background WebKit hosts or broadcast them to all Spaces.
    func followFullScreen(_ owner: NSWindow?) {
        fullScreenOwner = owner
        guard presented, let window else { return }
        if window.parent !== owner {
            window.parent?.removeChildWindow(window)
            owner?.addChildWindow(window, ordered: .above)
        }
        if let screen = owner?.screen ?? window.screen {
            let bounds = screen.visibleFrame
            var frame = window.frame
            frame.origin.x = max(bounds.minX, min(frame.minX, bounds.maxX - frame.width))
            frame.origin.y = max(bounds.minY, min(frame.minY, bounds.maxY - frame.height))
            if frame.origin != window.frame.origin { window.setFrameOrigin(frame.origin) }
        }
    }
    /// Keeps the visible browser card on top without stealing keyboard focus or
    /// vanishing when focus moves between windows or apps.
    func keepAbove(_ owner: NSWindow?) {
        guard presented, let window, window.isVisible, !window.isMiniaturized else { return }
        if window.alphaValue < 1 { window.alphaValue = 1 }
        guard window.parent == nil, NSApp.isActive, window.isOnActiveSpace else { return }
        if window.level == .floating {
            window.orderFront(nil)
            return
        }
        guard let owner, owner !== window, owner.isVisible, !owner.isMiniaturized,
              window.level == owner.level else { return }
        window.order(.above, relativeTo: owner.windowNumber)
    }
    func show(selecting target:BrowserTask? = nil) {
        if window == nil { build() }
        if target != nil {
            addressOverlay = false
            endHomeInput(closing: false)
        }
        if let target, !manual, target !== selected {
            selected = target
            desk.noteSelectedTab(target.id)
            preview.image = nil
            fetching = nil
            reviewText = nil
            if folded { folded = false; applySize(animate:false) }
        }
        guard let window else { return }
        let entering = !window.isVisible
        if entering && deskMotion { window.alphaValue = 0 }
        else if !entering && window.alphaValue < 1 { window.alphaValue = 1 }
        presented = true
        if let fullScreenOwner { followFullScreen(fullScreenOwner) }
        if window.level == .floating { window.orderFrontRegardless() } else { window.orderFront(nil) }
        if fullScreenOwner == nil { keepAbove(desk.host?.window) }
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
        presented = false
        addressOverlay = false
        homeView.clearInput()
        endHomeInput(closing: true)
        if let window { window.parent?.removeChildWindow(window) }
        if let tab = selected, tab.manual { releaseTab(tab,paused:true,closing:true) }
        timer?.invalidate()
        playback?.invalidate()
        reviewText = nil
        preview.image = nil
        fetching = nil
    }
    func windowDidResignKey(_ notification: Notification) {
        guard homeEditing, !manual else { return }
        homeEditing = false
        homeView.setFocused(false)
        window?.endInputSilently()
    }
    private func capture() {
        guard window?.isVisible == true, !folded, !showingHome, let tab = selected, fetching == nil, !tab.stopped else { return }
        if tab.failedTarget != nil {
            preview.image = nil
            hint.stringValue = "加载失败，检查网络或本地服务后重试"
            hint.isHidden = false
            return
        }
        if tab.dormant {
            tab.wakeIfNeeded()
            preview.image = nil; hint.stringValue = "正在恢复网页…"; hint.isHidden = false
            return
        }
        let id = tab.id
        let request = UUID()
        fetching = request
        let display:(NSImage?)->Void = { [weak self] image in
            guard let self, self.fetching == request else { return }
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
        let live = tab.web?.title ?? ""
        let page = live.isEmpty ? tab.title : live
        return page.isEmpty ? URL(string:tab.lastURL)?.host ?? "新网页" : String(page.prefix(60))
    }
    private func engine(_ tab:BrowserTask)->String { tab.engine == "webkit" ? "WebKit" : "Chromium" }
    func refresh() {
        guard window?.isVisible == true else { return }
        if selected == nil || selected?.stopped == true {
            selected = desk.preferredInitialTab()
            preview.image = nil; fetching = nil; reviewText = nil
            desk.noteSelectedTab(selected?.id)
        }
        if let tab = selected, !folded, !showingHome, tab.dormant { tab.wakeIfNeeded() }
        let tab = selected
        let paused = tab?.paused == true
        let homeVisible = showingHome
        let canBack = tab.map { $0.web != nil ? ($0.web?.canGoBack == true) : ($0.busy == nil) } ?? false
        let canForward = tab.map { $0.web != nil ? ($0.web?.canGoForward == true) : false } ?? false
        back.isHidden = folded || tab == nil || homeVisible
        back.isEnabled = canBack
        forward.isHidden = folded || tab == nil || homeVisible || !canForward
        forward.isEnabled = canForward
        picker.isEnabled = !manual && tab != nil && !homeVisible
        picker.title = reviewText ?? tab.map { (manual ? ($0.sharedInput ? "共同操作 · " : "接管中 · ") : paused ? "已暂停 · " : "") + title($0) } ?? "Pinkie 的网页"
        picker.toolTip = tab.map { engine($0) + " · " + ($0.web?.url?.host ?? URL(string:$0.lastURL)?.host ?? "") + " · " + $0.state } ?? "Pinkie 浏览器"
        dot.layer?.backgroundColor = (manual ? NSColor.systemGreen : paused ? .systemOrange : tab?.busy == nil ? .systemGray : rose).cgColor
        take.isEnabled = homeVisible || (tab?.busy == nil && (tab?.failedTarget == nil || !paused))
        take.isHidden = folded
        take.title = tab == nil ? "打开" : addressOverlay ? "返回" : manual ? "交还" : tab?.failedTarget != nil ? "重试" : "接管"
        take.setAccessibilityLabel(take.title)
        take.toolTip = tab == nil ? "打开网址" : addressOverlay ? "返回当前网页" : manual ? "交还给碧琪" : tab?.failedTarget != nil ? "重新加载原始网址" : "放大网页，由你操作"
        pause.isHidden = manual || tab == nil || homeVisible
        pause.icon(paused ? "play.fill" : "pause.fill")
        pause.toolTip = paused ? "继续" : "暂停"
        pause.setAccessibilityLabel(paused ? "继续" : "暂停")
        fold.isHidden = manual
        fold.icon(folded ? "chevron.down" : "chevron.up")
        fold.toolTip = folded ? "展开网页" : "收成一条"
        fold.setAccessibilityLabel(folded ? "展开网页" : "收起网页")
        canvas.isHidden = folded
        tabBar.isHidden = folded
        homeView.isHidden = !homeVisible
        homeView.showBackButton = addressOverlay && tab != nil
        if homeVisible {
            if canvas.subviews.last !== homeView { canvas.addSubview(homeView, positioned: .above, relativeTo: nil) }
            preview.isHidden = true
            hint.isHidden = true
        } else {
            preview.isHidden = false
            homeView.clearInput()
            if homeEditing && !manual { endHomeInput(closing: false) }
        }
        rebuildTabBar()
        chrome.needsLayout = true
        toolbar.needsLayout = true
    }
    private func rebuildTabBar() {
        let sig = desk.tabs.map { tab in
            let sel = tab === selected ? "1" : "0"
            return "\(tab.id)|\(sel)|\(tab.manual ? 1 : 0)|\(tab.paused ? 1 : 0)|\(tab.dormant ? 1 : 0)|\(tab.busy != nil ? 1 : 0)|\(title(tab))"
        }.joined(separator: "\n")
        guard sig != tabSignature else { return }
        tabSignature = sig
        tabStrip.subviews.forEach { $0.removeFromSuperview() }
        for tab in desk.tabs {
            let dotColor: NSColor = tab.manual ? .systemGreen : tab.paused ? .systemOrange : tab.dormant ? .secondaryLabelColor.withAlphaComponent(0.45) : tab.busy == nil ? .systemGray : rose
            let tip = "\(engine(tab)) · \(tab.web?.url?.host ?? URL(string: tab.lastURL)?.host ?? "") · \(tab.state)"
            let pill = DeskTabPill(title: title(tab), dotColor: dotColor, tooltip: tip, selected: tab === selected)
            pill.onSelect = { [weak self, weak tab] in
                guard let self, let tab, !tab.stopped else { return }
                self.switchToTab(tab)
            }
            pill.onClose = { [weak self, weak tab] in
                guard let self, let tab, !tab.stopped else { return }
                self.desk.remove(tab)
            }
            tabStrip.addSubview(pill)
        }
        tabBar.needsLayout = true
    }
    private func switchToTab(_ tab: BrowserTask) {
        if addressOverlay {
            addressOverlay = false
            endHomeInput(closing: false)
        }
        if tab === selected {
            refresh()
            capture()
            return
        }
        let keepLiveManual = selected?.manual == true && selected?.owner == "local-user"
            && tab.owner == "local-user" && tab.busy == nil && tab.failedTarget == nil
        if keepLiveManual, let current = selected {
            // Swap live takeover tabs in-place without bouncing endTakeover/window size.
            current.manual = false
            preview.input = nil
            preview.image = nil
            if current.web != nil { current.park() }
            desk.pause(current, current.panelPause(false))
            selected = tab
            desk.noteSelectedTab(tab.id)
            tab.wakeIfNeeded()
            fetching = nil
            reviewText = nil
            tab.manual = true
            tab.safeRestore = nil
            if !tab.sharedInput { desk.pause(tab, true) }
            if let web = tab.web {
                web.removeFromSuperview()
                web.frame = canvas.bounds
                canvas.addSubview(web)
                window?.makeFirstResponder(web)
            }
            refresh()
            schedule()
            tab.record(tab.sharedInput ? "共同操作" : "本人接管")
            return
        }
        if let current = selected, current.manual {
            releaseTab(current, paused: false)
        }
        selected = tab
        desk.noteSelectedTab(tab.id)
        tab.wakeIfNeeded()
        preview.image = nil
        fetching = nil
        reviewText = nil
        refresh()
        capture()
    }
    @objc private func goBack() {
        guard let tab = selected, !tab.stopped else { return }
        if let web = tab.web {
            guard web.canGoBack else { return }
            web.goBack()
            refresh()
            if !tab.manual { DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in self?.capture() } }
        } else if tab.busy == nil {
            desk.chromium.send(["action": "back", "tabId": tab.id]) { [weak self] _ in
                self?.refresh()
                self?.capture()
            }
        }
    }
    @objc private func goForward() {
        guard let tab = selected, !tab.stopped else { return }
        if let web = tab.web {
            guard web.canGoForward else { return }
            web.goForward()
            refresh()
            if !tab.manual { DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in self?.capture() } }
        } else if tab.busy == nil {
            desk.chromium.send(["action": "forward", "tabId": tab.id]) { [weak self] _ in
                self?.refresh()
                self?.capture()
            }
        }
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
        userSize = nil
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
        let modes = ["personal":"我的网页","connector":"网页协作","gemini":"Gemini 协作","doubao":"豆包协作","deepseek":"DeepSeek 协作","learning":"学习","main":"聊天","thinking":"思考","project":"项目","metre":"节拍","unrestricted":"无限制"]
        for tab in desk.tabs {
            let option = item("\(modes[tab.mode] ?? "任务") · \(engine(tab))    \(title(tab))",#selector(selectTab(_:)),menu)
            option.state = tab === selected ? .on : .off
            option.representedObject = tab.id
        }
        showMenu(menu,under:picker)
    }
    @objc private func selectTab(_ sender:NSMenuItem) {
        guard let tab = desk.tabs.first(where:{$0.id == sender.representedObject as? String}) else { return }
        switchToTab(tab)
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
        if !desk.recentClosed.isEmpty {
            menu.addItem(.separator())
            _ = item("重新打开刚关闭的网页",#selector(reopenLastClosed),menu)
            let recent = NSMenu()
            for entry in desk.recentClosed {
                let row = item(entry.menuLabel,#selector(reopenRecent(_:)),recent)
                row.representedObject = entry.url; row.toolTip = entry.url
            }
            recent.addItem(.separator())
            _ = item("清空最近记录",#selector(clearRecentClosed),recent)
            item("最近关闭",#selector(reopenLastClosed),menu).submenu = recent
        }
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
    @objc private func pin() {
        guard let window else { return }
        let pinned = window.level != .floating
        window.hidesOnDeactivate = false
        window.level = pinned ? .floating : .normal
        if pinned { window.orderFrontRegardless() }
        else if fullScreenOwner == nil { keepAbove(desk.host?.window) }
    }
    private func beginHomeInput() {
        guard let window, showingHome, !manual else { return }
        if !homeEditing {
            homeEditing = true
            window.beginTakeover()
        } else if !window.isKeyWindow {
            window.makeKeyAndOrderFront(nil)
        }
        homeView.setFocused(true)
        window.makeFirstResponder(homeView.queryField)
    }
    private func endHomeInput(closing: Bool) {
        guard homeEditing else { return }
        homeEditing = false
        homeView.setFocused(false)
        if !manual { window?.endTakeover(closing: closing) }
    }
    private func dismissAddressOverlay() {
        if addressOverlay {
            addressOverlay = false
            homeView.clearInput()
            endHomeInput(closing: false)
            refresh()
            capture()
        } else {
            endHomeInput(closing: false)
        }
    }
    private func submitAddress(_ query: String) {
        if let error = desk.openAddress(query) {
            homeView.setFeedback(error)
            beginHomeInput()
        } else {
            addressOverlay = false
            homeView.clearInput()
            endHomeInput(closing: false)
        }
    }
    @objc private func openAddress() {
        if let current = selected, current.manual {
            releaseTab(current, paused: false)
        }
        if folded {
            folded = false
            applySize(animate: false)
        }
        addressOverlay = selected != nil
        homeView.clearInput()
        refresh()
        beginHomeInput()
    }
    @objc private func takeOver() {
        if addressOverlay { dismissAddressOverlay(); return }
        if selected == nil { openAddress(); return }
        guard let tab = selected, tab.busy == nil else { return }
        if tab.manual { releaseTab(tab,paused:false); return }
        if tab.failedTarget != nil {
            _ = desk.route(["deskOwner":tab.owner,"action":"reload","tabId":tab.id]) { [weak self] _ in self?.capture() }
            return
        }
        fetching = nil
        preview.image = nil
        tab.wakeIfNeeded()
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
        fetching = nil
        preview.input = nil
        preview.image = nil
        let paused = tab.panelPause(paused)
        if tab.web != nil { tab.park() }
        window?.endTakeover(closing:closing)
        desk.pause(tab,paused)
        applySize(animate: !closing)
        guard !closing else { return }
        if fullScreenOwner == nil { keepAbove(desk.host?.window) }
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
        if let tab = selected { desk.remove(tab) }
    }
    @objc private func reopenLastClosed() { desk.reopenLastClosed() }
    @objc private func reopenRecent(_ sender: NSMenuItem) {
        if let url = sender.representedObject as? String { desk.reopenRecent(url: url) }
    }
    @objc private func clearRecentClosed() { desk.clearRecentClosed() }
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
