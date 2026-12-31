"""临时量测：装好的碧琪各进程占多少内存（只在 GitHub 的 Windows 测试机上跑，隔离的空白用户目录，假模型）。
用法：python mem_probe.py <标签> <解压目录> <工作目录> [variant]
"""
import json
import os
import subprocess
import sys
import threading
import time
from collections import defaultdict
from pathlib import Path

import psutil

sys.path.insert(0, str(Path("repo").resolve()))
sys.path.insert(0, str(Path("repo/tools/windows-smoke").resolve()))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import smoke  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from seed import LONG_KEY, seed, say, launch, app_page, wait_js  # noqa: E402

HERE = Path(__file__).resolve().parent
MB = 1048576
MODEL_PORT = 18555
ROUNDS, LINES, SECONDS = (int(v) for v in os.environ.get("LOAD", "8,3000,20").split(","))
IDLE = int(os.environ.get("IDLE", "150"))


class Sampler(threading.Thread):
    """每 3 秒把整棵进程树量一遍：private=提交的私有内存，uss=私有工作集（任务管理器那一列）。"""

    def __init__(self, root, package, profile):
        super().__init__(daemon=True)
        self.root, self.package, self.profile = root, str(package).lower(), str(profile).lower()
        self.phase, self.rows, self.stop = "start", [], threading.Event()
        self.names = {}

    def role(self, p):
        if p.pid in self.names:
            return self.names[p.pid]
        name = p.name().lower()
        try:
            cmd = p.cmdline()
        except (psutil.Error, OSError):
            cmd = []
        line = " ".join(cmd)
        low = line.lower()
        if name == "msedgewebview2.exe":
            kind = next((a.split("=", 1)[1] for a in cmd if a.startswith("--type=")), "browser")
            sub = next((a.split("=", 1)[1].split(".")[0] for a in cmd if a.startswith("--utility-sub-type=")), "")
            data = next((a.split("=", 1)[1] for a in cmd if a.startswith("--user-data-dir=")), "")
            tail = "/".join(Path(data).parts[-3:]) if data else "?"
            role = f"webview[{tail}] {kind}{':' + sub if sub else ''}"
        elif name == "node.exe":
            tag = "gateway" if " gateway" in low else "desktop-node" if " node run" in low or " node " in low and " run " in low else "node " + " ".join(cmd[1:])[-70:]
            role = "node " + tag if not tag.startswith("node") else tag
        else:
            role = name + ((" " + " ".join(cmd[1:])[-60:]) if name not in ("conhost.exe",) and len(cmd) > 1 else "")
        self.names[p.pid] = role
        return role

    def ours(self):
        try:
            tree = {p.pid: p for p in [psutil.Process(self.root), *psutil.Process(self.root).children(recursive=True)]}
        except psutil.Error:
            tree = {}
        for p in psutil.process_iter(["pid", "name", "exe"]):
            if p.pid in tree:
                continue
            exe = (p.info["exe"] or "").lower()
            if exe.startswith(self.package) or exe.startswith(self.profile):
                tree[p.pid] = p
            elif (p.info["name"] or "").lower() == "msedgewebview2.exe":
                tree[p.pid] = p
        return tree.values()

    def once(self):
        row = {"t": round(time.monotonic(), 1), "phase": self.phase, "procs": {}}
        for p in self.ours():
            try:
                info = p.memory_full_info()
                row["procs"][p.pid] = (self.role(p), round(info.private / MB, 1), round(info.uss / MB, 1), round(info.rss / MB, 1))
            except (psutil.Error, OSError):
                continue
        self.rows.append(row)
        return row

    def run(self):
        while not self.stop.is_set():
            self.once()
            self.stop.wait(3)

    @staticmethod
    def total(row, at):
        return round(sum(v[at] for v in row["procs"].values()))

    def report(self, label, name):
        rows = [r for r in self.rows if r["phase"] == name]
        if not rows:
            return
        last = rows[-1]
        peak = max(rows, key=lambda r: self.total(r, 1))
        for tag, row in (("last", last), ("peak", peak)):
            groups = defaultdict(lambda: [0, 0, 0, 0])
            for role, private, uss, rss in row["procs"].values():
                g = groups[role]
                g[0] += 1; g[1] += private; g[2] += uss; g[3] += rss
            say("MEM", json.dumps({"v": label, "phase": name, "at": tag, "private": self.total(row, 1), "uss": self.total(row, 2),
                                   "rss": self.total(row, 3), "procs": len(row["procs"])}, ensure_ascii=False))
            if tag == "last" or self.total(peak, 1) > self.total(last, 1) * 1.05:
                for role, g in sorted(groups.items(), key=lambda kv: -kv[1][1]):
                    if g[1] >= 8:
                        say(f"  {g[1]:7.0f} private {g[2]:7.0f} uss {g[3]:7.0f} rss x{g[0]}  {role}")


