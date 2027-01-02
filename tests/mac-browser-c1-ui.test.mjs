import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('macOS Pinkie Browser C1 assets exist and are wired into BrowserPanel, BrowserControl and BrowserDesk', () => {
  for (const asset of ['badge.png', 'logo.png', 'day.webp', 'night.webp', 'pointer.png']) {
    const filePath = path.join(ROOT, 'ui/assets/pinkie-browser', asset);
    assert.ok(fs.existsSync(filePath), `missing C1 browser asset: ${asset}`);
    assert.ok(fs.statSync(filePath).size > 0, `empty C1 browser asset: ${asset}`);
  }

  const panel = read('desktop/macos/pinkie/Sources/BrowserPanel.swift');
  const control = read('desktop/macos/pinkie/Sources/BrowserControl.swift');
  const desk = read('desktop/macos/pinkie/Sources/BrowserDesk.swift');

  // C1 artwork loader & Day/Night sky home screen (native AppKit, zero extra WKWebView)
  assert.match(panel, /enum PinkieBrowserArt/);
  assert.match(panel, /ui\/assets\/pinkie-browser/);
  assert.match(panel, /load\("badge\.png"\)/);
  assert.match(panel, /load\("logo\.png"\)/);
  assert.match(panel, /load\("day\.webp"\)/);
  assert.match(panel, /load\("night\.webp"\)/);
  assert.match(panel, /load\("pointer\.png"\)/);
  assert.match(panel, /panel\.title = "Pinkie 浏览器"/);
  assert.match(panel, /avatar\.image = PinkieBrowserArt\.badge \?\? NSApp\.applicationIconImage/);
  assert.match(panel, /softLogoDay/);
  assert.match(panel, /class BrowserHomeView/);
  assert.match(panel, /NSGradient\(colorsAndLocations:/, 'macOS C1 sky home should render a high-dilution mist veil');
  assert.match(panel, /fraction:\s*dark \? 0\.50 : 0\.46/);
  assert.match(panel, /func setDark\(_ dark: Bool\)/, 'submit button should adapt restrained muted-rose palette for day/night');
  assert.match(panel, /centerStyle\.alignment = \.center/, 'Pinkie browser heading attributed string must keep centered alignment');
  assert.match(panel, /搜索或输入网址/);
  assert.match(panel, /Pinkie 的网页/);
  assert.doesNotMatch(panel, /dialog\.messageText = "打开网址"/, 'old NSAlert popup should be replaced by inline C1 home overlay');

  // Preserve macOS glass tabs, back/forward, keepAbove, default floating pin & vertical resize
  assert.match(panel, /DeskTabPill/);
  assert.match(panel, /返回上一页/);
  assert.match(panel, /func keepAbove\(/);
  assert.match(panel, /panel\.level = \.floating/);
  assert.match(panel, /panel\.hidesOnDeactivate = false/);
  assert.match(panel, /frameSize\.height/);

  // Curled pink agent pointer uses C1 pointer.png with fallback
  assert.match(control, /PinkieBrowserArt\.pointer/);

  // Desk address normalization supports localhost/127.0.0.1 and returns validation error
  assert.match(desk, /func openAddress\(_ text:String\) -> String\?/);
  assert.match(desk, /localhost/);

  // macOS hotfix updater also syncs ui/assets/pinkie-browser
  const applyTheme = read('installer/macos/apply-theme.sh');
  assert.match(applyTheme, /\$ASSET_ROOT\/pinkie-browser/);
});
