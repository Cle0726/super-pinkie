"""临时量测：按真机的屏幕大小（1265x763 @1.65 倍）和显卡合成方式，看界面在长任务里内存怎么涨、涨在哪。
后台服务用装好的碧琪；界面用测试机自带的 Edge 打开同一个地址（参数能自己给，WebView2 不行）。只在 GitHub 测试机上跑。
用法：python page_probe.py <标签> <解压目录> <工作目录>
"""
import base64
import io
import json
import os
import subprocess
import sys
import threading
import time
from collections import defaultdict
from pathlib import Path

import psutil

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mem_probe as mp  # noqa: E402
from mem_probe import MB, say, smoke, wait_js  # noqa: E402
from seed import app_page, launch, seed  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

HERE = Path(__file__).resolve().parent
MINUTES = float(os.environ.get("MINUTES", "6"))
ROUNDS, LINES, SECONDS = (int(v) for v in os.environ.get("LOAD", "60,300,2").split(","))
MODE = os.environ.get("MODE_NAME", "project")
KEY = f"agent:{'main' if MODE == 'chat' else MODE}:dashboard:perf0001"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
GPU = os.environ.get("GPU_FLAGS", "--ignore-gpu-blocklist --use-angle=d3d11-warp --enable-gpu-rasterization --enable-features=UseSkiaRenderer").split()

PLATFORM = r"""(() => { const put = () => document.documentElement && document.documentElement.setAttribute('data-pinkie-platform', 'windows'); put(); addEventListener('DOMContentLoaded', put);
try { const listeners = []; const w = {postMessage() {}, addEventListener(t, f) { listeners.push(f); }, removeEventListener() {}}; if (!window.chrome) window.chrome = {}; if (!window.chrome.webview) Object.defineProperty(window.chrome, 'webview', {value: w, configurable: true}); } catch {} })();"""


TALLY = r"""(() => {
  const raw = new Map(), where = new Map();
  let calls = 0;
  const shape = s => String(s).replace(/"(?:[^"\\\\]|\\\\.)*"/g, '"*"').replace(/'(?:[^'\\\\]|\\\\.)*'/g, "'*'").replace(/\d{2,}/g, '#');
  const note = s => { calls += 1; const seen = raw.get(s); if (seen === undefined) { const k = shape(s); if (!where.has(k)) where.set(k, (new Error().stack || '').split('\n').slice(3, 6).map(x => x.trim().replace(/^at /, '').replace(/https?:\/\/[^/]+/, '')).join(' < ')); } raw.set(s, (seen || 0) + 1); };
  for (const proto of [Document.prototype, Element.prototype, DocumentFragment.prototype]) for (const name of ['querySelector', 'querySelectorAll', 'matches', 'closest']) {
    const own = Object.getOwnPropertyDescriptor(proto, name); if (!own) continue;
    const real = own.value; proto[name] = function (s) { note(s); return real.call(this, s); };
  }
  window.__tally = reset => { const by = new Map(); for (const [s, n] of raw) { const k = shape(s), x = by.get(k) || {n: 0, d: 0}; x.n += n; x.d += 1; by.set(k, x); }
    const list = [...by].map(([k, x]) => ({k: k.slice(0, 170), calls: x.n, distinct: x.d, at: where.get(k)}));
    const out = {calls, distinct: raw.size, byDistinct: [...list].sort((a, b) => b.distinct - a.distinct).slice(0, 14), byCalls: [...list].sort((a, b) => b.calls - a.calls).slice(0, 14)};
    if (reset) { raw.clear(); calls = 0; } return out; };
})();"""

COUNT = r"""() => { window.__probeAdded = 0; const who = window.__probeWho = new Map(); const box = document.querySelector('.chat-thread');
  const name = n => !n ? '' : n.nodeType === 1 ? n.tagName.toLowerCase() + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '') : '#text';
  new MutationObserver(list => { for (const m of list) for (const n of m.addedNodes) { const size = 1 + (n.nodeType === 1 ? n.querySelectorAll('*').length : 0); window.__probeAdded += size; const k = name(m.target.parentElement) + ' > ' + name(m.target) + ' + ' + name(n); const x = who.get(k) || [0, 0]; x[0] += 1; x[1] += size; who.set(k, x); } }).observe(box, {childList: true, subtree: true});
  window.__who = () => { const out = [...who].sort((a, b) => b[1][1] - a[1][1]).slice(0, 16).map(([k, v]) => [v[1], v[0], k.slice(0, 200)]); who.clear(); return out; }; }"""


