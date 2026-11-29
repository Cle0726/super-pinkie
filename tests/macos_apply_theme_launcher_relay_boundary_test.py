"""Boundary tests for selected logic inside installer/macos/apply-theme.sh:
rebuild_launcher_if_needed's freshness/symbol rebuild decision,
install_relay_watchdog's skip guards and launchctl bootstrap retry cap, and
sync_agent_avatars' per-mode avatar copy behavior (fresh copy / identical
skip / selective overwrite).

Pure additions: no production code is touched. Each test slices the exact
function text out of the real file (by locating unique literal markers) and
sources that slice inside a throwaway temporary HOME under subprocess, with
xcrun/launchctl/dscl/sleep replaced by PATH stubs so nothing here touches the
real gui domain, the real packaged App, the user's real home directory, a
real Swift compiler, or port 18789. This script is macOS-only (launchctl,
dscl usage), so the whole file is gated to darwin.
"""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
APPLY_THEME = REPO / "installer/macos/apply-theme.sh"

IS_DARWIN = sys.platform == "darwin"

REQUIRED_LAUNCHER_SYMBOLS = [
    "super-pinkie.material-preview",
    "laolaoProjectFolder",
    "laolaoRoundtable",
    "laolaoWorkspaceDock",
    "laolaoBrowserWorkspace",
    "laolaoMaterialPreview",
    "pinkieNative",
]

AVATAR_ASSET_NAMES = [
    ("laolao-mode-chat-hd.png", "workspace", "pinkie-pie.png"),
    ("laolao-mode-project-hd.png", "workspace-project", "pinkie-pie.png"),
    ("laolao-mode-thinking-hd.png", "workspace-thinking", "pinkie-pie.png"),
    ("laolao-mode-learning-hd.png", "workspace-learning", "pinkie-pie.png"),
    ("laolao-mode-unrestricted-hd.png", "workspace-unrestricted", "unrestricted-mode.png"),
]


def _script_text():
    return APPLY_THEME.read_text(encoding="utf-8")


def _functions_snippet():
    """Everything up to (not including) the top-level OPENCLAW_ROOT resolution
    block: shebang, `set -euo pipefail`, constants, and every function def
    (including rebuild_launcher_if_needed, sync_agent_avatars and
    install_relay_watchdog, all defined before that block)."""
    text = _script_text()
    marker = '\nOPENCLAW_ROOT="${OPENCLAW_ROOT:-}"\n'
    idx = text.index(marker)
    return text[: idx + 1]


