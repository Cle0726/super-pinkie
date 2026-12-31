import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

test("laolao-mode-switcher skips eager 5-mode preloading on Windows WebView2", () => {
  const src = read("ui/injections/laolao-mode-switcher.js");
  assert.match(src, /const preloadTransitions = async \(\) => \{[\s\S]*?window\.chrome\?\.webview[\s\S]*?pinkiePlatform === "windows"[\s\S]*?return;/);
});

test("laolao-companion releases pinkie-burst canvas, caps Windows ambient DPR to 1, and skips eager preload", () => {
  const src = read("ui/injections/laolao-companion.js");
  assert.match(src, /const isWinWebView = \(\) => typeof window\.chrome\?\.webview !== "undefined"/);
  assert.match(src, /const release = \(\) => \{[\s\S]*?canvas\.width = 0; canvas\.height = 0; canvas\.remove\(\)/);
  assert.match(src, /setTimeout\(release, 4000\)/);
  assert.match(src, /if \(parts\.length\) raf = requestAnimationFrame\(tick\); else release\(\);/);
  assert.match(src, /window\.chrome\?\.webview !== "undefined" \|\| document\.documentElement\.dataset\?\.pinkiePlatform === "windows"\)\s*\?\s*Math\.min\(1, canvasRatio\(1\.5\)\)/);
  assert.match(src, /if \(!want\) \{ stop\(\);[\s\S]*?canvas\.width = 0; canvas\.height = 0/);
});

test("laolao-process-card checks anchor rect before creating confetti canvas and sets safety release", () => {
  const src = read("ui/injections/laolao-process-card.js");
  const burstIdx = src.indexOf("function burst(anchor)");
  assert.ok(burstIdx > 0);
  const burstBody = src.slice(burstIdx, burstIdx + 1400);
  const rectCheckIdx = burstBody.indexOf("getBoundingClientRect()");
  const createCanvasIdx = burstBody.indexOf('el("canvas", "pinkie-confetti")');
  assert.ok(rectCheckIdx > 0 && createCanvasIdx > 0, "expected rect check and canvas creation");
  assert.ok(rectCheckIdx < createCanvasIdx, "anchor rect must be verified before appending pinkie-confetti canvas");
  assert.match(burstBody, /setTimeout\(releaseConfetti, 4000\)/);
  assert.match(src, /function releaseConfetti\(\) \{[\s\S]*?canvas\.width = 0; canvas\.height = 0; canvas\.remove\(\)/);
});

test("laolao-buddy-rig releases temporary analysis canvas, caps cache, and skips Windows warm-up", () => {
  const src = read("ui/injections/laolao-buddy-rig.js");
  assert.match(src, /cx\.getImageData\(0, 0, W, H\)\.data; cv\.width = 0; cv\.height = 0;/);
  assert.match(src, /if \(cache\.size >= 6\) cache\.delete\(cache\.keys\(\)\.next\(\)\.value\)/);
  assert.match(src, /const warm = \(srcs\) => \{\s*if \(typeof window\.chrome\?\.webview !== "undefined"/);
});

test("launcher-loading releases splash video decoder before navigating to gateway", () => {
  const src = read("ui/launcher-loading.html");
  assert.match(src, /scene\.pause\(\)/);
  assert.match(src, /scene\.removeAttribute\("src"\)/);
  assert.match(src, /scene\.load\(\)/);
});
