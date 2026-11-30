"""Boundary tests for copy_if_changed / rebuild_launcher_if_needed /
install_model_retry_proxy and the OPENCLAW_ROOT fallback chain in
installer/macos/apply-theme.sh.

Pure new tests; no production code is modified. Each test extracts the
named function (or top-level block) verbatim from the real script and runs
it inside a throwaway harness under an isolated HOME, with xcrun/swiftc/
strings/launchctl faked via PATH stubs so the whole suite runs on any
platform. Only one test (the exact-launchd-job restart match) needs the
real /usr/libexec/PlistBuddy and is skipped where that is unavailable.
"""
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPT_PATH = REPO_ROOT / "installer" / "macos" / "apply-theme.sh"
SCRIPT_TEXT = SCRIPT_PATH.read_text(encoding="utf-8")

BASH_BIN = shutil.which("bash") or "/bin/bash"

PLISTBUDDY = "/usr/libexec/PlistBuddy"
HAS_PLISTBUDDY = sys.platform == "darwin" and os.path.exists(PLISTBUDDY)

REQUIRED_LAUNCHER_STRINGS = [
    "super-pinkie.material-preview",
    "laolaoProjectFolder",
    "laolaoRoundtable",
    "laolaoWorkspaceDock",
    "laolaoBrowserWorkspace",
    "laolaoMaterialPreview",
    "pinkieNative",
]

_XCRUN_STUB = """#!/bin/bash
echo called >> "$CALL_LOG"
prev=""
out=""
for arg in "$@"; do
  if [[ "$prev" == "-o" ]]; then
    out="$arg"
  fi
  prev="$arg"
done
if [[ -n "$out" ]]; then
  printf '%s' "${STUB_BINARY_CONTENT:-stub-binary}" > "$out"
fi
exit 0
"""

_STRINGS_STUB = """#!/bin/bash
cat "$1"
"""

_LAUNCHCTL_STUB = """#!/bin/bash
echo "$*" >> "$CALL_LOG"
exit 0
"""


def _extract_function(name: str) -> str:
    pattern = re.compile(rf"^{re.escape(name)}\(\) \{{\n.*?^\}}\n", re.DOTALL | re.MULTILINE)
    match = pattern.search(SCRIPT_TEXT)
    if not match:
        raise AssertionError(f"function {name!r} not found in {SCRIPT_PATH}")
    return match.group(0)


def _extract_openclaw_root_chain() -> str:
    start_marker = 'OPENCLAW_ROOT="${OPENCLAW_ROOT:-}"'
    start = SCRIPT_TEXT.index(start_marker)
    candidate_marker = 'OPENCLAW_ROOT="$candidate"'
    candidate_idx = SCRIPT_TEXT.index(candidate_marker, start)
    end = SCRIPT_TEXT.index("\nfi\n", candidate_idx) + len("\nfi\n")
    return SCRIPT_TEXT[start:end]


COPY_IF_CHANGED_SRC = _extract_function("copy_if_changed")
REBUILD_LAUNCHER_SRC = _extract_function("rebuild_launcher_if_needed")
INSTALL_MODEL_RETRY_PROXY_SRC = _extract_function("install_model_retry_proxy")
INSTALL_RELAY_WATCHDOG_SRC = _extract_function("install_relay_watchdog")
OPENCLAW_ROOT_CHAIN_SRC = _extract_openclaw_root_chain()


def _write_stub(stub_dir: Path, name: str, content: str) -> None:
    path = stub_dir / name
    path.write_text(content, encoding="utf-8")
    path.chmod(0o755)


class CopyIfChangedBoundaryTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="copy-if-changed-")
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)

    def _run(self, source, target):
        invocation = (
            f"copy_if_changed {shlex.quote(str(source))} {shlex.quote(str(target))}\n"
            'echo "DID_CHANGE=${DID_CHANGE:-0}"\n'
        )
        script = "#!/bin/bash\nset -euo pipefail\n" + COPY_IF_CHANGED_SRC + invocation
        return subprocess.run(
            [BASH_BIN, "-c", script], capture_output=True, text=True, timeout=10
        )

    def test_copies_when_target_missing(self):
        source = self.root / "source.txt"
        source.write_text("hello", encoding="utf-8")
        target = self.root / "sub" / "target.txt"
        target.parent.mkdir(parents=True)
        result = self._run(source, target)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(target.read_text(encoding="utf-8"), "hello")
        self.assertIn("DID_CHANGE=1", result.stdout)

    def test_skips_rewrite_when_content_identical(self):
        source = self.root / "source.txt"
        source.write_text("same", encoding="utf-8")
        target = self.root / "target.txt"
        target.write_text("same", encoding="utf-8")
        old = time.time() - 10000
        os.utime(target, (old, old))
        before_mtime = target.stat().st_mtime
        result = self._run(source, target)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(target.stat().st_mtime, before_mtime)
        self.assertIn("DID_CHANGE=0", result.stdout)

    def test_overwrites_when_content_differs(self):
        source = self.root / "source.txt"
        source.write_text("new-content", encoding="utf-8")
        target = self.root / "target.txt"
        target.write_text("old-content", encoding="utf-8")
        result = self._run(source, target)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(target.read_text(encoding="utf-8"), "new-content")
        self.assertIn("DID_CHANGE=1", result.stdout)

    def test_aborts_without_writing_a_broken_target_when_source_missing(self):
        source = self.root / "missing-source.txt"
        target = self.root / "target.txt"
        target.write_text("preserved", encoding="utf-8")
        result = self._run(source, target)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(target.read_text(encoding="utf-8"), "preserved")

    def test_follows_symlink_source_content(self):
        real_source = self.root / "real-source.txt"
        real_source.write_text("via-symlink", encoding="utf-8")
        symlink_source = self.root / "symlink-source.txt"
        symlink_source.symlink_to(real_source)
        target = self.root / "target.txt"
        result = self._run(symlink_source, target)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(target.is_symlink())
        self.assertEqual(target.read_text(encoding="utf-8"), "via-symlink")

    def test_handles_paths_containing_spaces(self):
        source = self.root / "source with space.txt"
        source.write_text("spaced", encoding="utf-8")
        target = self.root / "target dir" / "target with space.txt"
        target.parent.mkdir(parents=True)
        result = self._run(source, target)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(target.read_text(encoding="utf-8"), "spaced")


class RebuildLauncherIfNeededBoundaryTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="rebuild-launcher-")
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)

        self.call_log = self.root / "xcrun-calls.log"
        self.call_log.write_text("", encoding="utf-8")
        self.stub_dir = self.root / "stubs"
        self.stub_dir.mkdir()
        _write_stub(self.stub_dir, "xcrun", _XCRUN_STUB)
        _write_stub(self.stub_dir, "strings", _STRINGS_STUB)

        self.source_file = self.root / "src" / "Launcher.swift"
        self.source_file.parent.mkdir(parents=True)
        self.source_file.write_text("source", encoding="utf-8")

        self.support_files = []
        for i in range(2):
            support = self.root / "src" / f"Support{i}.swift"
            support.write_text(f"support-{i}", encoding="utf-8")
            self.support_files.append(support)

        self.app_path = self.root / "App.app"
        (self.app_path / "Contents" / "MacOS").mkdir(parents=True)
        self.target_file = self.app_path / "Contents" / "MacOS" / "Launcher"

    def _run(self):
        support_literal = " ".join(shlex.quote(str(p)) for p in self.support_files)
        preamble = (
            f"LAUNCHER_SOURCE={shlex.quote(str(self.source_file))}\n"
            f"LAUNCHER_SUPPORT_SOURCES=({support_literal})\n"
            "DID_CHANGE=0\n"
        )
        invocation = (
            f"rebuild_launcher_if_needed {shlex.quote(str(self.app_path))}\n"
            'echo "DID_CHANGE=${DID_CHANGE}"\n'
        )
        script = "#!/bin/bash\nset -euo pipefail\n" + preamble + REBUILD_LAUNCHER_SRC + invocation
        env = dict(os.environ)
        env["PATH"] = f"{self.stub_dir}:{env.get('PATH', '')}"
        env["CALL_LOG"] = str(self.call_log)
        env["STUB_BINARY_CONTENT"] = "compiled-binary::" + " ".join(REQUIRED_LAUNCHER_STRINGS)
        return subprocess.run(
            [BASH_BIN, "-c", script],
            cwd=self.root,
            env=env,
            capture_output=True,
            text=True,
            timeout=20,
        )

    def _call_count(self):
        return len([l for l in self.call_log.read_text(encoding="utf-8").splitlines() if l])

    def test_compiles_when_binary_missing(self):
        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._call_count(), 1)
        self.assertTrue(self.target_file.exists())
        self.assertIn("DID_CHANGE=1", result.stdout)

    def test_recompiles_when_binary_is_older_than_source(self):
        self.target_file.write_text("stale-binary", encoding="utf-8")
        self.target_file.chmod(0o755)
        old = time.time() - 10000
        os.utime(self.target_file, (old, old))
        now = time.time()
        os.utime(self.source_file, (now, now))
        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._call_count(), 1)
        self.assertNotEqual(self.target_file.read_text(encoding="utf-8"), "stale-binary")

    def test_recompiles_when_binary_newer_but_missing_required_symbols(self):
        self.target_file.write_text("binary-without-markers", encoding="utf-8")
        self.target_file.chmod(0o755)
        later = time.time() + 1000
        os.utime(self.target_file, (later, later))
        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._call_count(), 1)

    def test_skips_when_binary_is_fresh_and_has_required_symbols(self):
        self.target_file.write_text(
            "compiled-binary::" + " ".join(REQUIRED_LAUNCHER_STRINGS), encoding="utf-8"
        )
        self.target_file.chmod(0o755)
        # Production always chmod's the real binary through bash itself
        # ("chmod 755 "$temp_binary"" right before the mv), so the fixture
        # does the same here. On Git-Bash/MSYS the executable bit bash's own
        # "-x" test reads back is not guaranteed visible to another bash
        # process the instant chmod returns, so poll for it instead of
        # trusting a single chmod call.
        chmod_cmd = [BASH_BIN, "-c", 'chmod 755 "$1"', "--", str(self.target_file)]
        test_cmd = [BASH_BIN, "-c", 'test -x "$1"', "--", str(self.target_file)]
        deadline = time.monotonic() + 5
        while True:
            subprocess.run(chmod_cmd, check=True)
            if subprocess.run(test_cmd).returncode == 0:
                break
            if time.monotonic() >= deadline:
                self.fail(
                    "bash's own -x test never observed the executable bit "
                    f"on {self.target_file} within 5s of chmod"
                )
            time.sleep(0.05)
        later = time.time() + 1000
        os.utime(self.target_file, (later, later))
        before_mtime = self.target_file.stat().st_mtime
        before_content = self.target_file.read_text(encoding="utf-8")
        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._call_count(), 0)
        self.assertEqual(self.target_file.stat().st_mtime, before_mtime)
        self.assertEqual(self.target_file.read_text(encoding="utf-8"), before_content)
        self.assertIn("DID_CHANGE=0", result.stdout)


class InstallModelRetryProxyBoundaryTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="install-model-retry-proxy-")
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.repo_root = self.root / "repo"
        self.user_home = self.root / "home"
        (self.repo_root / "proxy").mkdir(parents=True)
        self.user_home.mkdir(parents=True)
        self.source_script = self.repo_root / "proxy" / "mm-retry-proxy.py"
        self.call_log = self.root / "launchctl-calls.log"
        self.call_log.write_text("", encoding="utf-8")
        self.stub_dir = self.root / "stubs"
        self.stub_dir.mkdir()
        _write_stub(self.stub_dir, "launchctl", _LAUNCHCTL_STUB)

    def _run(self):
        preamble = (
            f"REPO_ROOT={shlex.quote(str(self.repo_root))}\n"
            f"USER_HOME={shlex.quote(str(self.user_home))}\n"
        )
        invocation = "install_model_retry_proxy\n"
        script = (
            "#!/bin/bash\nset -euo pipefail\n"
            + preamble
            + COPY_IF_CHANGED_SRC
            + INSTALL_MODEL_RETRY_PROXY_SRC
            + invocation
        )
        env = dict(os.environ)
        env["PATH"] = f"{self.stub_dir}:{env.get('PATH', '')}"
        env["CALL_LOG"] = str(self.call_log)
        return subprocess.run(
            [BASH_BIN, "-c", script],
            cwd=self.root,
            env=env,
            capture_output=True,
            text=True,
            timeout=20,
        )

    def _calls(self):
        return [l for l in self.call_log.read_text(encoding="utf-8").splitlines() if l]

    def test_target_absent_copies_script_without_backup(self):
        self.source_script.write_text("print('v1')\n", encoding="utf-8")
        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        target = self.user_home / "bin" / "mm-retry-proxy.py"
        self.assertEqual(target.read_text(encoding="utf-8"), "print('v1')\n")
        backups_root = self.user_home / "Library" / "Application Support" / "SuperPinkie" / "backups"
        self.assertEqual(list(backups_root.glob("model-proxy-*")) if backups_root.exists() else [], [])

    def test_backs_up_previous_script_when_content_differs(self):
        self.source_script.write_text("print('v2')\n", encoding="utf-8")
        target = self.user_home / "bin" / "mm-retry-proxy.py"
        target.parent.mkdir(parents=True)
        target.write_text("print('v1')\n", encoding="utf-8")
        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(target.read_text(encoding="utf-8"), "print('v2')\n")
        backups_root = self.user_home / "Library" / "Application Support" / "SuperPinkie" / "backups"
        backups = list(backups_root.glob("model-proxy-*/mm-retry-proxy.py"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(encoding="utf-8"), "print('v1')\n")

    def test_no_restart_attempted_when_script_already_matches(self):
        self.source_script.write_text("print('same')\n", encoding="utf-8")
        target = self.user_home / "bin" / "mm-retry-proxy.py"
        target.parent.mkdir(parents=True)
        target.write_text("print('same')\n", encoding="utf-8")
        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._calls(), [])

    def test_mismatched_launch_agent_path_takes_no_restart_action(self):
        self.source_script.write_text("print('v3')\n", encoding="utf-8")
        agents_dir = self.user_home / "Library" / "LaunchAgents"
        agents_dir.mkdir(parents=True)
        # An unreadable/non-matching plist is treated the same as a missing
        # one: no exact path match, so this job is left untouched.
        (agents_dir / "com.openclaw.mm-retry-proxy.plist").write_text(
            "not a real plist\n", encoding="utf-8"
        )
        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._calls(), [])

    @unittest.skipUnless(HAS_PLISTBUDDY, "needs real /usr/libexec/PlistBuddy on macOS")
    def test_restarts_only_the_matching_exact_launchd_job(self):
        self.source_script.write_text("print('v4')\n", encoding="utf-8")
        agents_dir = self.user_home / "Library" / "LaunchAgents"
        agents_dir.mkdir(parents=True)
        target = self.user_home / "bin" / "mm-retry-proxy.py"

        matching_plist = agents_dir / "com.openclaw.mm-retry-proxy.plist"
        subprocess.run(
            [PLISTBUDDY, "-c", "Add :ProgramArguments array", str(matching_plist)],
            check=True,
        )
        subprocess.run(
            [PLISTBUDDY, "-c", f"Add :ProgramArguments:0 string {target}", str(matching_plist)],
            check=True,
        )

        other_plist = agents_dir / "com.openclaw.mm-retry-proxy-force.plist"
        subprocess.run(
            [PLISTBUDDY, "-c", "Add :ProgramArguments array", str(other_plist)],
            check=True,
        )
        subprocess.run(
            [
                PLISTBUDDY, "-c",
                "Add :ProgramArguments:0 string /some/other/script.py",
                str(other_plist),
            ],
            check=True,
        )

        result = self._run()
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self._calls()
        self.assertEqual(len(calls), 1)
        self.assertIn("com.openclaw.mm-retry-proxy", calls[0])
        self.assertNotIn("com.openclaw.mm-retry-proxy-force", calls[0])


class OpenclawRootFallbackChainTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="openclaw-root-chain-")
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.repo_root = self.root / "repo"
        self.user_home = self.root / "home"
        self.repo_root.mkdir()
        self.user_home.mkdir()
        self.empty_path_dir = self.root / "empty-path"
        self.empty_path_dir.mkdir()

    def _make_nvm_candidate(self, version):
        nvm_dir = (
            self.user_home / ".nvm" / "versions" / "node" / version
            / "lib" / "node_modules" / "openclaw"
        )
        nvm_dir.mkdir(parents=True)
        (nvm_dir / "openclaw.mjs").write_text("", encoding="utf-8")
        return nvm_dir

    def _run(self, overrides, extra_vars=()):
        preamble_lines = [
            f"REPO_ROOT={shlex.quote(str(self.repo_root))}",
            f"USER_HOME={shlex.quote(str(self.user_home))}",
            f"NODE_VERSIONS_ROOT={shlex.quote(str(self.user_home / '.nvm' / 'versions' / 'node'))}",
            f"SKIP_APP_BUNDLES={shlex.quote(overrides.get('SKIP_APP_BUNDLES', '0'))}",
        ]
        if "OPENCLAW_ROOT" in overrides:
            preamble_lines.append(f"OPENCLAW_ROOT={shlex.quote(overrides['OPENCLAW_ROOT'])}")
        if "PINKIE_APP_PATH" in overrides:
            preamble_lines.append(f"PINKIE_APP_PATH={shlex.quote(overrides['PINKIE_APP_PATH'])}")
        preamble = "\n".join(preamble_lines) + "\n"
        echo_lines = ['echo "RESULT=${OPENCLAW_ROOT}"']
        for v in extra_vars:
            echo_lines.append(f'echo "{v}=${{{v}:-<unset>}}"')
        invocation = "\n".join(echo_lines) + "\n"
        script = "#!/bin/bash\nset -euo pipefail\n" + preamble + OPENCLAW_ROOT_CHAIN_SRC + invocation
        env = dict(os.environ)
        env["PATH"] = str(self.empty_path_dir)
        return subprocess.run(
            [BASH_BIN, "-c", script],
            cwd=self.root,
            env=env,
            capture_output=True,
            text=True,
            timeout=20,
        )

    @staticmethod
    def _values(completed):
        values = {}
        for line in completed.stdout.splitlines():
            if "=" in line:
                key, _, value = line.partition("=")
                values[key] = value
        return values

    def test_pre_set_env_var_wins_over_every_candidate(self):
        self._make_nvm_candidate("v20.0.0")
        preset = str(self.root / "preset-root")
        result = self._run({
            "OPENCLAW_ROOT": preset,
            "SKIP_APP_BUNDLES": "0",
            "PINKIE_APP_PATH": str(self.root / "nonexistent.app"),
        })
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._values(result).get("RESULT"), preset)

    def test_falls_back_to_the_first_existing_candidate_directory(self):
        nvm_dir = self._make_nvm_candidate("v20.0.0")
        result = self._run({
            "OPENCLAW_ROOT": "",
            "SKIP_APP_BUNDLES": "0",
            "PINKIE_APP_PATH": str(self.root / "nonexistent.app"),
        })
        self.assertEqual(result.returncode, 0, result.stderr)
        # The chain is plain bash glob syntax (always '/'), while NODE_VERSIONS_ROOT
        # above it carries the native separator from USER_HOME; on Windows that
        # yields a backslash/forward-slash mix that still resolves to the same
        # directory, so compare normalized paths rather than literal strings.
        self.assertEqual(
            os.path.normpath(self._values(result).get("RESULT")),
            os.path.normpath(str(nvm_dir)),
        )

    def test_defaults_to_empty_when_every_candidate_is_missing(self):
        result = self._run({
            "OPENCLAW_ROOT": "",
            "SKIP_APP_BUNDLES": "0",
            "PINKIE_APP_PATH": str(self.root / "nonexistent.app"),
        })
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._values(result).get("RESULT"), "")

    def test_skip_app_bundles_env_flag_prevents_the_bundled_app_probe(self):
        nvm_dir = self._make_nvm_candidate("v21.0.0")
        result = self._run(
            {"OPENCLAW_ROOT": "", "SKIP_APP_BUNDLES": "1"},
            extra_vars=["BUNDLED_RUNTIME"],
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        values = self._values(result)
        self.assertEqual(values.get("BUNDLED_RUNTIME"), "<unset>")
        # See the normalization note in test_falls_back_to_the_first_existing_candidate_directory.
        self.assertEqual(
            os.path.normpath(values.get("RESULT")),
            os.path.normpath(str(nvm_dir)),
        )


class InstallRelayWatchdogSkipTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="relay-watchdog-skip-")
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.repo_root = self.root / "repo"
        self.user_home = self.root / "home"
        (self.repo_root / "services" / "watchdog").mkdir(parents=True)
        self.user_home.mkdir()
        (self.repo_root / "services" / "watchdog" / "cle-watchdog.sh").write_text(
            "#!/bin/bash\necho watchdog\n", encoding="utf-8"
        )
        (self.repo_root / "services" / "watchdog" / "ai.openclaw.watchdog.plist.in").write_text(
            "@SCRIPT@\n", encoding="utf-8"
        )
        self.call_log = self.root / "launchctl-calls.log"
        self.call_log.write_text("", encoding="utf-8")
        self.stub_dir = self.root / "stubs"
        self.stub_dir.mkdir()
        _write_stub(self.stub_dir, "launchctl", _LAUNCHCTL_STUB)

    def test_pinkie_skip_launchd_prevents_any_launchctl_call(self):
        preamble = (
            f"REPO_ROOT={shlex.quote(str(self.repo_root))}\n"
            f"USER_HOME={shlex.quote(str(self.user_home))}\n"
            "PINKIE_SKIP_LAUNCHD=1\n"
        )
        invocation = "install_relay_watchdog\n"
        script = (
            "#!/bin/bash\nset -euo pipefail\n"
            + preamble
            + COPY_IF_CHANGED_SRC
            + INSTALL_RELAY_WATCHDOG_SRC
            + invocation
        )
        env = dict(os.environ)
        env["PATH"] = f"{self.stub_dir}:{env.get('PATH', '')}"
        env["CALL_LOG"] = str(self.call_log)
        result = subprocess.run(
            [BASH_BIN, "-c", script],
            cwd=self.root,
            env=env,
            capture_output=True,
            text=True,
            timeout=20,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.call_log.read_text(encoding="utf-8").strip(), "")


if __name__ == "__main__":
    unittest.main()