class _TempHomeMixin:
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        self.home.mkdir()

    def run_bash(self, script_body, extra_env=None, path_prepend=None):
        env = dict(os.environ)
        env["HOME"] = str(self.home)
        for key in (
            "PINKIE_APP_PATH",
            "OPENCLAW_ROOT",
            "PINKIE_INSTALL_CORE",
            "PINKIE_CORE_PREFIX",
            "PINKIE_SKIP_APP_BUNDLES",
            "PINKIE_SKIP_LAUNCHD",
        ):
            env.pop(key, None)
        if extra_env:
            env.update(extra_env)
        if path_prepend:
            env["PATH"] = f"{path_prepend}:{env['PATH']}"
        return subprocess.run(
            ["bash", "-c", script_body],
            cwd=self.root,
            env=env,
            capture_output=True,
            text=True,
            timeout=30,
        )


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class RebuildLauncherBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")
        self.app_path = self.root / "Pinkie.app"
        self.macos_dir = self.app_path / "Contents/MacOS"
        self.macos_dir.mkdir(parents=True)
        self.source_file = self.root / "Launcher.swift"
        self.source_file.write_text("// launcher source", encoding="utf-8")
        self.support_files = []
        for i in range(2):
            f = self.root / f"Support{i}.swift"
            f.write_text(f"// support {i}", encoding="utf-8")
            self.support_files.append(f)
        self.target_file = self.macos_dir / "Launcher"
        self.fakebin = self.root / "fakebin"
        self.fakebin.mkdir()
        self.xcrun_log = self.root / "xcrun.log"
        symbol_echo = "".join(f'echo "{s}"; ' for s in REQUIRED_LAUNCHER_SYMBOLS)
        xcrun_stub = self.fakebin / "xcrun"
        xcrun_stub.write_text(
            "#!/bin/bash\n"
            f'echo "$*" >> "{self.xcrun_log}"\n'
            'out=""\n'
            'prev=""\n'
            'for arg in "$@"; do\n'
            '  if [[ "$prev" == "-o" ]]; then\n'
            '    out="$arg"\n'
            "  fi\n"
            '  prev="$arg"\n'
            "done\n"
            'if [[ -n "$out" ]]; then\n'
            f'  {{ {symbol_echo}}} > "$out"\n'
            "fi\n"
            "exit 0\n",
            encoding="utf-8",
        )
        xcrun_stub.chmod(0o755)

    def _support_sources_literal(self):
        return "(" + " ".join(f'"{f}"' for f in self.support_files) + ")"

    def _run(self):
        script = f'''
source "{self.harness}"
LAUNCHER_SOURCE="{self.source_file}"
LAUNCHER_SUPPORT_SOURCES={self._support_sources_literal()}
rebuild_launcher_if_needed "{self.app_path}"
echo "DID_CHANGE=${{DID_CHANGE:-unset}}"
'''
        return self.run_bash(script, path_prepend=str(self.fakebin))

    def _write_binary(self, symbols):
        self.target_file.write_text("\n".join(symbols), encoding="utf-8")
        self.target_file.chmod(0o755)

    @staticmethod
    def _age_files(oldest_to_newest):
        base = 1_700_000_000
        for i, p in enumerate(oldest_to_newest):
            os.utime(p, (base + i * 10, base + i * 10))

    def test_skips_rebuild_when_binary_is_fresh_and_has_all_symbols(self):
        self._write_binary(REQUIRED_LAUNCHER_SYMBOLS)
        self._age_files([self.source_file] + self.support_files + [self.target_file])

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.xcrun_log.exists())
        self.assertIn("DID_CHANGE=unset", result.stdout)

    def test_rebuilds_when_a_support_file_is_newer_than_the_binary(self):
        self._write_binary(REQUIRED_LAUNCHER_SYMBOLS)
        self._age_files([self.source_file, self.target_file] + self.support_files)

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(self.xcrun_log.exists())
        self.assertIn("DID_CHANGE=1", result.stdout)
        for symbol in REQUIRED_LAUNCHER_SYMBOLS:
            self.assertIn(symbol, self.target_file.read_text(encoding="utf-8"))

    def test_rebuilds_when_binary_is_fresh_but_missing_a_required_symbol(self):
        self._write_binary([s for s in REQUIRED_LAUNCHER_SYMBOLS if s != "pinkieNative"])
        self._age_files([self.source_file] + self.support_files + [self.target_file])

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(self.xcrun_log.exists())
        self.assertIn("DID_CHANGE=1", result.stdout)
        self.assertIn("pinkieNative", self.target_file.read_text(encoding="utf-8"))

    def test_returns_early_without_building_when_source_missing(self):
        self.source_file.unlink()
        self._write_binary(REQUIRED_LAUNCHER_SYMBOLS)

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.xcrun_log.exists())
        self.assertIn("DID_CHANGE=unset", result.stdout)

    def test_returns_early_without_building_when_a_support_file_is_missing(self):
        self.support_files[1].unlink()
        self._write_binary(REQUIRED_LAUNCHER_SYMBOLS)

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.xcrun_log.exists())
        self.assertIn("DID_CHANGE=unset", result.stdout)


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class InstallRelayWatchdogBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")
        self.repo_root = self.root / "repo"
        watchdog_dir = self.repo_root / "services/watchdog"
        watchdog_dir.mkdir(parents=True)
        self.source_script = watchdog_dir / "cle-watchdog.sh"
        self.source_script.write_text("#!/bin/bash\necho relay-watchdog\n", encoding="utf-8")
        self.source_plist = watchdog_dir / "ai.openclaw.watchdog.plist.in"
        self.source_plist.write_text(
            '<?xml version="1.0"?><plist><dict><key>Program</key>'
            "<string>@SCRIPT@</string></dict></plist>\n",
            encoding="utf-8",
        )
        self.fakebin = self.root / "fakebin"
        self.fakebin.mkdir()
        self.launchctl_log = self.root / "launchctl.log"
        self.state_dir = self.root / "state"
        self.state_dir.mkdir()

    def _write_dscl_stub(self, reported_home):
        dscl_stub = self.fakebin / "dscl"
        dscl_stub.write_text(
            "#!/bin/bash\n"
            f'echo "NFSHomeDirectory: {reported_home}"\n'
            "exit 0\n",
            encoding="utf-8",
        )
        dscl_stub.chmod(0o755)

    def _write_sleep_stub(self):
        sleep_stub = self.fakebin / "sleep"
        sleep_stub.write_text("#!/bin/bash\nexit 0\n", encoding="utf-8")
        sleep_stub.chmod(0o755)

    def _write_launchctl_stub(self, succeed_on_attempt):
        """succeed_on_attempt: 1-based bootstrap call count that first
        succeeds, or None to always fail bootstrap."""
        counter_file = self.state_dir / "bootstrap_calls"
        counter_file.write_text("0", encoding="utf-8")
        loaded_file = self.state_dir / "loaded"
        succeed_marker = "unset" if succeed_on_attempt is None else str(succeed_on_attempt)
        launchctl_stub = self.fakebin / "launchctl"
        launchctl_stub.write_text(
            "#!/bin/bash\n"
            f'echo "launchctl $*" >> "{self.launchctl_log}"\n'
            f'counter_file="{counter_file}"\n'
            f'loaded_file="{loaded_file}"\n'
            f'succeed_on="{succeed_marker}"\n'
            'case "$1" in\n'
            "  print)\n"
            '    [[ -f "$loaded_file" ]] && exit 0 || exit 1\n'
            "    ;;\n"
            "  bootout)\n"
            '    rm -f "$loaded_file"\n'
            "    exit 0\n"
            "    ;;\n"
            "  bootstrap)\n"
            '    n=$(( $(cat "$counter_file") + 1 ))\n'
            '    echo "$n" > "$counter_file"\n'
            '    if [[ "$succeed_on" != "unset" && "$n" -ge "$succeed_on" ]]; then\n'
            '      touch "$loaded_file"\n'
            "      exit 0\n"
            "    fi\n"
            "    exit 1\n"
            "    ;;\n"
            "  *)\n"
            "    exit 0\n"
            "    ;;\n"
            "esac\n",
            encoding="utf-8",
        )
        launchctl_stub.chmod(0o755)
        return counter_file

    def _run(self, extra_env=None):
        script = f'''
source "{self.harness}"
REPO_ROOT="{self.repo_root}"
USER_HOME="{self.home}"
install_relay_watchdog
'''
        return self.run_bash(script, extra_env=extra_env, path_prepend=str(self.fakebin))

    def test_skips_launchctl_when_pinkie_skip_launchd_is_set(self):
        self._write_dscl_stub(self.home)
        self._write_sleep_stub()
        self._write_launchctl_stub(succeed_on_attempt=1)

        result = self._run(extra_env={"PINKIE_SKIP_LAUNCHD": "1"})

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.launchctl_log.exists())
        target_script = self.home / ".openclaw/scripts/cle_watchdog.sh"
        self.assertTrue(target_script.exists())

    def test_skips_launchctl_when_real_home_does_not_match_user_home(self):
        other_home = self.root / "actual-real-home"
        other_home.mkdir()
        self._write_dscl_stub(other_home)
        self._write_sleep_stub()
        self._write_launchctl_stub(succeed_on_attempt=1)

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.launchctl_log.exists())

    def test_bootstrap_retries_until_success_then_stops(self):
        self._write_dscl_stub(self.home)
        self._write_sleep_stub()
        counter_file = self._write_launchctl_stub(succeed_on_attempt=3)

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(counter_file.read_text(encoding="utf-8").strip(), "3")
        self.assertNotIn("warning:", result.stderr)

    def test_bootstrap_gives_up_after_ten_attempts_and_warns(self):
        self._write_dscl_stub(self.home)
        self._write_sleep_stub()
        counter_file = self._write_launchctl_stub(succeed_on_attempt=None)

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(counter_file.read_text(encoding="utf-8").strip(), "10")
        self.assertIn("warning: ai.openclaw.watchdog did not load", result.stderr)


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class SyncAgentAvatarsBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")
        self.asset_root = self.root / "assets"
        self.asset_root.mkdir()
        for source_name, _, _ in AVATAR_ASSET_NAMES:
            (self.asset_root / source_name).write_text(f"v1:{source_name}", encoding="utf-8")

    def _target_path(self, mode_dir, target_name):
        return self.home / ".openclaw" / mode_dir / "avatars" / target_name

    def _run(self):
        script = f'''
source "{self.harness}"
ASSET_ROOT="{self.asset_root}"
USER_HOME="{self.home}"
sync_agent_avatars
echo "DID_CHANGE=${{DID_CHANGE:-unset}}"
'''
        return self.run_bash(script)

    def test_first_run_creates_all_mode_directories_with_correctly_named_targets(self):
        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        for source_name, mode_dir, target_name in AVATAR_ASSET_NAMES:
            target = self._target_path(mode_dir, target_name)
            self.assertTrue(target.exists(), target)
            self.assertEqual(target.read_text(encoding="utf-8"), f"v1:{source_name}")

    def test_second_run_with_unchanged_assets_touches_nothing(self):
        self._run()
        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=unset", result.stdout)
        for source_name, mode_dir, target_name in AVATAR_ASSET_NAMES:
            target = self._target_path(mode_dir, target_name)
            self.assertEqual(target.read_text(encoding="utf-8"), f"v1:{source_name}")

    def test_changing_one_asset_only_overwrites_its_own_target(self):
        self._run()
        changed_source, changed_mode_dir, changed_target_name = AVATAR_ASSET_NAMES[2]
        (self.asset_root / changed_source).write_text("v2:changed", encoding="utf-8")

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        for source_name, mode_dir, target_name in AVATAR_ASSET_NAMES:
            target = self._target_path(mode_dir, target_name)
            if source_name == changed_source:
                self.assertEqual(target.read_text(encoding="utf-8"), "v2:changed")
            else:
                self.assertEqual(target.read_text(encoding="utf-8"), f"v1:{source_name}")

    def test_missing_source_asset_aborts_and_stops_further_copies(self):
        missing_index = 2
        missing_source, _, _ = AVATAR_ASSET_NAMES[missing_index]
        (self.asset_root / missing_source).unlink()

        result = self._run()

        self.assertNotEqual(result.returncode, 0)
        for i, (source_name, mode_dir, target_name) in enumerate(AVATAR_ASSET_NAMES):
            target = self._target_path(mode_dir, target_name)
            if i < missing_index:
                self.assertTrue(target.exists(), target)
            else:
                self.assertFalse(target.exists(), target)


if __name__ == "__main__":
    unittest.main()
