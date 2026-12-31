"""临时量测：界面进程里那几百 MB 的原生内存是谁分配的（采样 + 官方符号），以及一共下载了哪些图。只在 GitHub 测试机上跑。"""
import collections
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import psutil

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mem_probe as mp  # noqa: E402
import page_probe as pp  # noqa: E402
from mem_probe import MB, say, smoke, wait_js  # noqa: E402
from seed import app_page, launch  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

HERE = Path(__file__).resolve().parent


def symbol_file(module, uuid, folder):
    """chrome.dll 的公开符号（Chromium 官方符号服务器）。"""
    target = folder / module
    url = f"https://chromium-browser-symsrv.commondatastorage.googleapis.com/{module}/{uuid}/{module}"
    say("PDB", url)
    if subprocess.run(["curl", "-sSfL", "-o", str(target), url]).returncode:  # 官方符号常常只放压缩过的那份
        packed = folder / (module[:-1] + "_")
        subprocess.run(["curl", "-sSfL", "-o", str(packed), url[:-1] + "_"], check=True)
        subprocess.run([r"C:\Windows\System32\expand.exe", str(packed), str(target)], check=True, stdout=subprocess.DEVNULL)
    head = target.open("rb").read(4)
    say("PDBSIZE", target.stat().st_size, head)
    return target


def debug_id(dll):
    import pefile
    pe = pefile.PE(str(dll), fast_load=True)
    pe.parse_data_directories(directories=[6])
    for entry in pe.DIRECTORY_ENTRY_DEBUG:
        info = entry.entry
        if info is not None and getattr(info, "Signature_Data1", None) is not None:
            guid = f"{info.Signature_Data1:08X}{info.Signature_Data2:04X}{info.Signature_Data3:04X}" + "".join(f"{b:02X}" for b in bytes([*info.Signature_Data4.to_bytes(1, 'little')] if isinstance(info.Signature_Data4, int) else info.Signature_Data4))
            return guid, info
    return None, None


def profile(cdp, name, dll, store):
    data = cdp.send("Memory.getSamplingProfile")["profile"]
    say("MODULES", name, len(data["samples"]), json.dumps([m["name"].rsplit("\\", 1)[-1] for m in data["modules"]])[:300])
    base = max((m for m in data["modules"] if re.search(r"chrome(_renderer)?\.dll", m["name"].lower())), key=lambda m: int(m["size"]))
    total = sum(s["total"] for s in data["samples"])
    say("SAMPLES", name, len(data["samples"]), f"{total / MB:.0f} MB", json.dumps(base))
    lo = int(base["baseAddress"], 16)
    hi = lo + int(base["size"])
    rows = []
    for s in data["samples"]:
        rows.append((s["total"], [int(a, 16) - lo for a in s["stack"] if lo <= int(a, 16) < hi]))
    store[name] = rows
    return base


SKIP = re.compile(r"partition_alloc|allocator_shim|PoissonAllocation|SamplingHeap|operator new|WTF::Partition|blink::Partition|malloc|Realloc|std::|AllocateBacking|Allocat(e|ion)|HashTable|Vector<|VectorBuffer|DispatcherHook|base::debug|base::Unwind|Expand|Reserve", re.I)


def report(store, dll, folder, symbolizer):
    wanted = sorted({a for rows in store.values() for _, stack in rows for a in stack[:40]})
    listing = folder / "addresses.txt"
    listing.write_text("\n".join(hex(a) for a in wanted), encoding="ascii")
    out = subprocess.run([symbolizer, f"--obj={dll}", "--relative-address", "--functions=linkage", "--demangle", "--no-inlines", "--output-style=JSON"],
                         stdin=listing.open("rb"), capture_output=True, text=True, encoding="utf-8", errors="replace")
    say("SYMBOLIZER", out.returncode, out.stderr[-300:])
    names = {}
    lines = [json.loads(line) for line in out.stdout.splitlines() if line.startswith("{")]
    for address, item in zip(wanted, lines):
        symbol = (item.get("Symbol") or [{}])[0].get("FunctionName", "")
        names[address] = re.sub(r"\(.*", "", symbol)[:110]
    for name, rows in store.items():
        total = sum(t for t, _ in rows)
        say("NATIVE", name, f"{total / MB:.0f} MB")
        leaf, chain = collections.Counter(), collections.Counter()
        for size, stack in rows:
            readable = [names.get(a, "") for a in stack]
            useful = [n for n in readable if n and not SKIP.search(n)]
            leaf[useful[0] if useful else "?"] += size
            chain[" < ".join(useful[:7])] += size
        for text, size in leaf.most_common(28):
            say(f"    {size / MB:7.1f}  {text}")
        say("  -- chains")
        for text, size in chain.most_common(26):
            say(f"    {size / MB:7.1f}  {text}")


