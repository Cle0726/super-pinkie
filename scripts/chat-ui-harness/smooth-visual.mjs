// 在同一个已排版的回复上切换实验，截取聊天正文，避开实时状态栏和光标。
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { limitLegacyLinkSearch } from "./head-links.mjs";
const { PNG } = createRequire(import.meta.url)("pngjs");
export async function compareText(page) {
  const shots = [];
  // 测量结束后才固定截图时间，保留画布上的最后一帧，避免把两帧背景差当作排版差异。
  await page.evaluate(() => {
    window.freezeForComparison = true;
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
  const read = async () => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    });
    const box = await page.evaluate(() => {
      const thread = document.querySelector(".chat-thread");
      const text = document.querySelector(".streaming .chat-text");
      const b = text.getBoundingClientRect(),
        t = thread.getBoundingClientRect();
      const y = Math.ceil(Math.max(t.top + 70, b.top + 2, 0));
      const x = Math.ceil(Math.max(0, b.left + 1));
      return {
        x,
        y,
        width: Math.floor(Math.min(innerWidth, b.right) - x - 2),
        height: Math.floor(Math.min(innerHeight, t.bottom - 70, b.bottom - 4) - y),
        total: b.height,
        formula: text.querySelectorAll(".katex").length,
        code: text.querySelectorAll("pre").length,
      };
    });
    const { x, y, width, height } = box;
    assert.ok(width > 200 && height > 100);
    const png = PNG.sync.read(await page.screenshot({ clip: { x, y, width, height } }));
    return { box, png };
  };
  for (const width of [1280, 980]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => {
      const el = document.querySelector(".chat-thread");
      el.scrollTop = el.scrollHeight;
    });
    const before = await read();
    const original = await page.evaluateHandle(() => {
      const saved = [];
      function visit(rules) {
        for (const rule of rules) {
          if (rule.cssRules) visit(rule.cssRules);
          if (rule.selectorText?.includes(":has(link")) saved.push([rule, rule.selectorText]);
        }
      }
      for (const sheet of document.styleSheets) visit(sheet.cssRules);
      return saved;
    });
    assert.ok((await page.evaluate(limitLegacyLinkSearch)) > 0);
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-cle-stream-viewport", "");
      document.querySelector("openclaw-chat-pane").requestUpdate();
    });
    await page.waitForSelector(".streaming .chat-text > [data-cle-measured]", {
      state: "attached",
      timeout: 4000,
    });
    const after = await read();
    const a = before.png.data,
      b = after.png.data;
    const { writeFileSync } = await import("node:fs");
    for (const [stage, shot] of Object.entries({ before, after }))
      writeFileSync(process.argv[2] + "/" + width + "-" + stage + ".png", PNG.sync.write(shot.png));
    let pixels = 0;
    if (a.length === b.length)
      for (let i = 0; i < a.length; i += 4) {
        if (a.readUInt32LE(i) !== b.readUInt32LE(i)) pixels++;
      }
    else pixels = a.length / 4;
    const diff = (pixels * 400) / a.length;
    shots.push({ before: before.box, after: after.box, diff });
    await page.evaluate((saved) => {
      document.documentElement.removeAttribute("data-cle-stream-viewport");
      for (const [rule, selector] of saved)
        if (rule.selectorText !== selector) rule.selectorText = selector;
      for (const block of document.querySelectorAll("[data-cle-measured]")) {
        block.removeAttribute("data-cle-measured");
        block.style.removeProperty("--cle-stream-height");
      }
    }, original);
    await original.dispose();
  }
  console.log("正文像素对照", JSON.stringify(shots));
  for (const s of shots) {
    assert.deepEqual(s.before, s.after);
    assert.equal(s.before.formula, s.after.formula);
    assert.equal(s.before.code, s.after.code);
    assert.ok(s.diff <= 0.1, "正文差异超过千分之一");
  }
  return shots;
}