def serve_ui(page, folder):
    """用 cle-core 新编出来的界面文件顶掉包里的，页面其余部分不动。"""
    import re
    ui = Path(folder)
    html = (ui / "index.html").read_text(encoding="utf-8")
    entry = {kind: re.search(rf'assets/(index-[^"]+\.{kind})', html).group(1) for kind in ("js", "css")}
    import urllib.request
    old_html = urllib.request.urlopen(smoke.GATEWAY + "chat", timeout=60).read().decode("utf-8", "replace")
    old = {kind: (re.search(rf'assets/(index-[^"?]+\.{kind})', old_html) or [None, None])[1] for kind in ("js", "css")}
    say("UI", json.dumps({"new": entry, "old": old}))
    hits = defaultdict(int)

    def handle(route):
        name = route.request.url.split("?")[0].rsplit("/", 1)[-1]
        for kind in ("js", "css"):
            if name == old[kind]:
                name = entry[kind]
        file = ui / "assets" / name
        if not file.is_file():
            hits["old"] += 1
            return route.continue_()
        hits["new"] += 1
        kind = {"js": "text/javascript", "css": "text/css", "woff2": "font/woff2", "wasm": "application/wasm", "json": "application/json"}.get(file.suffix[1:], "application/octet-stream")
        route.fulfill(status=200, headers={"content-type": kind, "cache-control": "max-age=3600"}, body=file.read_bytes())

    page.route("**/assets/**", handle)
    if os.environ.get("NEW_CARD") == "1":
        body = (Path(__file__).parent / "new-process-card.js").read_bytes()

        def card(route):
            hits["card"] += 1
            route.fulfill(status=200, headers={"content-type": "text/javascript"}, body=body)

        page.route("**/laolao-process-card.js*", card)
    return hits


class EdgeSampler(mp.Sampler):
    def role(self, p):
        if p.pid in self.names:
            return self.names[p.pid]
        if p.name().lower() == "msedge.exe":
            try:
                cmd = p.cmdline()
            except (psutil.Error, OSError):
                cmd = []
            kind = next((a.split("=", 1)[1] for a in cmd if a.startswith("--type=")), "browser")
            sub = next((a.split("=", 1)[1].split(".")[0] for a in cmd if a.startswith("--utility-sub-type=")), "")
            self.names[p.pid] = f"edge {kind}{':' + sub if sub else ''}{' ext' if any('extension-process' in a for a in cmd) else ''}"
            return self.names[p.pid]
        return super().role(p)

    def ours(self):
        out = []
        for p in psutil.process_iter(["pid", "name", "exe"]):
            name = (p.info["name"] or "").lower()
            exe = (p.info["exe"] or "").lower()
            if name == "msedge.exe" or (name == "node.exe" and exe.startswith(self.package)):
                out.append(p)
        return out

    def brief(self):
        row = self.rows[-1]
        groups = defaultdict(float)
        for role, private, uss, rss in row["procs"].values():
            key = role if role.startswith(("edge renderer", "edge gpu", "node gateway")) else ("edge other" if role.startswith("edge") else None)
            if key:
                groups[key] += private
        return {k: round(v) for k, v in groups.items()}


LAYER_NAME = r"""function () { const n = this.nodeType === 1 ? this : this.parentElement; if (!n) return this.nodeName; let s = n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : ''); const host = n.getRootNode() && n.getRootNode().host; return (host ? host.tagName.toLowerCase() + '>>' : '') + s; }"""


