import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const file = fileURLToPath(import.meta.url);
const source = path.resolve(path.dirname(file), '../desktop/macos/pinkie/Sources');

const fixture = `
import AppKit
import Foundation
import WebKit

@main struct BrowserPersistenceFixture {
    @MainActor static func main() throws {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let store = URL(fileURLWithPath: CommandLine.arguments[1])
        let delegate = AppDelegate()

        // 1) Open 3 tabs, close 1 into recentClosed, select tab A, then quit (stop).
        let desk1 = BrowserDesk(host: delegate)
        desk1.enablePersistence(at: store)
        desk1.openLink(URL(string: "http://127.0.0.1:1/alpha")!)
        desk1.openLink(URL(string: "http://127.0.0.1:1/beta")!)
        desk1.openLink(URL(string: "http://127.0.0.1:1/gamma")!)
        precondition(desk1.tabs.count == 3)
        desk1.tabs[0].title = "Alpha Page"
        desk1.tabs[1].title = "Beta Page"
        desk1.tabs[2].title = "Gamma Page"
        desk1.remove(desk1.tabs[2])
        precondition(desk1.tabs.count == 2)
        precondition(desk1.recentClosed.count == 1 && desk1.recentClosed[0].url == "http://127.0.0.1:1/gamma")
        let alphaId = desk1.tabs[0].id
        desk1.noteSelectedTab(alphaId)
        desk1.stop()
        for w in app.windows where w is DeskCardWindow { w.close() }
        precondition(desk1.tabs.isEmpty)
        precondition(FileManager.default.fileExists(atPath: store.path), "browser-tabs.json must be written on stop")

        // 2) Fresh desk restores all saved tabs as dormant stubs with ZERO WKWebView allocated.
        let desk2 = BrowserDesk(host: delegate)
        desk2.enablePersistence(at: store)
        precondition(desk2.tabs.count == 2, "must restore 2 saved tabs")
        precondition(desk2.tabs.allSatisfy { $0.dormant && $0.web == nil }, "restored tabs must start dormant with 0 WKWebView")
        precondition(desk2.tabs[0].id == alphaId && desk2.tabs[0].title == "Alpha Page")
        precondition(desk2.tabs[1].title == "Beta Page")
        precondition(desk2.restoredSelectedId == alphaId, "must restore selected tab id")
        precondition(desk2.recentClosed.count == 1 && desk2.recentClosed[0].url == "http://127.0.0.1:1/gamma")
        precondition(!app.windows.contains { $0 is DeskCardWindow && $0.isVisible }, "enabling persistence must not pop open the browser window")

        // 3) Showing the browser wakes ONLY the selected tab; untouched tabs remain 0-RAM dormant!
        desk2.show()
        precondition(!desk2.tabs[0].dormant && desk2.tabs[0].web != nil, "selected tab must wake when panel opens")
        precondition(desk2.tabs[1].dormant && desk2.tabs[1].web == nil, "unselected tab must remain dormant with web == nil")

        // Verify Pinkie browser home heading preserves centered alignment in attributedStringValue.
        func findHeading(_ view: NSView) -> NSTextField? {
            if let tf = view as? NSTextField, tf.stringValue == "Pinkie 浏览器" { return tf }
            for sub in view.subviews { if let found = findHeading(sub) { return found } }
            return nil
        }
        let card = app.windows.compactMap { $0 as? DeskCardWindow }.first { $0.isVisible }!
        let heading = findHeading(card.contentView!)!
        let pStyle = heading.attributedStringValue.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as? NSParagraphStyle
        precondition(pStyle?.alignment == .center && heading.alignment == .center, "Pinkie 浏览器 heading must be center-aligned")

        // 4) Closing an untouched dormant tab never wakes a WKWebView and records it in recentClosed.
        let beta = desk2.tabs[1]
        desk2.remove(beta)
        precondition(beta.web == nil && beta.stopped, "closing a dormant tab must never allocate WKWebView")
        precondition(desk2.recentClosed.count == 2 && desk2.recentClosed[0].url == "http://127.0.0.1:1/beta")

        // 5) Reopen last closed restores Beta and removes it from recentClosed.
        let reopened = desk2.reopenLastClosed()
        precondition(reopened != nil && reopened!.lastURL == "http://127.0.0.1:1/beta" && reopened!.web != nil)
        precondition(desk2.recentClosed.count == 1 && desk2.recentClosed[0].url == "http://127.0.0.1:1/gamma")

        // 6) Reopen specific recent + clear recentClosed.
        let gamma = desk2.reopenRecent(url: "http://127.0.0.1:1/gamma")
        precondition(gamma != nil && gamma!.lastURL == "http://127.0.0.1:1/gamma")
        precondition(desk2.recentClosed.isEmpty)

        desk2.remove(gamma!)
        precondition(desk2.recentClosed.count == 1)
        desk2.clearRecentClosed()
        precondition(desk2.recentClosed.isEmpty)
        desk2.stop()

        // 7) Invalid/unsafe schemes in JSON are silently skipped.
        let dirty = #"{"version":1,"selectedId":"bad","tabs":[{"id":"bad","url":"javascript:alert(1)","title":"Bad","mode":"personal"},{"id":"ok1","url":"https://example.com/","title":"Good","mode":"unknown"}],"recentClosed":[{"id":"r1","url":"about:blank","title":"Blank","mode":"personal"}]}"#
        try dirty.write(to: store, atomically: true, encoding: .utf8)
        let desk3 = BrowserDesk(host: delegate)
        desk3.enablePersistence(at: store)
        precondition(desk3.tabs.count == 1 && desk3.tabs[0].lastURL == "https://example.com/" && desk3.tabs[0].mode == "personal" && desk3.tabs[0].dormant)
        precondition(desk3.recentClosed.isEmpty)
        desk3.stop()

        print("MAC_BROWSER_PERSISTENCE_OK")
    }
}
`;

test('macOS BrowserDesk persists tabs lazily with zero startup WKWebView and supports recentClosed reopen',
  {skip: process.platform !== 'darwin'}, t => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-browser-persist-'));
    t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
    const launcher = path.join(tmp, 'Launcher.swift');
    const driver = path.join(tmp, 'Fixture.swift');
    const store = path.join(tmp, 'browser-tabs.json');
    const exe = path.join(tmp, 'fixture');
    fs.writeFileSync(launcher, fs.readFileSync(path.join(source, 'Launcher.swift'), 'utf8').replace('@main', ''));
    fs.writeFileSync(driver, fixture);
    const sources = fs.readdirSync(source).filter(f => f.endsWith('.swift') && f !== 'Launcher.swift');
    const build = spawnSync('xcrun', ['swiftc', '-parse-as-library', ...sources.map(f => path.join(source, f)),
      launcher, driver, '-o', exe], {encoding: 'utf8', timeout: 120000});
    assert.equal(build.status, 0, build.error?.message || build.stderr);
    const run = spawnSync(exe, [store], {encoding: 'utf8', timeout: 30000,
      env: {...process.env, HOME: tmp, CFFIXED_USER_HOME: tmp}});
    assert.equal(run.status, 0, run.error?.message || run.stderr + run.stdout);
    assert.match(run.stdout, /MAC_BROWSER_PERSISTENCE_OK/);
  });
