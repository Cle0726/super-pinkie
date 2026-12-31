import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

test("laolao-model-picker steps night letterflow instead of continuous linear repaint", () => {
  const css = read("ui/injections/laolao-model-picker.css");
  assert.match(css, /pinkie-night-letterflow\s+var\(--pinkie-night-text-speed\)\s+steps\(96\)\s+infinite/);
  assert.doesNotMatch(css, /pinkie-night-letterflow[^;]*\blinear\b/);
});

test("laolao-buddy-rig paces frames via setTimeout -> single rAF without per-frame checkVisibility", () => {
  const src = read("ui/injections/laolao-buddy-rig.js");
  assert.doesNotMatch(src, /checkVisibility/);
  assert.match(src, /const active = lively \|\| mix > 0 \|\| this\.mood === "working" \|\| this\.mood === "happy"/);
  assert.match(src, /this\.frameTimer = setTimeout\([\s\S]*?requestAnimationFrame\(\(t\) => this\.frame\(t\)\)/);
  assert.match(src, /stopScheduled\(\)\s*\{[\s\S]*?cancelAnimationFrame\(this\.raf\)[\s\S]*?clearTimeout\(this\.frameTimer\)/);
});

test("laolao-companion keeps ambient canvas visible at 12 fps via setTimeout -> single rAF", () => {
  const src = read("ui/injections/laolao-companion.js");
  const idx = src.indexOf("const ambient = (() => {");
  assert.ok(idx > 0);
  const body = src.slice(idx);
  assert.match(body, /Math\.max\(1,\s*Math\.min\(12,\s*tuned\("effects\.ambientFps",\s*30\)\)\)/);
  assert.match(body, /timer = setTimeout\([\s\S]*?raf = requestAnimationFrame\(draw\)/);
  assert.match(body, /const stop = \(\) => \{[\s\S]*?cancelAnimationFrame\(raf\)[\s\S]*?clearTimeout\(timer\)/);
});
