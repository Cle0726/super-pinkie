"""临时量测：同一个装好的碧琪只换界面文件，看开机把五个模式的图全装进去要多少内存、第一次切模式慢不慢。只在 GitHub 测试机上跑。
用法：python art_probe.py <标签> <解压目录> <工作目录>（UI_DIR 指向新编的界面）
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import psutil

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mem_probe as mp  # noqa: E402
import page_probe as pp  # noqa: E402
from mem_probe import say, smoke, wait_js  # noqa: E402
from seed import app_page, launch  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

# 从点下去算：什么时候盖住整个画面（转场的遮罩出现并画出第一帧）、什么时候整个切完。
SWITCH = r"""async ([id, hover]) => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const button = document.querySelector('.laolao-mode-switcher button') || document.querySelector('.laolao-mode-switcher');
  button.click(); await wait(500);
  const options = [...document.querySelectorAll('.laolao-mode-menu__option')];
  const option = options.find(o => Object.values(o.dataset).includes(id) || o.getAttribute('value') === id);
  if (!option) return {error: 'no option', seen: options.map(o => JSON.stringify(o.dataset))};
  if (hover >= 0) { option.dispatchEvent(new PointerEvent('pointerenter', {bubbles: false})); await wait(hover); }
  const from = performance.now(); let shown = null, frames = 0, worst = 0, last = from;
  option.click();
  while (performance.now() - from < 20000) {
    await new Promise(r => requestAnimationFrame(r));
    const now = performance.now(); worst = Math.max(worst, now - last); last = now; frames += 1;
    const cover = document.querySelector('.laolao-mode-transition');
    if (cover && shown === null && cover.querySelector('canvas')) shown = now - from;
    if (shown !== null && !cover) return {shown: Math.round(shown), done: Math.round(now - from), worst: Math.round(worst), frames, mode: document.documentElement.dataset.laolaoMode};
  }
  return {shown, timeout: true, mode: document.documentElement.dataset.laolaoMode};
}"""


def main():
    label, folder, work = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]).resolve()
    exe = smoke.find_exe(str(folder))
    package = exe.parent.resolve()
    profile = work / "p"
    env = smoke.profile_env(profile)
    with sync_playwright() as playwright:
        launch(exe, env)
        try:
            browser, page = app_page(playwright, env)
            wait_js(page, "() => !!document.querySelector('.laolao-mode-switcher')", 180)
            time.sleep(6)
            mp.clear_dialogs(page)
            browser.close()
        except Exception as error:
            say("FIRSTERR", repr(error)[:200])
        smoke.kill_app(package)
        time.sleep(4)
        mp.configure(profile, env)
        process, _, _ = launch(exe, env)
        try:
            app_browser, _ = app_page(playwright, env)
            app_browser.close()
            import win32gui
            for handle in smoke.app_windows(process.pid):
                win32gui.ShowWindow(handle, 6)
        except Exception as error:
            say("MINERR", repr(error)[:200])
        for old in psutil.process_iter(["name"]):
            if (old.info["name"] or "").lower() == "msedge.exe":
                try:
                    old.kill()
                except psutil.Error:
                    pass
        edge = subprocess.Popen([pp.EDGE, "--remote-debugging-port=9333", f"--user-data-dir={work / 'edge'}", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
                                 "--disable-background-networking", "--disable-sync", "--window-size=1020,740", "--window-position=0,0", *pp.GPU, "about:blank"])
        time.sleep(5)
        browser = playwright.chromium.connect_over_cdp("http://127.0.0.1:9333", timeout=30000)
        page = browser.contexts[0].pages[0]
        view = pp.Page(page, label)
        view.cdp.send("Emulation.setDeviceMetricsOverride", {"width": 1265, "height": 763, "deviceScaleFactor": 1.65, "mobile": False})
        view.cdp.send("Page.enable")
        view.cdp.send("Page.addScriptToEvaluateOnNewDocument", {"source": pp.PLATFORM})
        view.cdp.send("Network.enable")
        view.cdp.send("Network.setBypassServiceWorker", {"bypass": True})
        pp.serve_ui(page, os.environ["UI_DIR"])
        sampler = pp.EdgeSampler(process.pid, package, profile)

        def brief(phase):
            sampler.once()
            say("ART", json.dumps({"v": label, "phase": phase, **sampler.brief()}))

        try:
            page.goto(smoke.GATEWAY + "chat", wait_until="commit", timeout=120000)
            wait_js(page, "() => !!window.__laolaoSidebar && !!document.querySelector('.laolao-mode-switcher')", 180)
            time.sleep(12)
            mp.clear_dialogs(page)
            time.sleep(35)
            brief("home")
            mp.memory_dump(browser, sampler, label, "home")
            view.shot("home")
            for index, (mode, hover) in enumerate((("project", 300), ("thinking", -1), ("learning", 120), ("unrestricted", 300), ("chat", 300), ("project", 300))):
                say("SWITCH", label, index, mode, f"hover={hover}", json.dumps(page.evaluate(SWITCH, [mode, hover]), ensure_ascii=False))
                page.wait_for_timeout(4000)
                mp.clear_dialogs(page)
            brief("switched-6")
            view.shot("switched")
            page.wait_for_timeout(75000)
            view.cdp.send("HeapProfiler.collectGarbage")
            page.wait_for_timeout(5000)
            brief("rested-80s")
            mp.memory_dump(browser, sampler, label, "rested")
        except Exception as error:
            say("RUNERR", label, repr(error)[:600])
            view.shot("error")
        finally:
            edge.kill()
            smoke.kill_app(package)


if __name__ == "__main__":
    main()