INVENTORY = r"""() => {
  const all = []; const walk = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
  walk(document);
  const path = (el) => { const bits = []; for (let n = el, i = 0; n && n.nodeType === 1 && i < 3; n = n.parentElement, i += 1) bits.unshift(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/)[0] : '')); return bits.join('>'); };
  const canvases = all.filter(e => e.tagName === 'CANVAS').map(e => `${path(e)} ${e.width}x${e.height}`);
  const imgs = all.filter(e => e.tagName === 'IMG' && e.naturalWidth * e.naturalHeight > 250000).map(e => `${e.naturalWidth}x${e.naturalHeight} ${(e.currentSrc || '').split('/').pop().slice(0, 60)}`);
  const videos = all.filter(e => e.tagName === 'VIDEO').map(e => `${e.videoWidth}x${e.videoHeight} ${(e.currentSrc || '').split('/').pop().slice(0, 60)} paused=${e.paused}`);
  const count = {}; for (const s of [...canvases]) count[s] = (count[s] || 0) + 1;
  const ic = {}; for (const s of imgs) ic[s] = (ic[s] || 0) + 1;
  const res = performance.getEntriesByType('resource').map(r => [Math.round(r.decodedBodySize / 1024), r.name.split('/').pop().slice(0, 70)]).sort((a, b) => b[0] - a[0]);
  const wc = all.filter(e => { const w = getComputedStyle(e).willChange; return w && w !== 'auto'; }).length;
  const bf = all.filter(e => { const s = getComputedStyle(e); return (s.backdropFilter && s.backdropFilter !== 'none') || (s.filter && s.filter !== 'none'); }).length;
  return {dpr: devicePixelRatio, view: `${innerWidth}x${innerHeight}`, elements: all.length, groups: document.querySelectorAll('.chat-thread .chat-group').length,
    canvases: count, images: ic, videos, willChange: wc, filters: bf, resKB: res.reduce((a, r) => a + r[0], 0), top: res.slice(0, 14).map(r => r.join('K ')), heapMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576), heapTotalMB: Math.round((performance.memory?.totalJSHeapSize || 0) / 1048576)};
}"""


def page_facts(page, label, name, collect=False):
    try:
        cdp = page.context.new_cdp_session(page)
        before = cdp.send("Runtime.getHeapUsage")
        if collect:
            cdp.send("HeapProfiler.collectGarbage")
            time.sleep(1)
        after = cdp.send("Runtime.getHeapUsage")
        dom = cdp.send("Memory.getDOMCounters")
        cdp.detach()
        facts = page.evaluate(INVENTORY)
        facts.update({"v": label, "phase": name, "heap": [round(x["usedSize"] / MB) for x in (before, after)],
                      "embedder": round(after.get("embedderHeapUsedSize", 0) / MB), "backing": round(after.get("backingStorageSize", 0) / MB), "dom": dom})
        say("PAGE", json.dumps(facts, ensure_ascii=False))
    except Exception as error:
        say("PAGEERR", label, name, repr(error)[:300])


def memory_dump(browser, sampler, label, name):
    """Chromium 自己的内存账：按分配器拆。"""
    try:
        cdp = browser.new_browser_cdp_session()
        events, done = [], threading.Event()
        cdp.on("Tracing.dataCollected", lambda e: events.extend(e["value"]))
        finished = []
        cdp.on("Tracing.tracingComplete", lambda e: finished.append(e))
        cdp.send("Tracing.start", {"traceConfig": {"includedCategories": ["disabled-by-default-memory-infra"], "excludedCategories": ["*"], "memoryDumpConfig": {"triggers": []}}})
        cdp.send("Tracing.requestMemoryDump", {"levelOfDetail": "detailed"})
        cdp.send("Tracing.end")
        for _ in range(100):
            if finished:
                break
            time.sleep(0.01)
            browser.contexts[0].pages[0].wait_for_timeout(200)
        cdp.detach()
        for event in events:
            dumps = (event.get("args") or {}).get("dumps") or {}
            allocs = dumps.get("allocators")
            if not allocs:
                continue
            role = sampler.names.get(event["pid"], str(event["pid"]))
            size = {k: int(v["attrs"].get("effective_size", v["attrs"].get("size", {"value": "0"}))["value"], 16) / MB
                    for k, v in allocs.items() if "size" in v.get("attrs", {}) or "effective_size" in v.get("attrs", {})}
            tops = defaultdict(float)
            for k, v in size.items():
                if "/" not in k:
                    tops[k] = max(tops[k], v)
            for k, v in size.items():  # 根上没给总数的，用下一层加起来
                head = k.split("/")[0]
                if head not in size and k.count("/") == 1:
                    tops[head] += v
            big = sorted(tops.items(), key=lambda kv: -kv[1])[:14]
            if sum(v for _, v in big) < 15:
                continue
            say("DUMP", label, name, role, json.dumps({k: round(v, 1) for k, v in big if v >= 1}))
            deep = sorted(((k, v) for k, v in size.items() if 1 <= k.count("/") <= 3 and v >= 6 and not k.startswith("global")), key=lambda kv: -kv[1])[:28]
            for k, v in deep:
                say(f"    {v:7.1f}  {k[:150]}")
    except Exception as error:
        say("DUMPERR", label, name, repr(error)[:300])


