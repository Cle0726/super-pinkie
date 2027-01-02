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

@main struct WhiteboardNoFlashFixture {
    @MainActor static func main() throws {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let delegate = AppDelegate()

        // 1) Dark mode: paper background matches --wb-panel (#232326), WebKit drawsBackground is false,
        //    and present() starts hidden at alphaValue == 0 (never flashing black before DOM mounts).
        delegate.nightAppearance = true
        var closedDark = false
        let darkBoard = WhiteboardWindow(configuration: WKWebViewConfiguration(), downloads: delegate, owner: nil) {
            closedDark = true
        }
        precondition(darkBoard.window.backgroundColor != .windowBackgroundColor, "must not leave default .windowBackgroundColor")
        let darkRGB = darkBoard.window.backgroundColor.usingColorSpace(.sRGB)!
        precondition(abs(darkRGB.redComponent - 0.137) < 0.01 && abs(darkRGB.blueComponent - 0.149) < 0.01, "dark paper color mismatch")
        precondition((darkBoard.canvas.value(forKey: "drawsBackground") as? Bool) == false, "WKWebView drawsBackground must be false")
        darkBoard.present()
        precondition(darkBoard.window.alphaValue == 0, "window must start at alpha 0 until .pk-whiteboard mounts")
        precondition(darkBoard.window.isVisible, "window should be ordered front invisibly ready to reveal")

        // Simulate opener injecting .pk-whiteboard after about:blank loads, and verify ready signal reveals it.
        darkBoard.canvas.loadHTMLString("<!doctype html><html><body></body></html>", baseURL: URL(string: "about:blank#pinkie-whiteboard"))
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
            darkBoard.canvas.evaluateJavaScript("const d = document.createElement('div'); d.className = 'pk-whiteboard'; document.body.append(d);")
        }
        let deadline = Date().addingTimeInterval(2.0)
        while darkBoard.window.alphaValue < 0.99 && Date() < deadline {
            RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
        }
        precondition(darkBoard.window.alphaValue >= 0.99, "window must reveal smoothly once .pk-whiteboard appears")
        darkBoard.window.close()
        let closeDeadline = Date().addingTimeInterval(1.0)
        while !closedDark && Date() < closeDeadline {
            RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
        }
        precondition(closedDark, "whiteboard window must close cleanly after removing script handler")

        // 2) Light mode: paper background matches light --wb-panel (#ffffff).
        delegate.nightAppearance = false
        var closedLight = false
        let lightBoard = WhiteboardWindow(configuration: WKWebViewConfiguration(), downloads: delegate, owner: nil) {
            closedLight = true
        }
        let lightRGB = lightBoard.window.backgroundColor.usingColorSpace(.sRGB)!
        precondition(lightRGB.redComponent > 0.99 && lightRGB.greenComponent > 0.99 && lightRGB.blueComponent > 0.99, "light paper color mismatch")
        lightBoard.window.close()
        let lightDeadline = Date().addingTimeInterval(1.0)
        while !closedLight && Date() < lightDeadline {
            RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
        }
        precondition(closedLight)
        print("MAC_WHITEBOARD_NO_FLASH_OK")
    }
}
`;

test('macOS WhiteboardWindow suppresses first-open black flash with matched paper surface and ready-triggered reveal',
  {skip: process.platform !== 'darwin'}, t => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-wb-no-flash-'));
    t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
    const launcher = path.join(tmp, 'Launcher.swift');
    const driver = path.join(tmp, 'Fixture.swift');
    const exe = path.join(tmp, 'fixture');
    fs.writeFileSync(launcher, fs.readFileSync(path.join(source, 'Launcher.swift'), 'utf8').replace('@main', ''));
    fs.writeFileSync(driver, fixture);
    const sources = fs.readdirSync(source).filter(f => f.endsWith('.swift') && f !== 'Launcher.swift');
    const build = spawnSync('xcrun', ['swiftc', '-parse-as-library', ...sources.map(f => path.join(source, f)),
      launcher, driver, '-o', exe], {encoding: 'utf8', timeout: 120000});
    assert.equal(build.status, 0, build.error?.message || build.stderr);
    const run = spawnSync(exe, [], {encoding: 'utf8', timeout: 30000,
      env: {...process.env, HOME: tmp, CFFIXED_USER_HOME: tmp}});
    assert.equal(run.status, 0, run.error?.message || run.stderr + run.stdout);
    assert.match(run.stdout, /MAC_WHITEBOARD_NO_FLASH_OK/);
  });
