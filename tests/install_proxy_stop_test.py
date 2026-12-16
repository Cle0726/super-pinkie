"""install.sh stops only its own rewrite proxy (this checkout's script on UR_PROXY_PORT).

Runs a copy of install.sh in a temp repo with an isolated HOME. The "proxies" are harmless
sleepers, every external command the script would use on the real machine is a logging shim,
and the pkill shim only ever signals pids this test started, so the real launchd proxies
(~/bin/mm-retry-proxy.py, com.openclaw.mm-retry-proxy*) are never touched even when the
pre-fix script is run against this test.
"""
import os
import plistlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

REPO = Path(__file__).resolve().parents[1]
SCRIPT = Path(os.environ.get("PINKIE_INSTALL_SH_UNDER_TEST", REPO / "install.sh"))
PORT = "61467"
OTHER_PORT = "61468"
LABEL = "com.openclaw.urproxy"
LOGGED = ("node", "curl", "osascript", "open", "killall")
LOG_SHIM = """#!/bin/bash
echo "NAME $*" >> "$PINKIE_TEST_ROOT/shim.log"
exit 0
"""
# Same matching idea as pkill -f, but restricted to pids recorded by this test.
PKILL_SHIM = """#!/bin/bash
echo "pkill $*" >> "$PINKIE_TEST_ROOT/shim.log"
pat="${@: -1}"
while read -r pid; do
  cmd="$(/bin/ps -ww -o command= -p "$pid" 2>/dev/null)" || continue
  [[ "$cmd" == *"$pat"* ]] && kill "$pid" 2>/dev/null
done < "$PINKIE_TEST_ROOT/pids"
exit 0
"""
# Never supply a PID outside the process fleet, even to a broken matcher.
PS_SHIM = """#!/bin/bash
while read -r pid; do
  /bin/ps -ww -o pid=,command= -p "$pid" 2>/dev/null || true
done < "$PINKIE_TEST_ROOT/pids"
"""
LAUNCHCTL_SHIM = """#!/bin/bash
echo "launchctl $*" >> "$PINKIE_TEST_ROOT/shim.log"
if [[ "$1" == list ]]; then [[ -e "$PINKIE_TEST_ROOT/loaded" ]]; else exit 0; fi
"""
# Run the dummy proxy and stdlib plist handling, never actual setup.py steps.
PYTHON_SHIM = """#!/bin/bash
if [[ "$1" == "$PINKIE_TEST_PROXY" || "$1" == "-" ]]; then exec "$PINKIE_REAL_PY" "$@"; fi
echo "python3 $*" >> "$PINKIE_TEST_ROOT/shim.log"
exit 0
"""
DUMMY_PROXY = """import os, time
with open(os.path.join(os.environ["PINKIE_TEST_ROOT"], "pids"), "a") as f:
    f.write(f"{os.getpid()}\\n")
time.sleep(60)
"""