# 逐个关掉可疑的东西：页面脚本之前装上，再刷新一次页面。
CSS = lambda text: "(() => { const put = () => { const s = document.createElement('style'); s.textContent = %s; (document.head || document.documentElement).append(s); }; if (document.documentElement) put(); else addEventListener('DOMContentLoaded', put); })();" % json.dumps(text)
VARIANTS = {
    "nowebgl": ["const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { return /webgl/i.test(k) ? null : g.call(this, k, ...a); };"],
    "nofilter": [CSS("*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;filter:none!important}")],
    "nolayers": [CSS("*,*::before,*::after{will-change:auto!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;filter:none!important;animation:none!important;transition:none!important}")],
}
BLOCKED = {"noimages": ["*.png*", "*.webp*", "*.jpg*", "*.mp4*"]}


def apply_variant(page, variant):
    if variant in ("", "base"):
        return
    cdp = page.context.new_cdp_session(page)
    cdp.send("Page.enable")
    cdp.send("Network.enable")
    cdp.send("Network.setBypassServiceWorker", {"bypass": True})
    for part in variant.split("+"):
        for source in VARIANTS.get(part, []):
            cdp.send("Page.addScriptToEvaluateOnNewDocument", {"source": source})
        if part in BLOCKED:
            cdp.send("Network.setBlockedURLs", {"urls": BLOCKED[part]})
    page.reload(wait_until="commit", timeout=60000)
    say("VARIANT", variant)
    wait_js(page, "() => !!window.__laolaoSidebar && !!document.querySelector('.laolao-mode-switcher')", 120)
    time.sleep(12)


def configure(profile, node_env, window=200000):
    path = profile / "home/.openclaw/openclaw.json"
    cfg = json.loads(path.read_text(encoding="utf-8"))
    cfg.setdefault("models", {}).setdefault("providers", {})["fake"] = {
        "baseUrl": f"http://127.0.0.1:{MODEL_PORT}/v1", "apiKey": "none", "api": "openai-completions",
        "models": [{"id": "m", "name": "m", "reasoning": True, "contextWindow": window, "maxTokens": 4096}]}
    agents = cfg.setdefault("agents", {})
    agents.setdefault("defaults", {})["model"] = {"primary": "fake/m"}
    for agent in agents.get("list", []):
        if "model" in agent:
            agent["model"] = {"primary": "fake/m"}
    path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")


def clear_dialogs(page):
    for selector in ('#pinkie-feedback-onboarding [data-choice="decline"]', '#pinkie-account-gate [data-action="skip"]'):
        try:
            page.locator(selector).first.click(timeout=9000)
            say("CLOSED", selector)
        except Exception:
            pass


RPC = """async ([method, params]) => { try { return {ok: await window.__laolaoSidebar.gwRequest(method, params, 60000)}; } catch (e) { return {error: String(e && e.message || e)}; } }"""


def shot(page, out, name):
    try:
        page.screenshot(path=str(out / f"{name}.png"), timeout=60000)
    except Exception as error:
        say("SHOTERR", name, repr(error)[:160])