class Page:
    def __init__(self, page, label):
        self.page, self.label = page, label
        self.cdp = page.context.new_cdp_session(page)
        self.layers = []
        self.cdp.on("LayerTree.layerTreeDidChange", lambda e: self.keep(e))

    def keep(self, event):
        if event.get("layers"):
            self.layers = event["layers"]

    def layer_report(self, name):
        try:
            self.cdp.send("DOM.enable")
            self.cdp.send("LayerTree.enable")
            for _ in range(20):
                self.page.wait_for_timeout(150)
                if self.layers:
                    break
            layers = self.layers
            drawn = [x for x in layers if x.get("drawsContent")]
            total = sum(x["width"] * x["height"] * 4 * 1.65 * 1.65 / MB for x in drawn)
            names = defaultdict(lambda: [0, 0.0, ""])
            for x in sorted(drawn, key=lambda x: -x["width"] * x["height"])[:60]:
                label = "?"
                try:
                    if x.get("backendNodeId"):
                        node = self.cdp.send("DOM.resolveNode", {"backendNodeId": x["backendNodeId"]})
                        label = self.cdp.send("Runtime.callFunctionOn", {"objectId": node["object"]["objectId"], "functionDeclaration": LAYER_NAME, "returnByValue": True})["result"]["value"]
                except Exception:
                    pass
                size = f"{round(x['width'])}x{round(x['height'])}"
                item = names[f"{label} {size}"]
                item[0] += 1
                item[1] += x["width"] * x["height"] * 4 * 1.65 * 1.65 / MB
            say("LAYERS", json.dumps({"v": self.label, "phase": name, "layers": len(layers), "drawn": len(drawn), "rawMB": round(total)}))
            for k, v in sorted(names.items(), key=lambda kv: -kv[1][1])[:14]:
                say(f"    {v[1]:7.1f} MB x{v[0]}  {k[:140]}")
            self.cdp.send("LayerTree.disable")
            self.layers = []
        except Exception as error:
            say("LAYERERR", repr(error)[:200])

    def shot(self, name):
        try:
            raw = self.page.screenshot(type="jpeg", quality=35, scale="css", timeout=60000)
            from PIL import Image
            image = Image.open(io.BytesIO(raw))
            image.thumbnail((900, 600))
            out = io.BytesIO()
            image.save(out, "JPEG", quality=45)
            say("SHOT", self.label, name, base64.b64encode(out.getvalue()).decode())
        except Exception as error:
            say("SHOTERR", name, repr(error)[:160])


def profile_page(cdp, page, minute):
    cdp.send("Profiler.enable")
    cdp.send("Profiler.start")
    page.wait_for_timeout(5000)
    got = cdp.send("Profiler.stop")["profile"]
    nodes = {n["id"]: n for n in got["nodes"]}
    cost = defaultdict(float)
    for node, delta in zip(got["samples"], got["timeDeltas"]):
        f = nodes[node]["callFrame"]
        cost[f"{f['functionName'] or '?'} @ {f['url'].rsplit('/', 1)[-1][:40]}:{f['lineNumber'] + 1}:{f['columnNumber']}"] += delta / 1000
    for k, v in sorted(cost.items(), key=lambda kv: -kv[1])[:18]:
        say(f"    PROF {minute}min {v:7.0f} ms  {k}")


def seed_mode(profile):
    """把长对话放到要看的那个模式里。"""
    import shutil
    seed(profile)
    if MODE == "chat":
        return
    source = profile / "home/.openclaw/agents/main/sessions"
    target = profile / f"home/.openclaw/agents/{MODE}/sessions"
    target.mkdir(parents=True, exist_ok=True)
    store = json.loads((source / "sessions.json").read_text(encoding="utf-8"))
    entry = store.pop("agent:main:dashboard:perf0001")
    moved = target / Path(entry["sessionFile"]).name
    shutil.move(entry["sessionFile"], moved)
    entry["sessionFile"] = str(moved)
    other = target / "sessions.json"
    keep = json.loads(other.read_text(encoding="utf-8")) if other.exists() else {}
    keep[KEY] = entry
    other.write_text(json.dumps(keep, ensure_ascii=False), encoding="utf-8")
    (source / "sessions.json").write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")