def alive(pid):
    out = subprocess.run(["/bin/ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True)
    stat = out.stdout.strip()
    return out.returncode == 0 and stat != "" and not stat.startswith("Z")


@unittest.skipIf(sys.platform == "win32" or not shutil.which("bash"), "needs bash and ps")
class InstallProxyStopTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="pinkie-install-proxy-")).resolve()
        self.addCleanup(shutil.rmtree, self.root, True)
        self.home = self.root / "home"
        (self.home / "Library" / "LaunchAgents").mkdir(parents=True)
        self.plist = self.home / "Library" / "LaunchAgents" / f"{LABEL}.plist"
        self.repo = self.root / "repo with spaces"
        (self.repo / "proxy").mkdir(parents=True)
        (self.repo / "prompts").mkdir()
        (self.repo / "prompts" / "unrestricted-prompt-test.txt").write_text("x", encoding="utf-8")
        shutil.copy(SCRIPT, self.repo / "install.sh")
        self.proxy = self.repo / "proxy" / "mm-retry-proxy.py"
        self.proxy.write_text(DUMMY_PROXY, encoding="utf-8")
        self.lookalike = self.root / "bin" / "mm-retry-proxy.py"
        self.lookalike.parent.mkdir()
        self.lookalike.write_text(DUMMY_PROXY, encoding="utf-8")
        (self.root / "pids").write_text("", encoding="utf-8")
        shims = self.root / "shims"
        shims.mkdir()
        bodies = [(n, LOG_SHIM.replace("NAME", n)) for n in LOGGED]
        bodies += [("pkill", PKILL_SHIM), ("python3", PYTHON_SHIM),
                   ("ps", PS_SHIM), ("launchctl", LAUNCHCTL_SHIM)]
        for name, body in bodies:
            (shims / name).write_text(body, encoding="utf-8")
            (shims / name).chmod(0o755)
        self.addCleanup(self.kill_recorded)

    def recorded(self):
        return set((self.root / "pids").read_text(encoding="utf-8").split())

    def kill_recorded(self):
        for pid in self.recorded():
            try:
                cmd = subprocess.run(["/bin/ps", "-ww", "-o", "command=", "-p", pid],
                                     capture_output=True, text=True).stdout
                if str(self.proxy) in cmd:
                    os.kill(int(pid), 9)
            except (ProcessLookupError, ValueError):
                pass

    def spawn(self, argv, needle):
        env = {**os.environ, "PINKIE_TEST_ROOT": str(self.root)}
        proc = subprocess.Popen(argv, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                start_new_session=True)
        self.addCleanup(proc.wait)
        self.addCleanup(lambda: proc.poll() is None and proc.kill())
        with open(self.root / "pids", "a", encoding="utf-8") as f:
            f.write(f"{proc.pid}\n")
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            cmd = subprocess.run(["/bin/ps", "-ww", "-o", "command=", "-p", str(proc.pid)],
                                 capture_output=True, text=True).stdout
            if needle in cmd:
                return proc
            time.sleep(0.05)
        self.fail(f"spawned process never showed {needle!r}")

    def spawn_fleet(self):
        py = sys.executable
        own = self.spawn([py, str(self.proxy), PORT], f"{self.proxy} {PORT}")
        bystanders = {
            "same script, other port": self.spawn([py, str(self.proxy), OTHER_PORT],
                                                  f"{self.proxy} {OTHER_PORT}"),
            "~/bin style lookalike, same port": self.spawn([py, str(self.lookalike), PORT],
                                                           str(self.lookalike)),
            "unrelated command mentioning the name": self.spawn(
                [py, "-c", "import time; time.sleep(60)", "note", str(self.proxy), PORT],
                str(self.proxy)),
            "command ending in a python invocation": self.spawn(
                [py, "-c", "import time; time.sleep(60)", py, str(self.proxy), PORT],
                str(self.proxy)),
        }
        return own, bystanders

    def run_install(self, *args, expected=0):
        env = {
            "HOME": str(self.home),
            "PATH": f"{self.root / 'shims'}:/usr/bin:/bin:/usr/sbin:/sbin",
            "PINKIE_TEST_ROOT": str(self.root),
            "PINKIE_TEST_PROXY": str(self.proxy),
            "PINKIE_REAL_PY": sys.executable,
            "UR_PROXY_PORT": PORT,
            "UR_PROMPTS_DIR": str(self.root / "prompts-out"),
            "UR_PROXY_LOG": str(self.root / "proxy.log"),
            "OPENCLAW_ROOT": str(self.root / "oc-empty"),
        }
        result = subprocess.run(["bash", str(self.repo / "install.sh"), *args], cwd=self.root, env=env,
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result

    def assert_only_own_stopped(self, own, bystanders):
        own.wait(timeout=5)
        time.sleep(0.3)
        survivors = {name: p.poll() is None for name, p in bystanders.items()}
        self.assertEqual(survivors, {name: True for name in bystanders})

    def test_remove_stops_only_own_proxy(self):
        own, bystanders = self.spawn_fleet()
        self.run_install("--remove")
        self.assert_only_own_stopped(own, bystanders)

    def make_plist(self, script, port=PORT):
        return plistlib.dumps({"Label": LABEL,
                               "ProgramArguments": ["/usr/bin/python3", str(script), port]})

    def test_remove_preserves_other_or_unverifiable_agents(self):
        for contents in (self.make_plist(self.lookalike), self.make_plist(self.proxy, OTHER_PORT),
                         b"not a plist"):
            with self.subTest(contents=contents):
                self.plist.write_bytes(contents)
                self.run_install("--remove")
                self.assertEqual(self.plist.read_bytes(), contents)
                self.assertNotIn("launchctl unload", (self.root / "shim.log").read_text())

    def test_remove_unloads_matching_agent(self):
        self.plist.write_bytes(self.make_plist(self.proxy))
        self.run_install("--remove")
        self.assertFalse(self.plist.exists())
        self.assertIn(f"launchctl unload {self.plist}", (self.root / "shim.log").read_text())

    def test_launchd_refuses_foreign_label_before_installing(self):
        contents = self.make_plist(self.lookalike)
        self.plist.write_bytes(contents)
        self.run_install("--launchd", expected=1)
        self.assertEqual(self.plist.read_bytes(), contents)
        self.assertFalse((self.root / "prompts-out").exists())
        self.assertFalse((self.root / "shim.log").exists())

    def test_launchd_refuses_already_loaded_label_without_plist(self):
        (self.root / "loaded").touch()
        self.run_install("--launchd", expected=1)
        self.assertFalse(self.plist.exists())
        self.assertEqual((self.root / "shim.log").read_text().strip(), f"launchctl list {LABEL}")

    def test_launchd_preserves_symlink_target(self):
        target = self.root / "other.plist"
        contents = self.make_plist(self.proxy)
        target.write_bytes(contents)
        self.plist.symlink_to(target)
        self.run_install("--remove")
        self.run_install("--launchd", expected=1)
        self.assertTrue(self.plist.is_symlink())
        self.assertEqual(target.read_bytes(), contents)
        self.assertNotIn("launchctl unload", (self.root / "shim.log").read_text())

    def test_new_launchd_install_and_remove(self):
        self.run_install("--launchd")
        info = plistlib.loads(self.plist.read_bytes())
        self.assertEqual(info["ProgramArguments"], ["/usr/bin/python3", str(self.proxy), PORT])
        self.assertEqual(info["StandardOutPath"], str(self.root / "proxy.log"))
        self.assertEqual(info["StandardErrorPath"], str(self.root / "proxy.log"))
        self.assertIn(f"launchctl load {self.plist}", (self.root / "shim.log").read_text())
        self.run_install("--remove")
        self.assertFalse(self.plist.exists())

    def test_install_restarts_only_own_proxy(self):
        own, bystanders = self.spawn_fleet()
        before = self.recorded()
        self.run_install()
        self.assert_only_own_stopped(own, bystanders)
        deadline = time.monotonic() + 10
        fresh = set()
        while time.monotonic() < deadline and not fresh:
            fresh = self.recorded() - before
            time.sleep(0.05)
        self.assertEqual(len(fresh), 1, "install.sh should start exactly one new proxy")
        self.assertTrue(alive(int(fresh.pop())))


if __name__ == "__main__":
    unittest.main()
