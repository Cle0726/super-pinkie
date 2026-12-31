"""临时量测：直接起后台服务（和碧琪起它的命令、环境一样，只换回收参数），看长任务前后各占多少、是活的还是垃圾。只在 GitHub 测试机上跑。"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import psutil

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mem_probe as mp  # noqa: E402
from mem_probe import MB, say, smoke, wait_js  # noqa: E402
from seed import LONG_KEY, launch, seed  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

HERE = Path(__file__).resolve().parent
ROUNDS, LINES, SECONDS = (int(v) for v in os.environ.get("LOAD", "60,600,1").split(","))


def main():
    folder, work = Path(sys.argv[1]), Path(sys.argv[2]).resolve()
    flags = os.environ["FLAGS"].split()
    label = os.environ["LABEL"]
    exe = smoke.find_exe(str(folder))
    package = exe.parent.resolve()
    env = smoke.profile_env(work / "p")
    node = smoke.runtime_dir(exe) / "bin/node.exe"
    logs = work / "gw"
    logs.mkdir(parents=True)
    _, _, ready = launch(exe, env)
    time.sleep(12)
    smoke.kill_app(package)
    time.sleep(4)
    mp.configure(work / "p", env, window=2_000_000)
    seed(work / "p")
    _, _, ready = launch(exe, env)
    time.sleep(5)
    found = next(p for p in psutil.process_iter(["name", "cmdline"]) if (p.info["name"] or "").lower() == "node.exe" and "gateway" in (p.info["cmdline"] or []))
    command, environment, cwd = found.cmdline(), found.environ(), found.cwd()
    say("CMD", json.dumps([Path(a).name if os.path.isabs(a) else a for a in command]))
    smoke.kill_app(package)
    time.sleep(4)
    entry = next(i for i, a in enumerate(command) if a.endswith("openclaw.mjs"))
    environment["GW_LOG"] = str(logs)
    environment.pop("NODE_OPTIONS", None)
    model_log = open(work / "model.log", "w", encoding="utf-8")
    model = subprocess.Popen([str(node), str(HERE / "fake_model.mjs"), str(mp.MODEL_PORT), str(HERE / "fake_tests.mjs"), str(ROUNDS), str(LINES), str(SECONDS)], stdout=model_log, stderr=subprocess.STDOUT)
    out = open(work / "gateway.log", "w", encoding="utf-8")
    gateway = subprocess.Popen([command[0], *flags, "--expose-gc", f"--import={(HERE / 'gw_hook.mjs').as_uri()}", *command[entry:]], env=environment, cwd=cwd, stdout=out, stderr=subprocess.STDOUT)
    process = psutil.Process(gateway.pid)

    def private():
        return round(process.memory_info().private / MB)

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel="msedge", headless=True)
            page = browser.new_page()
            for _ in range(60):
                try:
                    page.goto(smoke.GATEWAY + "chat", wait_until="commit", timeout=10000)
                    break
                except Exception:
                    time.sleep(1)
            wait_js(page, "() => !!window.__laolaoSidebar && !!document.querySelector('.laolao-mode-switcher')", 180)
            time.sleep(45)
            say("GW2", label, "idle", private())
            key = f"probe-{time.time()}"
            for attempt in range(8):  # 首次打开会自己跳一次页面
                try:
                    say("SENT", str(page.evaluate(mp.RPC, ["chat.send", {"sessionKey": LONG_KEY, "message": "帮我跑测试", "deliver": False, "idempotencyKey": key}]))[:160])
                    break
                except Exception as error:
                    say("RETRY", attempt, page.url, repr(error)[:120])
                    time.sleep(5)
            begun, peak = time.monotonic(), 0
            while time.monotonic() - begun < 600:
                time.sleep(1)
                peak = max(peak, private())
                if f'"done":{ROUNDS},' in (work / "model.log").read_text(encoding="utf-8", errors="replace"):
                    break
            say("GW2", label, "task", round(time.monotonic() - begun), "s peak", peak, "end", private())
            for wait in (15, 30, 60, 120):
                time.sleep(wait if wait == 15 else wait / 2)
                say("GW2", label, f"after{wait}s", private())
            (logs / "gc").touch()
            time.sleep(8)
            say("GW2", label, "afterGC", private())
            time.sleep(20)
            say("GW2", label, "afterGC+20s", private())
            browser.close()
    except Exception as error:
        say("RUNERR", label, repr(error)[:400])
        say((work / "gateway.log").read_text(encoding="utf-8", errors="replace")[-1500:])
    finally:
        gateway.kill()
        model.kill()
    for file in sorted(logs.glob("*.jsonl")):
        rows = [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines()]
        top = max(rows, key=lambda r: r["heapTotal"] + r["external"])
        for i in sorted({0, len(rows) - 1, rows.index(top), *range(0, len(rows), max(1, len(rows) // 14))}):
            r = rows[i]
            say(f"    {label} up={r['up']}s rss={r['rss']} used={r['heapUsed']} total={r['heapTotal']} ext={r['external']} buf={r['buffers']} cpu={r['cpu']}ms gc={r['gc']['n']}/{r['gc']['ms']}ms major={r['gc']['major']}/{r['gc']['majorMs']}ms max={r['gc']['max']} {json.dumps(r['spaces'])}")


if __name__ == "__main__":
    main()