def main():
    folder, work = Path(sys.argv[1]), Path(sys.argv[2]).resolve()
    exe = smoke.find_exe(str(folder))
    package = exe.parent.resolve()
    profile_dir = work / "p"
    env = smoke.profile_env(profile_dir)
    with sync_playwright() as playwright:
        _, _, ready = launch(exe, env)
        browser, page = app_page(playwright, env)
        wait_js(page, "() => !!document.querySelector('.laolao-mode-switcher')", 180)
        time.sleep(6)
        mp.clear_dialogs(page)
        browser.close()
        smoke.kill_app(package)
        time.sleep(4)
        mp.configure(profile_dir, env)
        pp.seed_mode(profile_dir)
        process, _, ready = launch(exe, env)
        import win32gui
        time.sleep(4)
        for handle in smoke.app_windows(process.pid):
            win32gui.ShowWindow(handle, 6)
        chrome = Path(playwright.chromium.executable_path)
        say("DLLS", json.dumps({p.name: round(p.stat().st_size / MB) for p in chrome.parent.rglob("*.dll")}))
        dll = next(iter(chrome.parent.rglob("chrome_renderer.dll")), None) or next(chrome.parent.rglob("chrome.dll"))
        guid, info = debug_id(dll)
        age = getattr(info, "Age", 1)
        say("DLL", str(dll), guid, age)
        flags = [f for f in pp.GPU]
        chromium = playwright.chromium.launch(headless=False, args=[*flags, "--window-size=1020,740"])
        context = chromium.new_context(viewport={"width": 1265, "height": 763}, device_scale_factor=1.65, locale="zh-CN", service_workers="block")
        context.add_init_script(pp.PLATFORM)
        page = context.new_page()
        sizes = {}
        net = context.new_cdp_session(page)
        net.send("Network.enable")
        seen = {}
        net.on("Network.responseReceived", lambda e: seen.__setitem__(e["requestId"], (e["type"], e["response"]["url"], e["response"].get("fromDiskCache"))))
        net.on("Network.loadingFinished", lambda e: sizes.__setitem__(e["requestId"], e["encodedDataLength"]))
        store = {}
        # 先落到同一个地址的小文件上，在这个进程里开采样，再打开碧琪的页面。
        page.goto(smoke.GATEWAY + "favicon.svg", wait_until="commit", timeout=60000)
        sampling = context.new_cdp_session(page)
        sampling.send("Memory.startSampling", {"samplingInterval": 65536})
        page.goto(smoke.GATEWAY + "chat", wait_until="commit", timeout=120000)
        wait_js(page, "() => !!window.__laolaoSidebar && !!document.querySelector('.laolao-mode-switcher')", 180)
        page.wait_for_timeout(25000)
        kinds = collections.Counter()
        images = []
        for key, (kind, url, cached) in seen.items():
            kinds[kind] += sizes.get(key, 0)
            if kind in ("Image", "Media") or re.search(r"\.(png|webp|jpe?g|svg|mp4)", url):
                images.append((sizes.get(key, 0), url.split("18789")[-1][:110]))
        say("NET", json.dumps({k: round(v / MB, 1) for k, v in kinds.items()}), "images", len(images), f"{sum(s for s, _ in images) / MB:.1f} MB")
        for size, url in sorted(images, reverse=True)[:70]:
            say(f"    {size / 1024:7.0f}K  {url}")
        uuid = profile(sampling, "home", dll, store)["uuid"]
        page.goto(smoke.GATEWAY + "chat?session=" + pp.KEY, wait_until="commit", timeout=120000)
        wait_js(page, "() => document.querySelectorAll('.chat-thread .chat-group').length > 4", 90)
        page.wait_for_timeout(20000)
        gc = context.new_cdp_session(page)
        gc.send("HeapProfiler.collectGarbage")
        page.wait_for_timeout(3000)
        profile(sampling, "open-chat", dll, store)
        node = smoke.runtime_dir(exe) / "bin/node.exe"
        log = work / "model.log"
        model = subprocess.Popen([str(node), str(HERE / "fake_model.mjs"), str(mp.MODEL_PORT), str(HERE / "fake_tests.mjs"), "60", "300", "1"], stdout=log.open("w", encoding="utf-8"), stderr=subprocess.STDOUT)
        say("SENT", str(page.evaluate(mp.RPC, ["chat.send", {"sessionKey": pp.KEY, "message": "帮我跑测试", "deliver": False, "idempotencyKey": f"probe-{time.time()}"}]))[:120])
        page.wait_for_timeout(170000)
        gc.send("HeapProfiler.collectGarbage")
        page.wait_for_timeout(2000)
        profile(sampling, "task-3min", dll, store)
        model.kill()
        chromium.close()
        smoke.kill_app(package)
    symbols = work / "sym"
    symbols.mkdir(exist_ok=True)
    pdb = symbol_file(dll.name + ".pdb", uuid, symbols)
    target = dll.parent / (dll.name + ".pdb")
    if not target.exists():
        os.replace(pdb, target)
    symbolizer = next((str(p) for p in [Path(r"C:\Program Files\LLVM\bin\llvm-symbolizer.exe")] if p.exists()), "llvm-symbolizer")
    report(store, dll, symbols, symbolizer)


if __name__ == "__main__":
    main()