def main():
    label, folder, work = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]).resolve()
    variant = os.environ.get("VARIANT", "base")
    if variant != "base":
        label = f"{label}-{variant}"
    out = Path("out") / label
    out.mkdir(parents=True, exist_ok=True)
    exe = smoke.find_exe(str(folder))
    package = exe.parent.resolve()
    profile = work / label
    env = smoke.profile_env(profile)
    node = smoke.runtime_dir(exe) / "bin/node.exe"
    say("BOX", json.dumps({"ram_gb": round(psutil.virtual_memory().total / 1e9, 1), "cpus": psutil.cpu_count()}))
    with sync_playwright() as playwright:
        process, _, ready = launch(exe, env)
        say("FIRST", label, ready)
        try:
            browser, page = app_page(playwright, env)
            wait_js(page, "() => !!document.querySelector('.laolao-mode-switcher')", 180)
            time.sleep(15)
            clear_dialogs(page)
            browser.close()
        except Exception as error:
            say("FIRSTERR", label, repr(error)[:300])
        smoke.kill_app(package)
        time.sleep(6)
        configure(profile, env)
        seed(profile)
        model_log = open(out / "model.log", "w", encoding="utf-8")
        model = subprocess.Popen([str(node), str(HERE / "fake_model.mjs"), str(MODEL_PORT), str(HERE / "fake_tests.mjs"), str(ROUNDS), str(LINES), str(SECONDS)], stdout=model_log, stderr=subprocess.STDOUT)
        process, started, ready = launch(exe, env)
        say("SECOND", label, ready)
        sampler = Sampler(process.pid, package, profile)
        sampler.start()
        try:
            browser, page = app_page(playwright, env)
            wait_js(page, "() => !!window.__laolaoSidebar && !!document.querySelector('.laolao-mode-switcher')", 180)
            time.sleep(12)
            clear_dialogs(page)
            apply_variant(page, variant)
            sampler.phase = "1-startup"
            time.sleep(20)
            sampler.report(label, "1-startup")
            page_facts(page, label, "1-startup")
            shot(page, out, "1-startup")
            sampler.phase = "2-idle"
            time.sleep(IDLE)
            sampler.report(label, "2-idle")
            page_facts(page, label, "2-idle", True)
            memory_dump(browser, sampler, label, "2-idle")
            sampler.phase = "3-long-chat"
            row = f"#laolao-session-manager [data-session-key='{LONG_KEY}']"
            if wait_js(page, "(s) => !!document.querySelector(s)", 60, row):
                page.evaluate("(s) => document.querySelector(s).click()", row)
            wait_js(page, "() => document.querySelectorAll('.chat-thread .chat-group').length > 4", 60)
            time.sleep(30)
            sampler.report(label, "3-long-chat")
            page_facts(page, label, "3-long-chat", True)
            shot(page, out, "3-long-chat")
            sampler.phase = "4-tests"
            sent = page.evaluate(RPC, ["chat.send", {"sessionKey": LONG_KEY, "message": "帮我跑测试", "deliver": False, "idempotencyKey": f"probe-{time.time()}"}])
            say("SENT", json.dumps(sent, ensure_ascii=False)[:300])
            deadline = time.monotonic() + ROUNDS * (SECONDS + 12) + 60
            last_facts = time.monotonic()
            while time.monotonic() < deadline:
                time.sleep(3)
                if time.monotonic() - last_facts > 60:
                    last_facts = time.monotonic()
                    row = sampler.rows[-1]
                    say("TICK", json.dumps({"v": label, "private": sampler.total(row, 1), "uss": sampler.total(row, 2)}))
                text = (out / "model.log").read_text(encoding="utf-8", errors="replace")
                if f'"done":{ROUNDS},' in text:
                    break
            shot(page, out, "4-tests")
            sampler.report(label, "4-tests")
            page_facts(page, label, "4-tests")
            memory_dump(browser, sampler, label, "4-tests")
            sampler.phase = "5-after"
            time.sleep(60)
            sampler.report(label, "5-after")
            page_facts(page, label, "5-after", True)
            memory_dump(browser, sampler, label, "5-after")
            shot(page, out, "5-after")
            browser.close()
        except Exception as error:
            say("RUNERR", label, repr(error)[:600])
        finally:
            sampler.stop.set()
            (out / "samples.json").write_text(json.dumps(sampler.rows, ensure_ascii=False), encoding="utf-8")
            smoke.kill_app(package)
            model.kill()
        for line in (out / "model.log").read_text(encoding="utf-8", errors="replace").splitlines()[-14:]:
            say("  model|", line[:220])
        for name in ("launcher.log", "gateway.log"):
            path = profile / "local/SuperPinkie/logs" / name
            if path.exists():
                for line in path.read_text(encoding="utf-8", errors="replace").splitlines()[-12:]:
                    say(f"  {name}|", line[:200])


if __name__ == "__main__":
    main()
