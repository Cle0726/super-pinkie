"""Safety and state checks for the disposable real one-file replacer probe."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/k5-candidate-migration"))
import windows_onefile_migration as probe  # noqa: E402


class OneFileMigrationTests(unittest.TestCase):
    def test_rejects_non_actions_even_when_a_path_looks_isolated(self):
        with tempfile.TemporaryDirectory() as directory:
            with mock.patch.dict("os.environ", {"GITHUB_ACTIONS": "false", "RUNNER_TEMP": directory}):
                with self.assertRaisesRegex(RuntimeError, "disposable"):
                    probe.controlled_roots(Path(directory) / "case", Path(directory) / "case/app.exe")

    def test_movie_probe_rejects_offscreen_wrong_center_no_drag_and_late_snap_back(self):
        import windows_startup_probe as startup
        rect = (-1600, 120, -320, 920)
        work = (-1920, 0, 0, 1040)
        moved = (-1552, 148, -272, 948)
        startup.check_center(work, rect)
        startup.check_drag(rect, moved, moved, 48, 28)
        for bad in ((100, 120, 1380, 920), moved):
            with self.assertRaises(RuntimeError):
                startup.check_center(work, bad)
        for after, handoff in ((rect, rect), (moved, rect)):
            with self.assertRaises(RuntimeError):
                startup.check_drag(rect, after, handoff, 48, 28)

    def test_native_endpoint_is_configured_for_the_packaged_launcher(self):
        from app.windows_desktop import smoke_debug_port
        env = {}
        endpoint = probe.configure_webview(env)
        port = smoke_debug_port(env)
        self.assertIsNotNone(port)
        self.assertEqual(endpoint, f"http://127.0.0.1:{port}")
        self.assertEqual(env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"], f"--remote-debugging-port={port}")

    def test_readouts_wait_for_connection_and_home_navigation_not_just_an_empty_shell(self):
        program = """
        const assert = require('node:assert/strict');
        const shell = {gatewayConnected: false};
        const home = {active: true, draft: {state: 'pending'}};
        global.window = {__laolaoSidebar: {gwRequest(){}}, __laolaoStartupHome: {status: () => home}};
        global.document = {getElementById: () => null, querySelector: key => ({
            'openclaw-app-shell': shell, '.laolao-mode-switcher': {}
        })[key]};
        const ready = """ + probe.NATIVE_UI_READY + """;
        assert.equal(ready(), false);
        const diagnostic = """ + probe.NATIVE_UI_DIAGNOSTIC + """;
        assert.equal(diagnostic().draft, 'pending');
        assert.equal(diagnostic().connected, false);
        shell.gatewayConnected = true;
        assert.equal(ready(), false);
        home.draft = null;
        assert.equal(ready(), false);
        home.draft = {state:'ready'};
        assert.equal(ready(), true);
        assert.equal(diagnostic().draft, 'ready');
        assert.equal(diagnostic().connected, true);
        home.draft = {state:'failed'};
        assert.equal(ready(), true);
        assert.equal(diagnostic().draft, 'failed');
        home.draft = {state:'ready'};
        shell.gatewayConnected = false;
        assert.equal(ready(), false);
        shell.context = {gateway: {snapshot: {phase:'connected'}}};
        assert.equal(ready(), true);
        """
        subprocess.run(["node", "-e", program], check=True, timeout=20)
        self.assertEqual(probe.rpc_error_category(RuntimeError("gateway timeout: private-value")),
                         "gateway timeout")
        self.assertEqual(probe.rpc_error_category(RuntimeError("private-value")), "other")

    def test_prepare_profile_seeds_reusable_home_draft_alongside_fixture_session(self):
        with tempfile.TemporaryDirectory() as directory:
            profile = probe.native.prepare_profile(Path(directory) / "profile")
            sessions = json.loads((profile.cfg / "agents/main/sessions/sessions.json").read_text(encoding="utf-8"))
            self.assertIn(probe.fixture.KEY, sessions)
            blanks = [k for k, v in sessions.items()
                      if k.startswith("agent:main:dashboard:") and v.get("label") == "新会话"]
            self.assertEqual(len(blanks), 1)

    def test_movie_wait_dispatches_navigation_events_after_blank_webview(self):
        import windows_startup_probe as startup
        page = SimpleNamespace(url="about:blank", evaluate=mock.Mock(side_effect=["blank", "loading", "movie"]))
        context = SimpleNamespace(pages=[page])
        browser = SimpleNamespace(contexts=[context], is_connected=lambda: True)
        playwright = SimpleNamespace(chromium=SimpleNamespace(connect_over_cdp=lambda *a, **kw: browser))
        process = SimpleNamespace(poll=mock.Mock(side_effect=[None, None, None, 1, 1]))
        result = {}
        with mock.patch.object(startup.time, "sleep"):
            self.assertIs(startup.find_movie(playwright, "isolated", process, result), page)
        self.assertEqual(result["pages"], ["blank", "loading", "movie"])

    def test_index_snapshot_separates_reformatting_new_sessions_and_changed_history(self):
        with tempfile.TemporaryDirectory() as folder:
            profile = SimpleNamespace(cfg=Path(folder))
            path = profile.cfg / "agents/main/sessions/sessions.json"
            path.parent.mkdir(parents=True)
            record = {probe.fixture.KEY: {"sessionId": "private-id", "updatedAt": 10}}
            report = {}
            def sample(label, **kwargs):
                path.write_text(json.dumps(record, **kwargs), encoding="utf-8")
                probe.index_snapshot(profile, report, label)
                return report["index"][label]
            seed = sample("seed")
            changed = sample("format", indent=2)
            self.assertTrue(changed["same_contents"])
            self.assertNotEqual(changed["sha256"], seed["sha256"])
            record["agent:main:main"] = {"sessionId": "private-new-id"}
            added = sample("old-read")
            self.assertTrue(added["old_history_same"])
            self.assertTrue(added["default"] and added["fixture_unchanged"])
            self.assertFalse(added["same_contents"])
            record[probe.fixture.KEY]["updatedAt"] = 20
            self.assertEqual(sample("changed")["fixture_fields_changed"], ["updatedAt"])
            self.assertFalse(report["index"]["changed"]["old_history_same"])
            self.assertNotIn("private", json.dumps(report))

    def test_short_readiness_failure_cannot_be_hidden_by_later_recovery(self):
        report = {}
        timeout = {"ready": False, "type": "TimeoutError"}
        with mock.patch.object(probe.native, "digest", return_value="same"), \
                mock.patch.object(probe, "find_target_processes", return_value=[1]), \
                mock.patch.object(probe, "resource_snapshot", return_value={"count": 1}), \
                mock.patch.object(probe.native, "health_sample", side_effect=[timeout] + [{"ready": True}] * 3):
            with self.assertRaisesRegex(RuntimeError, "not healthy"):
                probe.read_phase(None, None, None, "restored", None, None, "same", "upstream", report)
        state = report["native"]["restored"]
        self.assertEqual(state["initial_health"], timeout)
        self.assertTrue(all(item["ready"] for item in state["after_failure"]))
        self.assertGreaterEqual(state["initial_health_seconds"], 0)
        self.assertIn("resources_before", state)
        self.assertIn("resources_after", state)

    def test_process_selection_is_exact_not_a_name_wide_kill(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target, other = root / "case/app.exe", root / "other/app.exe"
            target.parent.mkdir()
            other.parent.mkdir()
            target.write_bytes(b"a")
            other.write_bytes(b"b")
            fake = SimpleNamespace(
                Error=RuntimeError,
                process_iter=lambda fields: [
                    SimpleNamespace(pid=1, info={"pid": 1, "exe": str(target)}),
                    SimpleNamespace(pid=2, info={"pid": 2, "exe": str(other)}),
                    SimpleNamespace(pid=3, info={"pid": 3, "exe": None}),
                ],
            )
            with mock.patch.dict(sys.modules, {"psutil": fake}):
                self.assertEqual(probe.find_target_processes(target), [1])

    def test_wait_requires_process_gateway_and_exact_exe_hash(self):
        with tempfile.TemporaryDirectory() as directory:
            exe = Path(directory) / "app.exe"
            exe.write_bytes(b"fixture")
            with mock.patch.object(probe, "find_target_processes", return_value=[111]), \
                 mock.patch.object(probe.native, "ready", side_effect=[False, True]), \
                 mock.patch.object(probe.native, "digest", return_value="expected") as digest, \
                 mock.patch.object(probe.time, "sleep"):
                probe.wait_ready(exe, "expected", timeout=10)
            self.assertEqual(digest.call_count, 1)

    def test_controller_selects_actual_onefile_replacer_and_waits_for_release(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "desktop.py"
            source.write_text(
                "class WindowsUpdater:\n"
                " def __init__(self, resources, executable=None): self.portable=False\n"
                " def launch_replacer(self):\n"
                "  assert self.prepared['sha256']=='abc' and self.prepared['version']=='2.5.55'\n"
                "  return {'started': True}\n", encoding="utf-8")
            release = root / "release"
            release.write_text("go", encoding="utf-8")
            result = root / "result.json"
            args = [str(source), str(root), str(root / "app.exe"), str(root / "new.exe"),
                    "abc", "2.5.55", str(result), str(release)]
            run = subprocess.run([sys.executable, "-c", probe.CALLER, *args], capture_output=True, text=True, timeout=10)
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertIn('"started": true', result.read_text(encoding="utf-8"))
            source.write_text(source.read_text(encoding="utf-8").replace("self.portable=False", "self.portable=True"),
                              encoding="utf-8")
            result.unlink()
            run = subprocess.run([sys.executable, "-c", probe.CALLER, *args], capture_output=True, text=True, timeout=10)
            self.assertNotEqual(run.returncode, 0)
            self.assertFalse(result.exists())

    def test_startup_probe_validates_current_manifest_core_not_old_baseline(self):
        import windows_startup_probe as startup
        manifest = json.loads((ROOT / "core-manifest.json").read_text(encoding="utf-8-sig"))["cle"]
        current = {
            "guard": True,
            "channel": "release",
            "core": "cle",
            "coreVersion": manifest["version"],
            "coreSha256": manifest["sha256"],
        }
        startup.validate_candidate_identity(current)
        if manifest["version"] != probe.fixture.OLD_CORE_VERSION:
            stale = {
                **current,
                "coreVersion": probe.fixture.OLD_CORE_VERSION,
                "coreSha256": probe.fixture.CORE,
            }
            with self.assertRaisesRegex(RuntimeError, "unexpected C\\.le\\. core"):
                startup.validate_candidate_identity(stale)

    def test_startup_probe_accepts_held_final_frame_after_movie_ends(self):
        import windows_startup_probe as startup
        program = """
        const assert = require('node:assert/strict');
        let video = null;
        global.innerWidth = 1280;
        global.innerHeight = 800;
        global.window = {pywebview: {_jsApiCallback() {}}};
        global.document = {
            querySelector: sel => (sel === 'video.scene' ? video : null),
            elementFromPoint: () => video,
        };
        const ready = """ + startup.MOVIE_READY + """;
        const drag = """ + startup.MOVIE_DRAG_TARGET + """;
        const make = extra => ({
            matches: sel => sel === 'video.scene[data-pinkie-startup-drag]',
            paused: false, ended: false, currentTime: 0, duration: 6.04, readyState: 4,
            ...extra,
        });
        video = make({currentTime: 0});
        assert.equal(ready(), false);
        video = make({currentTime: 1.5, paused: false});
        assert.equal(ready(), true);
        assert.equal(drag(), true);
        video = make({currentTime: 1.5, paused: true});
        assert.equal(ready(), false);
        assert.equal(drag(), false);
        // launcher-loading.html pauses at duration - 0.04 once the 6s movie ends.
        video = make({currentTime: 6.0, paused: true, ended: false, readyState: 4});
        assert.equal(ready(), true);
        assert.equal(drag(), true);
        video = make({currentTime: 6.0, paused: true, readyState: 1});
        assert.equal(ready(), false);
        assert.equal(drag(), false);
        global.window = {};
        video = make({currentTime: 6.0, paused: true, readyState: 4});
        assert.equal(ready(), false);
        """
        subprocess.run(["node", "-e", program], check=True, timeout=20)


if __name__ == "__main__":
    unittest.main()
