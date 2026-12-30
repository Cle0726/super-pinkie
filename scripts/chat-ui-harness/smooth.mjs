import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { limitLegacyLinkSearch } from "./head-links.mjs";
import { unit } from "./smooth-fixture.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const [
  dir,
  label = "probe",
  modes = "base",
  sizes = "2000",
  histories = "0",
  repeats = "3",
  step = "0",
] = process.argv.slice(2);
const repo = path.resolve(import.meta.dirname, "../..");
const site = path.resolve(dir, "site"),
  inj = path.join(repo, "ui/injections");
const read = (...f) => fs.readFileSync(path.join(...f), "utf8");
const fake = read(import.meta.dirname, "fake-gateway.js").replace(
  "window.__fake = {",
  "window.__fake = {startRun,chatDelta,agentStream,",
);
const html = read(site, "smooth.html");
if (!html.includes("laolao-companion.js")) throw Error("注入失败");
const cpu = () =>
  os
    .cpus()
    .map((c) => [c.times.idle, Object.values(c.times).reduce((a, b) => a + b)])
    .reduce(([a, b], [c, d]) => [a + c, b + d]);
async function sample() {
  const [i, t] = cpu();
  await wait(300);
  const [j, u] = cpu();
  return Math.round(100 * (1 - (j - i) / (u - t)));
}
function space() {
  const s = fs.statfsSync(dir);
  if (process.platform === "win32" && s.bavail * s.bsize < 1.5 * 1024 ** 3)
    throw Error("磁盘低于 1.5 GiB");
}
space();
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.platform === "win32"
      ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
      : "/usr/bin/google-chrome",
  args: [
    "--headless=new",
    "--no-first-run",
    "--disable-background-networking",
    "--disk-cache-size=16777216",
    "--enable-gpu",
    "--disable-extensions",
    ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : []),
  ],
});
const { gpu } = await (await browser.newBrowserCDPSession()).send("SystemInfo.getInfo");
const info = {
  version: browser.version(),
  renderer: gpu.auxAttributes.glRenderer,
  composite: gpu.featureStatus.gpu_compositing,
  raster: gpu.featureStatus.rasterization,
};
console.log(info);
async function trial(mode, n, h, rep) {
  space();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: "block",
    locale: "zh-CN",
  });
  const errors = [];
  let substitutions = 0;
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 150)));
  const origin = "http://127.0.0.1:19642";
  await page.route("**/*", async (r) => {
    const url = new URL(r.request().url());
    if (url.origin !== origin) return r.abort();
    const f = decodeURIComponent(url.pathname.slice(1));
    if (f === "chat") return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    if (f === "control-ui-config.json")
      return r.fulfill({ json: { basePath: "/", assistantName: "碧琪" } });
    for (const root of [inj, path.join(repo, "ui/assets"), site]) {
      const file = path.resolve(root, f);
      if (
        !file.startsWith(root + path.sep) ||
        !fs.statSync(file, { throwIfNoEntry: false })?.isFile()
      )
        continue;
      if (f.endsWith(".js") || f.endsWith(".css")) {
        const original = read(file);
        let body = original;
        if (f === "laolao-process-card.js")
          body = body.replace(
            "createObserver(records => {",
            'createObserver(records => { if(window.measuring){window.cards++;if(window.variant==="card")return;}',
          );
        if (f === "laolao-dom-watch.js")
          body = body.replace(
            "function flush() {",
            'function flush() { if(window.measuring){window.watches++;if(window.variant==="watch"){rafScheduled=false;pendingRecords=[];return;}}',
          );
        if (mode === "width" && f.endsWith(".css"))
          body = body.replaceAll(
            ":has(.chat-text>:nth-child(2),.chat-text :is(ul,ol,table,pre,blockquote,hr,h1,h2,h3,h4))",
            ":is(.streaming,[data-test-rich])",
          );
        if (mode === "guard" && f.endsWith(".css"))
          body = body.replaceAll(
            ':has(link[href*="laolao-tool-stream.css"]:not([disabled]):not([data-pinkie-parked]))',
            "[data-test-legacy-tool]",
          );
        if (mode === "classic" && f.endsWith(".css"))
          body = body.replaceAll(
            ':has(>head>link[rel~=stylesheet][href*="laolao-classic-shell.css"])',
            "[data-test-legacy-shell]",
          );
        if (f === "laolao-buddy-rig.js")
          body = body.replace(
            "frame(now) {",
            'frame(now) { if(window.measuring){window.rig++; if(window.variant==="buddy"){this.raf=requestAnimationFrame(t=>this.frame(t));return;}}',
          );
        if (f === "laolao-companion.js")
          body = body.replace(
            "const draw = (now) => {",
            'const draw = (now) => { if(window.freezeForComparison){raf=requestAnimationFrame(draw);return;} if(window.measuring){window.amb++;if(window.variant==="ambient"){raf=requestAnimationFrame(draw);return;}}',
          );
        if (f.endsWith(".css") && body !== original) substitutions++;
        return r.fulfill({ contentType: f.endsWith(".js") ? "text/javascript" : "text/css", body });
      }
      return r.fulfill({ path: file });
    }
    return r.fulfill({ status: 404, body: "" });
  });
  const history = Array.from({ length: h * 2 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    content: [
      { type: "text", text: (i % 2 ? unit.repeat(2) : "请处理这组数据") + " 第" + i + "条" },
    ],
    timestamp: Date.now() - (h * 2 - i) * 60000,
  }));
  await page.addInitScript({
    content:
      "window.variant=" +
      JSON.stringify(mode) +
      ";window.__fakeSeedHistory=" +
      JSON.stringify(history) +
      ';sessionStorage.setItem("laolao:startup-home-seen","1");localStorage.setItem("laolao:active-mode","unrestricted");localStorage.setItem("laolao.workspaceMode.v1","unrestricted");localStorage.setItem("openclaw.i18n.locale","zh-CN");' +
      fake,
  });
  await page.goto(
    origin + "/chat?laolao-dock=1&session=agent%3Aunrestricted%3Adashboard%3Aharness0001",
  );
  await page
    .waitForFunction(
      () =>
        window.__fake.state.sockets.size &&
        document.querySelector(".chat-thread") &&
        !document.getElementById("laolao-splash"),
      null,
      { timeout: 60000 },
    )
    .catch(async () => {
      console.log(
        errors,
        await page.evaluate(() => [
          document.querySelector("#laolao-splash")?.outerHTML.slice(0, 220),
          typeof window.PinkieMotion,
          !!document.querySelector(".chat-thread"),
          [...document.scripts].map((s) => s.src).filter((s) => s.includes("splash")),
          document.body.innerText.slice(0, 100),
          __fake.state.sockets.size,
          __fake.tail(5),
        ]),
      );
      throw Error("页面没准备好");
    });
  if (mode === "link" || mode === "both") {
    const guards = await page.evaluate(limitLegacyLinkSearch);
    if (!guards) throw Error("未找到兼容样式守卫");
    await page.evaluate((n) => {
      window.guards = n;
    }, guards);
  }
  await page.evaluate((mode) => {
    if (mode === "viewport" || mode === "both")
      document.documentElement.setAttribute("data-cle-stream-viewport", "");
    if (["park", "paragraph", "code", "table", "rest"].includes(mode)) {
      const style = document.createElement("style");
      const tags = {
        park: "p,ul,ol,pre,blockquote,div,table",
        paragraph: "p",
        code: "div.code-block-wrapper,pre",
        table: "table",
        rest: "ul,ol,pre,blockquote,div,table",
      };
      style.textContent =
        ".chat-bubble.streaming .chat-text > :is(" +
        tags[mode] +
        "){content-visibility:auto;contain-intrinsic-block-size:auto 48px}";
      document.head.append(style);
    }
    if (mode === "glass" || mode === "has" || mode === "root" || mode === "group") {
      const visit = (rules) => {
        for (const rule of rules) {
          if (rule.cssRules) visit(rule.cssRules);
          if (mode === "has" && rule.selectorText?.includes(":has(")) rule.selectorText = ":not(*)";
          if (
            mode === "root" &&
            rule.selectorText?.includes(":has(") &&
            /^(?:html|body|:where\(html)/.test(rule.selectorText)
          )
            rule.selectorText = ":not(*)";
          if (
            mode === "group" &&
            rule.selectorText?.includes(":has(") &&
            rule.selectorText.includes("chat-group")
          )
            rule.selectorText = ":not(*)";
          if (mode === "glass") rule.style?.removeProperty("backdrop-filter");
        }
      };
      for (const sheet of document.styleSheets) visit(sheet.cssRules);
    }
    __fake.startRun("bench", "输出长回复");
  }, mode);
  await wait(1700);
  const prefix = mode === "small" ? n - 600 : 0;
  const stream = unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
  const checkParts = mode === "prepared" || mode === "warm";
  if (checkParts) {
    if (Number(step) || n % 20) throw Error("预计算对照只支持等长的 20 包");
    await page.evaluate(
      (frames) => window.Pinkie.smoothMarkdown.prepare(frames),
      // 聊天正文提取后不保留末尾空白，实际发包仍保留原文。
      Array.from({ length: 20 }, (_, i) => stream.slice(0, ((i + 1) * n) / 20).trimEnd()),
    );
  }
  if (prefix > 0) {
    await page.evaluate(
      async (text) => {
        __fake.chatDelta("bench", text, "");
        __fake.agentStream("bench", "assistant", { text, delta: text });
        for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
      },
      stream.slice(0, prefix),
    );
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics = async () =>
    Object.fromEntries(
      (await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]),
    );
  const selectors = new Map();
  const timeline = [];
  if (mode === "layout")
    cdp.on("Tracing.dataCollected", ({ value }) => {
      for (const e of value)
        if (e.name.startsWith("smooth-") || e.name === "Layout" || e.name === "UpdateLayoutTree")
          timeline.push(e);
    });
  let paints = 0,
    paintEnd = 0,
    styled = 0;
  cdp.on("Tracing.dataCollected", ({ value }) => {
    for (const e of value) if (e.name === "UpdateLayoutTree") styled += e.args?.elementCount ?? 0;
  });
  if (mode === "stats")
    cdp.on("Tracing.dataCollected", ({ value }) => {
      for (const e of value)
        for (const x of e.args?.selector_stats?.selector_timings ?? []) {
          const key = x.selector ?? x.selector_text ?? JSON.stringify(x);
          selectors.set(key, (selectors.get(key) || 0) + (x["elapsed (us)"] ?? 0));
        }
    });
  cdp.on("Tracing.dataCollected", ({ value }) => {
    for (const e of value)
      if (e.name === "Paint" && e.ph === "X" && e.dur) {
        paints += Math.max(0, e.ts + e.dur - Math.max(paintEnd, e.ts));
        paintEnd = Math.max(paintEnd, e.ts + e.dur);
      }
  });
  const before = await sample();
  const categories = ["devtools.timeline"];
  if (mode === "stats") categories.push("disabled-by-default-blink.debug");
  if (mode === "layout") categories.push("blink.user_timing");
  await cdp.send("Tracing.start", {
    categories: categories.join(","),
    transferMode: "ReportEvents",
  });
  const start = await metrics();
  const data = await page.evaluate(
    async ({ text, chunk, prefix }) => {
      const frames = [],
        cost = [],
        long = [],
        writes = {};
      const mo = new MutationObserver((rs) => {
        for (const r of rs) {
          const k = r.target.tagName + "." + r.attributeName;
          writes[k] = (writes[k] ?? 0) + 1;
        }
      });
      for (const el of [
        document.documentElement,
        document.body,
        document.querySelector(".chat-thread"),
      ])
        mo.observe(el, { attributes: true });
      const obs = new PerformanceObserver((l) =>
        long.push(...l.getEntries().map((e) => e.duration)),
      );
      obs.observe({ type: "longtask" });
      const raf = () => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
      let last = await raf(),
        prev = text.slice(0, prefix),
        first,
        kept = 0;
      window.m = {
        scroll: 0,
        parse: 0,
        chars: 0,
        highlight: 0,
        math: 0,
        pane: 0,
        thread: 0,
        history: 0,
      };
      window.watches = window.cards = window.rig = window.amb = 0;
      window.measuring = true;
      const begin = last;
      for (let i = prefix; i < text.length; i += chunk) {
        const full = text.slice(0, i + chunk);
        const a = performance.now();
        __fake.chatDelta("bench", full, prev);
        __fake.agentStream("bench", "assistant", { text: full, delta: full.slice(i) });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        const b = performance.now();
        const now = await raf();
        frames.push(now - last);
        last = now;
        const el = document.querySelector(".streaming .chat-text");
        if (first?.isConnected) kept++;
        first ??= el?.firstElementChild;
        cost.push([full.length, b - a, now - a]);
        prev = full;
      }
      for (let i = 0; i < 3; i++) {
        const now = await raf();
        frames.push(now - last);
        last = now;
      }
      window.measuring = false;
      long.push(...obs.takeRecords().map((e) => e.duration));
      obs.disconnect();
      const bubble = document.querySelector(".streaming .chat-text");
      const thread = document.querySelector(".chat-thread");
      mo.disconnect();
      return {
        guards: window.guards ?? 0,
        m: window.m,
        writes,
        measured: thread.querySelectorAll("[data-cle-measured]").length,
        visibility: getComputedStyle(bubble?.querySelector("p") ?? thread).contentVisibility,
        visible: bubble?.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
        parked: thread.querySelectorAll("[data-pinkie-offscreen]").length,
        height: thread.clientHeight,
        frames,
        cost,
        long,
        elapsed: last - begin,
        watches,
        cards,
        rig,
        amb,
        kept,
        len: bubble?.textContent.length,
        groups: thread.querySelectorAll(".chat-group").length,
        canvas: [...document.querySelectorAll("canvas")].map((c) => [
          c.className,
          c.width,
          c.height,
        ]),
        math: bubble?.querySelectorAll(".katex").length,
        code: bubble?.querySelectorAll("pre").length,
        gap: thread.scrollHeight - thread.scrollTop - thread.clientHeight,
        probe: document.body.innerText.slice(-150),
      };
    },
    { text: stream, prefix, chunk: Number(step) || (n - prefix) / 20 },
  );
  const end = await metrics();
  const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
  await cdp.send("Tracing.end");
  await done;
  const after = await sample();
  if (checkParts) {
    const checked = await page.evaluate(() => window.Pinkie.smoothMarkdown.verify());
    // 计数器也包含用户提问等非流式消息，改用正文特有的代码和公式核对。
    if (
      checked !== 20 ||
      (mode === "prepared" ? data.m.highlight || data.m.math : !data.m.highlight || !data.m.math)
    )
      throw Error("预计算对照校验失败 " + JSON.stringify({ checked, counts: data.m }));
    data.checked = checked;
  }
  const row = {
    substitutions,
    styled,
    selectors: [...selectors].sort((a, b) => b[1] - a[1]).slice(0, 20),
    info,
    mode,
    n,
    h,
    rep,
    before,
    after,
    ...data,
    paint: paints / 1000,
    errors,
  };
  if (mode === "layout") {
    row.forced = {};
    const active = new Map();
    for (const e of timeline.sort((a, b) => a.ts - b.ts)) {
      const key = e.pid + "/" + e.tid;
      const match = /^smooth-(\w+)-(begin|end)$/.exec(e.name);
      if (match) {
        if (match[2] === "begin") {
          const count = (row.forced[match[1]] ??= {
            calls: 0,
            Layout: 0,
            UpdateLayoutTree: 0,
            ms: 0,
          });
          count.calls++;
          active.set(key, count);
        } else active.delete(key);
      } else if (e.ph === "X" && e.dur && active.has(key)) {
        const count = active.get(key);
        count[e.name]++;
        count.ms += e.dur / 1000;
      }
    }
    if (!Object.keys(row.forced).length) throw Error("未记录到同步读标记，请用 --probe 构建");
  }
  if (mode === "history" && !row.m.history) throw Error("未发现历史行，请用 --probe 构建");
  for (const k of [
    "ScriptDuration",
    "LayoutDuration",
    "RecalcStyleDuration",
    "TaskDuration",
    "LayoutCount",
    "RecalcStyleCount",
  ])
    row[k] = (end[k] - start[k]) * (k.endsWith("Duration") ? 1000 : 1);
  const sorted = data.frames.toSorted((a, b) => a - b);
  const q = (p) => sorted[Math.ceil(sorted.length * p) - 1];
  Object.assign(row, {
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    slow: sorted.filter((v) => v > 50).length,
    lt: data.long.reduce((a, b) => a + b, 0),
  });
  console.log(
    label,
    mode,
    n,
    h,
    rep,
    ...[
      "p50",
      "p95",
      "p99",
      "slow",
      "lt",
      "ScriptDuration",
      "RecalcStyleDuration",
      "LayoutDuration",
      "paint",
      "TaskDuration",
      "len",
      "rig",
      "amb",
      "groups",
      "gap",
      "before",
      "after",
    ].map((k) => Math.round(row[k])),
  );
  if (label === "probe" || !data.len || !data.visible)
    console.log({ ...row, frames: undefined, cost: undefined, long: undefined });
  if (["guard", "classic", "width"].includes(mode) && !substitutions)
    throw Error("样式文本替换没有命中");
  if (["math", "highlight", "plain", "scroll", "history"].includes(mode) && !row.m.pane)
    throw Error("需要 --probe 构建");
  if (errors.length) throw Error("回放过程中发生页面错误");
  if (!data.len || !data.visible || !data.height) throw Error("无流式气泡");
  if ((mode === "viewport" || mode === "both") && n >= 10000 && n <= 40000 && !data.measured)
    throw Error("屏外开关没有生效");
  if (label === "visual") row.shots = await (await import("./smooth-visual.mjs")).compareText(page);
  fs.appendFileSync(path.join(dir, label + ".jsonl"), JSON.stringify(row) + "\n");
  await page.close();
}
try {
  for (let rep = 1; rep <= Number(repeats); rep++)
    for (const h of histories.split(","))
      for (const n of sizes.split(",")) {
        const list = modes.split(",");
        for (const mode of rep % 2 ? list : list.reverse()) await trial(mode, +n, +h, rep);
      }
} finally {
  await browser.close();
}
