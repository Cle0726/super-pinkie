import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('macOS main window drag covers top border rim, full blank header intervals, background first-mouse, and split companion pane', () => {
  const views = read('desktop/macos/pinkie/Sources/LauncherViews.swift');
  const bridge = read('desktop/macos/pinkie/Sources/LauncherWebBridge.swift');
  const launcher = read('desktop/macos/pinkie/Sources/Launcher.swift');
  const workspace = read('desktop/macos/pinkie/Sources/LauncherWorkspace.swift');

  // Background first-mouse drag + multi-pane region tracking + top-rim fallback below 5pt resize edge
  assert.match(views, /override func acceptsFirstMouse\(for event: NSEvent\?\) -> Bool \{ true \}/);
  assert.match(views, /private var panes: \[ObjectIdentifier: PaneRegions\]/);
  assert.match(views, /topDist >= 5, topDist <= 13/);
  assert.match(views, /private\(set\) var lastLeftMouseDown: NSEvent\?/);

  // Bridge accepts both primary & split companion panes, removes old 120x20 clamp, supports start-drag fallback
  assert.match(bridge, /senderWebView === webView \|\| senderWebView === companionWebView/);
  assert.doesNotMatch(bridge, /w <= 120, h > 0, h <= 20/, 'must not throttle drag targets to 120x20');
  assert.match(bridge, /body\["action"\] as\? String == "start-drag"/);
  assert.match(bridge, /\.dashboard-header, \.chat-pane__header, \.pinkie-tabs/);
  assert.match(bridge, /pushIntervals\(regions, rim, 5, 11, null\)/);
  assert.match(bridge, /action: 'start-drag'/);

  // Docked split companion pane also gets nativeWindowDragBridge and clears regions on close
  assert.doesNotMatch(launcher, /if !docked \{\s*controller\.addUserScript\(WKUserScript\(source: nativeWindowDragBridge/);
  assert.match(workspace, /windowDragArea\?\.invalidateRegions\(for: companionWebView\)/);
});
