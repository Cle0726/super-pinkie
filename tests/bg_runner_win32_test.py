"""Unit and live Win32 isolation tests for tools/pinkie-toolbox/bg-runner.py."""

from __future__ import annotations

import importlib.util
import json
import os
import socket
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNNER = ROOT / "tools" / "pinkie-toolbox" / "bg-runner.py"


def _load_runner():
    spec = importlib.util.spec_from_file_location("pinkie_bg_runner", RUNNER)
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _write_fake_cdp_script(directory: Path) -> Path:
    script = directory / "fake_cdp_app.py"
    script.write_text(
        textwrap.dedent(
            """\
            import http.server, json, os, socketserver, subprocess, sys, time
            port = int(sys.argv[1])
            pid_file = sys.argv[2]
            grandchild = subprocess.Popen(
                [sys.executable, "-c", "import time; time.sleep(120)"],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            with open(pid_file, "w", encoding="utf-8") as fh:
                json.dump({"appPid": os.getpid(), "grandchildPid": grandchild.pid}, fh)

            class Handler(http.server.BaseHTTPRequestHandler):
                def do_GET(self):
                    if self.path == "/json/version":
                        body = json.dumps({"Browser": "FakeCDP/1.0", "pid": os.getpid()}).encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", str(len(body)))
                        self.end_headers()
                        self.wfile.write(body)
                        return
                    self.send_response(404)
                    self.end_headers()
                def log_message(self, *_args):
                    pass

            class Server(socketserver.TCPServer):
                allow_reuse_address = True

            with Server(("127.0.0.1", port), Handler) as srv:
                srv.serve_forever(poll_interval=0.1)
            """
        ),
        encoding="utf-8",
    )
    return script


class BgRunnerUnitTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = _load_runner()

    def test_validation_guards(self):
        self.assertEqual(self.mod.validate_session_name("doubao"), "doubao")
        self.assertEqual(self.mod.validate_session_name("gen-chrome_1.0"), "gen-chrome_1.0")
        for bad in ("", "../escape", "a/b", "a\\b", "bad name", "x" * 65):
            with self.assertRaises(ValueError):
                self.mod.validate_session_name(bad)

        self.assertIsNone(self.mod.validate_port(None))
        self.assertIsNone(self.mod.validate_port(0))
        self.assertEqual(self.mod.validate_port(9225), 9225)
        for bad_port in (-1, 65536, 99999):
            with self.assertRaises(ValueError):
                self.mod.validate_port(bad_port)

        self.assertEqual(self.mod.validate_ready_path("/json/version"), "/json/version")
        with self.assertRaises(ValueError):
            self.mod.validate_ready_path("json/version")

        normalized = self.mod.normalize_argv([
            "session", "start", "--name", "doubao",
            "--app-arg", "--remote-debugging-port=9225",
            "--app-arg", "-e",
            "--", "--not-touched",
        ])
        self.assertIn("--app-arg=--remote-debugging-port=9225", normalized)
        self.assertIn("--app-arg=-e", normalized)
        self.assertEqual(normalized[-2:], ["--", "--not-touched"])

    def test_run_propagates_output_and_exit_code(self):
        res = subprocess.run(
            [sys.executable, str(RUNNER), "run", "--", sys.executable, "-c", "import os; print('OK:' + os.environ.get('PINKIE_BG_HIDDEN',''))"],
            capture_output=True, text=True, timeout=20,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("OK:1", res.stdout)

        res_fail = subprocess.run(
            [sys.executable, str(RUNNER), "run", "--", sys.executable, "-c", "import sys; sys.exit(7)"],
            capture_output=True, text=True, timeout=20,
        )
        self.assertEqual(res_fail.returncode, 7)

    def test_run_timeout_kills_child_and_grandchild_tree(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-bg-tree-") as tmp:
            pid_file = Path(tmp) / "pids.json"
            spawner = Path(tmp) / "spawner.py"
            spawner.write_text(
                textwrap.dedent(
                    """\
                    import json, os, subprocess, sys, time
                    gc = subprocess.Popen(
                        [sys.executable, "-c", "import time; time.sleep(120)"],
                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    )
                    with open(sys.argv[1], "w", encoding="utf-8") as fh:
                        json.dump({"childPid": os.getpid(), "grandchildPid": gc.pid}, fh)
                    time.sleep(120)
                    """
                ),
                encoding="utf-8",
            )
            res = subprocess.run(
                [sys.executable, str(RUNNER), "run", "--timeout", "1.5", "--", sys.executable, str(spawner), str(pid_file)],
                capture_output=True, text=True, timeout=20,
            )
            self.assertEqual(res.returncode, 124, res.stderr)
            self.assertTrue(pid_file.exists(), "spawner should have recorded child and grandchild PIDs")
            pids = json.loads(pid_file.read_text(encoding="utf-8"))
            deadline = time.monotonic() + 4.0
            while time.monotonic() < deadline and (
                self.mod.pid_alive(pids["childPid"]) or self.mod.pid_alive(pids["grandchildPid"])
            ):
                time.sleep(0.1)
            self.assertFalse(self.mod.pid_alive(pids["childPid"]), "child process must be terminated")
            self.assertFalse(self.mod.pid_alive(pids["grandchildPid"]), "grandchild process must be terminated by job/pgroup")

    def test_cdp_exec_launches_hidden_app_runs_worker_and_cleans_up_tree(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-bg-cdp-") as tmp:
            tmp_dir = Path(tmp)
            fake_app = _write_fake_cdp_script(tmp_dir)
            pid_file = tmp_dir / "app_pids.json"
            port = _free_port()
            worker = tmp_dir / "worker.py"
            worker.write_text(
                textwrap.dedent(
                    """\
                    import json, os, sys, urllib.request
                    port = os.environ["PINKIE_BG_PORT"]
                    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                    with opener.open(f"http://127.0.0.1:{port}/json/version", timeout=3) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                    print(json.dumps({"browser": data["Browser"], "hidden": os.environ.get("PINKIE_BG_HIDDEN")}))
                    """
                ),
                encoding="utf-8",
            )
            res = subprocess.run(
                [
                    sys.executable, str(RUNNER), "cdp-exec",
                    "--app", sys.executable,
                    "--app-arg", str(fake_app),
                    "--app-arg", str(port),
                    "--app-arg", str(pid_file),
                    "--port", str(port),
                    "--startup-timeout", "15",
                    "--",
                    sys.executable, str(worker),
                ],
                capture_output=True, text=True, timeout=30,
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            out = json.loads(res.stdout.strip().splitlines()[-1])
            self.assertEqual(out["browser"], "FakeCDP/1.0")
            self.assertEqual(out["hidden"], "1")

            pids = json.loads(pid_file.read_text(encoding="utf-8"))
            deadline = time.monotonic() + 4.0
            while time.monotonic() < deadline and (
                self.mod.pid_alive(pids["appPid"]) or self.mod.pid_alive(pids["grandchildPid"])
            ):
                time.sleep(0.1)
            self.assertFalse(self.mod.pid_alive(pids["appPid"]), "managed CDP app must exit after worker completes")
            self.assertFalse(self.mod.pid_alive(pids["grandchildPid"]), "managed CDP app grandchild must also be killed")

    def test_cdp_exec_reuse_keeps_existing_server_alive(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-bg-reuse-") as tmp:
            tmp_dir = Path(tmp)
            fake_app = _write_fake_cdp_script(tmp_dir)
            pid_file = tmp_dir / "existing_pids.json"
            port = _free_port()
            existing = subprocess.Popen(
                [sys.executable, str(fake_app), str(port), str(pid_file)],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            try:
                deadline = time.monotonic() + 10.0
                while time.monotonic() < deadline and not self.mod.probe_http_ready(port):
                    time.sleep(0.1)
                self.assertTrue(self.mod.probe_http_ready(port))
                res = subprocess.run(
                    [
                        sys.executable, str(RUNNER), "cdp-exec",
                        "--port", str(port),
                        "--reuse",
                        "--",
                        sys.executable, "-c", "import os; print('REUSED:' + os.environ['PINKIE_BG_PORT'])",
                    ],
                    capture_output=True, text=True, timeout=20,
                )
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertIn(f"REUSED:{port}", res.stdout)
                self.assertIsNone(existing.poll(), "--reuse must not terminate an already-running server")
                self.assertTrue(self.mod.probe_http_ready(port))
            finally:
                if pid_file.exists():
                    pids = json.loads(pid_file.read_text(encoding="utf-8"))
                    self.mod.terminate_pid(pids.get("grandchildPid", 0))
                existing.terminate()
                try:
                    existing.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    existing.kill()

    def test_session_start_status_reuse_and_stop(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-bg-sess-") as tmp:
            tmp_dir = Path(tmp)
            state_dir = tmp_dir / "state"
            fake_app = _write_fake_cdp_script(tmp_dir)
            pid_file = tmp_dir / "sess_pids.json"
            port = _free_port()
            start_cmd = [
                sys.executable, str(RUNNER), "session", "start",
                "--name", "test-cdp",
                "--state-dir", str(state_dir),
                "--app", sys.executable,
                "--app-arg", str(fake_app),
                "--app-arg", str(port),
                "--app-arg", str(pid_file),
                "--port", str(port),
                "--desktop",
                "--idle-timeout", "60",
                "--startup-timeout", "15",
            ]
            try:
                s1 = subprocess.run(start_cmd, capture_output=True, text=True, timeout=30)
                self.assertEqual(s1.returncode, 0, s1.stdout + s1.stderr)
                j1 = json.loads(s1.stdout.strip().splitlines()[-1])
                self.assertTrue(j1["ok"])
                self.assertFalse(j1["reused"])
                self.assertTrue(j1["hidden"])
                if os.name == "nt":
                    self.assertEqual(j1["isolation"], "hidden-desktop")
                    self.assertTrue(str(j1["desktop"]).startswith("PinkieBg_"))

                s2 = subprocess.run(start_cmd, capture_output=True, text=True, timeout=20)
                self.assertEqual(s2.returncode, 0, s2.stdout + s2.stderr)
                j2 = json.loads(s2.stdout.strip().splitlines()[-1])
                self.assertTrue(j2["ok"])
                self.assertTrue(j2["reused"])

                st = subprocess.run(
                    [sys.executable, str(RUNNER), "session", "status", "--name", "test-cdp", "--state-dir", str(state_dir)],
                    capture_output=True, text=True, timeout=15,
                )
                self.assertEqual(st.returncode, 0, st.stderr)
                jst = json.loads(st.stdout.strip().splitlines()[-1])
                self.assertTrue(jst["running"])
                self.assertTrue(jst["portReady"])
            finally:
                stop = subprocess.run(
                    [sys.executable, str(RUNNER), "session", "stop", "--name", "test-cdp", "--state-dir", str(state_dir)],
                    capture_output=True, text=True, timeout=20,
                )
                self.assertEqual(stop.returncode, 0, stop.stdout + stop.stderr)

            pids = json.loads(pid_file.read_text(encoding="utf-8"))
            deadline = time.monotonic() + 4.0
            while time.monotonic() < deadline and (
                self.mod.pid_alive(pids["appPid"]) or self.mod.pid_alive(pids["grandchildPid"])
            ):
                time.sleep(0.1)
            self.assertFalse(self.mod.pid_alive(pids["appPid"]), "session stop must kill app process")
            self.assertFalse(self.mod.pid_alive(pids["grandchildPid"]), "session stop must kill app grandchild process")
            self.assertFalse(self.mod.probe_http_ready(port, timeout=0.5))

    @unittest.skipUnless(os.name == "nt", "Win32 CreateDesktopW verification is Windows-only")
    def test_windows_hidden_desktop_isolates_child_off_default_desktop(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-bg-desk-") as tmp:
            meta_file = Path(tmp) / "meta.json"
            probe_code = (
                "import ctypes, json, os; "
                "u32 = ctypes.WinDLL('user32'); k32 = ctypes.WinDLL('kernel32'); "
                "h = u32.GetThreadDesktop(k32.GetCurrentThreadId()); "
                "buf = ctypes.create_unicode_buffer(256); need = ctypes.c_uint32(); "
                "u32.GetUserObjectInformationW(h, 2, buf, ctypes.sizeof(buf), ctypes.byref(need)); "
                "print(json.dumps({'desktop': buf.value, 'hidden': os.environ.get('PINKIE_BG_HIDDEN'), 'bgDesktop': os.environ.get('PINKIE_BG_DESKTOP')}))"
            )
            res = subprocess.run(
                [sys.executable, str(RUNNER), "run", "--desktop", "--meta-file", str(meta_file), "--", sys.executable, "-c", probe_code],
                capture_output=True, text=True, timeout=20,
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            observed = json.loads(res.stdout.strip().splitlines()[-1])
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            self.assertEqual(meta["isolation"], "hidden-desktop")
            self.assertTrue(meta["jobBound"])
            self.assertTrue(observed["desktop"].startswith("PinkieBg_"), f"expected hidden desktop, got {observed}")
            self.assertEqual(observed["desktop"], meta["desktop"])
            self.assertNotEqual(observed["desktop"].lower(), "default")
            self.assertEqual(observed["hidden"], "1")
            self.assertEqual(observed["bgDesktop"], "1")

    def test_write_json_atomic_retries_transient_permission_error(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-bg-atomic-") as tmp:
            target = Path(tmp) / "state.json"
            real_replace = os.replace
            calls = []

            def flaky_replace(src, dst):
                calls.append((src, dst))
                if len(calls) < 4:
                    raise PermissionError(13, "Access is denied", src)
                return real_replace(src, dst)

            orig_sleep = self.mod.time.sleep
            self.mod.os.replace = flaky_replace
            self.mod.time.sleep = lambda _s: None
            try:
                self.mod.write_json_atomic(target, {"ok": True, "step": 4})
            finally:
                self.mod.os.replace = real_replace
                self.mod.time.sleep = orig_sleep

            self.assertEqual(len(calls), 4)
            self.assertEqual(json.loads(target.read_text(encoding="utf-8")), {"ok": True, "step": 4})
            self.assertEqual(list(Path(tmp).glob("*.tmp")), [])


if __name__ == "__main__":
    unittest.main()