def main():
    label, folder, work = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]).resolve()
    variant = os.environ.get("VARIANT", "base")
    label = f"{label}-{MODE}-{variant}"
    out = Path("out") / label
    out.mkdir(parents=True, exist_ok=True)
    exe = smoke.find_exe(str(folder))
    package = exe.parent.resolve()
    profile = work / "p"
    env = smoke.profile_env(profile)
    node = smoke.runtime_dir(exe) / "bin/node.exe"
    with sync_playwright() as playwright:
        _, _, ready = launch(exe, env)
        say("FIRST", label, ready)
        try:
            browser, page = app_page(playwright, env)
            wait_js(page, "() => !!document.querySelector('.laolao-mode-switcher')", 180)
            time.sleep(8)
            mp.clear_dialogs(page)
            browser.close()
        except Exception as error:
            say("FIRSTERR", repr(error)[:300])
        smoke.kill_app(package)
        time.sleep(5)
        mp.configure(profile, env, window=2_000_000)
        seed_mode(profile)
        model_log = open(out / "model.log", "w", encoding="utf-8")
        model = subprocess.Popen([str(node), str(HERE / "fake_model.mjs"), str(mp.MODEL_PORT), str(HERE / "fake_tests.mjs"), str(ROUNDS), str(LINES), str(SECONDS)], stdout=model_log, stderr=subprocess.STDOUT)
        process, _, ready = launch(exe, env)
        say("SECOND", label, ready)
        try:
            app_browser, app = app_page(playwright, env)
            app_browser.close()
            import win32gui
            for handle in smoke.app_windows(process.pid):
                win32gui.ShowWindow(handle, 6)
        except Exception as error:
            say("MINERR", repr(error)[:200])
        for old in psutil.process_iter(["name"]):  # 测试机自己后台开着的 Edge 不算
            if (old.info["name"] or "").lower() == "msedge.exe":
                try:
                    old.kill()
                except psutil.Error:
                    pass
        edge = subprocess.Popen([EDGE, "--remote-debugging-port=9333", f"--user-data-dir={work / 'edge'}", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
                                 "--disable-background-networking", "--disable-sync", "--window-size=1020,740", "--window-position=0,0", *GPU, "about:blank"])
        time.sleep(5)
        browser = playwright.chromium.connect_over_cdp("http://127.0.0.1:9333", timeout=30000)
        context = browser.contexts[0]
        page = context.pages[0]
        view = Page(page, label)
        view.cdp.send("Emulation.setDeviceMetricsOverride", {"width": 1265, "height": 763, "deviceScaleFactor": 1.65, "mobile": False})
        view.cdp.send("Page.enable")
        view.cdp.send("Page.addScriptToEvaluateOnNewDocument", {"source": PLATFORM})
        if os.environ.get("TALLY"):
            view.cdp.send("Page.addScriptToEvaluateOnNewDocument", {"source": TALLY})
        for part in variant.split("+"):
            for source in mp.VARIANTS.get(part, []):
                view.cdp.send("Page.addScriptToEvaluateOnNewDocument", {"source": source})
            if part in mp.BLOCKED:
                view.cdp.send("Network.enable")
                view.cdp.send("Network.setBypassServiceWorker", {"bypass": True})
                view.cdp.send("Network.setBlockedURLs", {"urls": mp.BLOCKED[part]})
        hits = {}
        if os.environ.get("UI_DIR"):
            view.cdp.send("Network.enable")
            view.cdp.send("Network.setBypassServiceWorker", {"bypass": True})
            hits = serve_ui(page, os.environ["UI_DIR"])
        sampler = EdgeSampler(process.pid, package, profile)
        try:
            gpu = browser.new_browser_cdp_session().send("SystemInfo.getInfo")["gpu"]
            say("GPU", json.dumps({"dev": [d.get("deviceString") for d in gpu["devices"]], "features": gpu.get("featureStatus", {})}, ensure_ascii=False)[:900])
        except Exception as error:
            say("GPUERR", repr(error)[:200])
        sampler.start()
        try:
            page.goto(smoke.GATEWAY + "chat", wait_until="commit", timeout=120000)
            wait_js(page, "() => !!window.__laolaoSidebar && !!document.querySelector('.laolao-mode-switcher')", 180)
            time.sleep(12)
            mp.clear_dialogs(page)
            time.sleep(15)
            sampler.once()
            say("BRIEF", json.dumps({"v": label, "phase": "home", **sampler.brief()}))
            mp.page_facts(page, label, "home")
            view.layer_report("home")
            mp.memory_dump(browser, sampler, label, "home")
            view.shot("home")
            page.goto(smoke.GATEWAY + "chat?session=" + KEY, wait_until="commit", timeout=120000)
            ok = wait_js(page, "() => document.querySelectorAll('.chat-thread .chat-group').length > 4", 90)
            time.sleep(20)
            sampler.once()
            say("BRIEF", json.dumps({"v": label, "phase": "open-chat", "shown": ok, **sampler.brief()}))
            mp.page_facts(page, label, "open-chat")
            view.layer_report("open-chat")
            mp.memory_dump(browser, sampler, label, "open-chat")
            view.shot("open-chat")
            sent = page.evaluate(mp.RPC, ["chat.send", {"sessionKey": KEY, "message": "帮我跑测试", "deliver": False, "idempotencyKey": f"probe-{time.time()}"}])
            say("SENT", json.dumps(sent, ensure_ascii=False)[:200])
            say("UIHITS", json.dumps(dict(hits)))
            page.evaluate(COUNT)
            begun = time.monotonic()
            minute = 0
            done = False
            while time.monotonic() - begun < MINUTES * 60 and not done:
                page.wait_for_timeout(5000)
                passed = (time.monotonic() - begun) / 60
                done = f'"done":{ROUNDS},' in (out / "model.log").read_text(encoding="utf-8", errors="replace")
                if passed >= minute + 1 or done:
                    minute += 1
                    dom = view.cdp.send("Memory.getDOMCounters")
                    heap = view.cdp.send("Runtime.getHeapUsage")
                    view.cdp.send("Performance.enable")
                    m = {x["name"]: x["value"] for x in view.cdp.send("Performance.getMetrics")["metrics"]}
                    turns = max([int(v) for v in __import__("re").findall(r'"done":(\d+),', (out / "model.log").read_text(encoding="utf-8", errors="replace"))] or [0])
                    say("MINUTE", json.dumps({"v": label, "turns": turns, "task_s": round(m["TaskDuration"], 1), "script_s": round(m["ScriptDuration"], 1), "layouts": m["LayoutCount"], "styles": m["RecalcStyleCount"], "min": round(passed, 1), **sampler.brief(), "heap": round(heap["usedSize"] / MB), "nodes": dom["nodes"], "listeners": dom["jsEventListeners"], "documents": dom["documents"],
                                               "added": page.evaluate("() => window.__probeAdded"), "steps": page.evaluate("() => [...document.querySelectorAll('.pinkie-process__meta')].at(-1)?.textContent"),
                                               "thoughts": page.evaluate("() => document.querySelectorAll('.pinkie-thinking').length"), "rows": page.evaluate("() => document.querySelectorAll('.pinkie-process__rows > *').length")}, ensure_ascii=False))
                    if os.environ.get("TALLY"):
                        tally = page.evaluate("() => window.__tally(true)")
                        say("TALLY", json.dumps({"min": round(passed, 1), "calls": tally["calls"], "distinct": tally["distinct"]}))
                        if minute in (1, 3, 5):
                            for kind in ("byDistinct", "byCalls"):
                                for x in tally[kind]:
                                    say(f"    {kind} calls={x['calls']} distinct={x['distinct']}  {x['k']}  @ {(x['at'] or '')[:230]}")
                    if minute % 2:
                        for size, times, key in page.evaluate("() => window.__who()"):
                            say(f"    WHO {minute}min nodes={size} times={times}  {key}")
                    if minute in (6, 9, 13):
                        view.layer_report(f"task-{minute}min")
                        mp.memory_dump(browser, sampler, label, f"task-{minute}min")
                    if minute in (5, 11):
                        profile_page(view.cdp, page, minute)
                    if minute in (6, 10):
                        view.shot(f"task-{minute}min")
            view.shot("task-end")
            view.layer_report("task-end")
            mp.page_facts(page, label, "task-end")
            mp.memory_dump(browser, sampler, label, "task-end")
            page.evaluate(mp.RPC, ["chat.abort", {"sessionKey": KEY}])
            time.sleep(30)
            view.cdp.send("HeapProfiler.collectGarbage")
            time.sleep(10)
            sampler.once()
            say("BRIEF", json.dumps({"v": label, "phase": "after", **sampler.brief()}))
            view.layer_report("after")
            mp.memory_dump(browser, sampler, label, "after")
        except Exception as error:
            say("RUNERR", label, repr(error)[:600])
        finally:
            sampler.stop.set()
            (out / "samples.json").write_text(json.dumps(sampler.rows, ensure_ascii=False), encoding="utf-8")
            edge.kill()
            smoke.kill_app(package)
            model.kill()
        for line in (out / "model.log").read_text(encoding="utf-8", errors="replace").splitlines()[-4:]:
            say("  model|", line[:220])


if __name__ == "__main__":
    main()
