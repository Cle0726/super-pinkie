"""临时量测：后台服务（node）内存冲到 1G 是活的还是垃圾，换几种回收参数各差多少。只在 GitHub 测试机上跑。"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mem_probe as mp  # noqa: E402
from mem_probe import say, smoke, wait_js  # noqa: E402
from seed import LONG_KEY, app_page, launch, seed  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

HERE = Path(__file__).resolve().parent
ROUNDS, LINES, SECONDS = (int(v) for v in os.environ.get("LOAD", "20,3000,4").split(","))


def main():
    label, folder, work = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]).resolve()
    extra = os.environ.get("EXTRA", "").strip()
    label = f"{label} [{extra or 'default'}]"
    exe = smoke.find_exe(str(folder))
    package = exe.parent.resolve()
    profile = work / "p"
    env = smoke.profile_env(profile)
    node = smoke.runtime_dir(exe) / "bin/node.exe"
    logs = work / "gw"
    logs.mkdir(parents=True)
    with sync_playwright() as playwright:
        _, _, ready = launch(exe, env)
        time.sleep(15)
        smoke.kill_app(package)
        time.sleep(5)
        mp.configure(profile, env, window=2_000_000)
        seed(profile)
        model_log = open(work / "model.log", "w", encoding="utf-8")
        model = subprocess.Popen([str(node), str(HERE / "fake_model.mjs"), str(mp.MODEL_PORT), str(HERE / "fake_tests.mjs"), str(ROUNDS), str(LINES), str(SECONDS)], stdout=model_log, stderr=subprocess.STDOUT)
        env["GW_LOG"] = str(logs)
        env["NODE_OPTIONS"] = f"--import={(HERE / 'gw_hook.mjs').as_uri()} {extra}".strip()
        process, _, ready = launch(exe, env)
        say("READY", label, ready)
        sampler = mp.Sampler(process.pid, package, profile)
        sampler.start()
        try:
            browser, page = app_page(playwright, env)
            wait_js(page, "() => !!window.__laolaoSidebar && !!document.querySelector('.laolao-mode-switcher')", 180)
            time.sleep(40)
            mp.clear_dialogs(page)
            sampler.phase = "idle"
            time.sleep(12)
            sampler.phase = "tests"
            begun = time.monotonic()
            page.evaluate(mp.RPC, ["chat.send", {"sessionKey": LONG_KEY, "message": "帮我跑测试", "deliver": False, "idempotencyKey": f"probe-{time.time()}"}])
            while time.monotonic() - begun < 420:
                time.sleep(2)
                if f'"done":{ROUNDS},' in (work / "model.log").read_text(encoding="utf-8", errors="replace"):
                    break
            say("TASK", label, round(time.monotonic() - begun, 1), "s")
            sampler.phase = "after"
            time.sleep(40)
        except Exception as error:
            say("RUNERR", label, repr(error)[:400])
        finally:
            sampler.stop.set()
            smoke.kill_app(package)
            model.kill()
        for phase in ("start", "idle", "tests", "after"):
            rows = [r for r in sampler.rows if r["phase"] == phase]
            for role in ("node gateway", "node desktop-node"):
                values = [sum(v[1] for v in r["procs"].values() if v[0] == role) for r in rows]
                if values:
                    say("GW", json.dumps({"v": label, "phase": phase, "role": role, "peak": round(max(values)), "last": round(values[-1]), "avg": round(sum(values) / len(values))}))
        for file in sorted(logs.glob("*.jsonl")):
            rows = [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines()]
            if len(rows) < 5:
                continue
            say("SELF", label, file.name, "rows", len(rows))
            top = max(rows, key=lambda r: r["rss"])
            keep = sorted({0, len(rows) - 1, rows.index(top), *range(0, len(rows), max(1, len(rows) // 16))})
            for i in keep:
                r = rows[i]
                say(f"    up={r['up']}s rss={r['rss']} used={r['heapUsed']} total={r['heapTotal']} ext={r['external']} buf={r['buffers']} cpu={r['cpu']}ms gc={r['gc']['n']}/{r['gc']['ms']}ms major={r['gc']['major']}/{r['gc']['majorMs']}ms max={r['gc']['max']} {'<-- peak ' if r is top else ''}{json.dumps(r['spaces'])}")


if __name__ == "__main__":
    main()
