"""Boundary tests for selected logic inside installer/macos/apply-theme.sh:
copy_if_changed's change detection, the OPENCLAW_ROOT multi-level fallback
chain (and how PINKIE_SKIP_APP_BUNDLES gates it), install_model_retry_proxy's
exact-path launchctl matching, and the PINKIE_SKIP_LAUNCHD skip guard.

Pure additions: no production code is touched. Rather than running the whole
script end to end, each test slices the exact function/condition text out of
the real file (by locating unique literal markers) and sources or evaluates
that slice inside a throwaway temporary HOME under subprocess, so a change to
the real script's logic is what the slice reflects. Nothing here touches the
real gui domain, the real packaged App, the user's real home directory, or
port 18789. This script is macOS-only (PlistBuddy, launchctl, realpath
usage), so the whole file is gated to darwin.
"""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
APPLY_THEME = REPO / "installer/macos/apply-theme.sh"
MM_RETRY_PROXY_SOURCE = REPO / "proxy/mm-retry-proxy.py"

IS_DARWIN = sys.platform == "darwin"


def _script_text():
    return APPLY_THEME.read_text(encoding="utf-8")


def _functions_snippet():
    """Everything up to (not including) the top-level OPENCLAW_ROOT resolution
    block: shebang, `set -euo pipefail`, constants, and every function def."""
    text = _script_text()
    marker = '\nOPENCLAW_ROOT="${OPENCLAW_ROOT:-}"\n'
    idx = text.index(marker)
    return text[: idx + 1]


def _openclaw_root_block():
    """The OPENCLAW_ROOT multi-level fallback chain (core manifest, bundled
    app runtime, PATH `openclaw`, nvm-installed openclaw)."""
    text = _script_text()
    start = text.index('OPENCLAW_ROOT="${OPENCLAW_ROOT:-}"')
    end = text.index("\nDID_CHANGE=0\n", start)
    return text[start:end]


def _skip_app_bundles_assignment_line():
    text = _script_text()
    marker = 'SKIP_APP_BUNDLES="${PINKIE_SKIP_APP_BUNDLES:-0}"'
    start = text.index(marker)
    end = text.index("\n", start) + 1
    return text[start:end]


def _skip_launchd_guard_block():
    """The PINKIE_SKIP_LAUNCHD / real-home guard inside install_relay_watchdog,
    isolated as its own if/return/fi so it can be evaluated without needing
    the real user's home directory or launchd."""
    text = _script_text()
    start = text.index('if [[ "${PINKIE_SKIP_LAUNCHD:-0}" == "1" ]]')
    end = text.index("\n  fi\n", start) + len("\n  fi\n")
    return text[start:end]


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
class CopyIfChangedBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")

    def _run_copy(self, source_file, target_file):
        script = f'''
source "{self.harness}"
copy_if_changed "{source_file}" "{target_file}"
echo "DID_CHANGE=${{DID_CHANGE:-unset}}"
'''
        return self.run_bash(script)

    def test_copies_new_target_and_flags_change(self):
        source_file = self.root / "source.txt"
        source_file.write_text("v1", encoding="utf-8")
        target_file = self.root / "target.txt"

        result = self._run_copy(source_file, target_file)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        self.assertEqual(target_file.read_text(encoding="utf-8"), "v1")

    def test_missing_target_directory_fails_without_leaving_partial_file(self):
        source_file = self.root / "source.txt"
        source_file.write_text("v1", encoding="utf-8")
        target_file = self.root / "missing" / "target.txt"

        result = self._run_copy(source_file, target_file)

        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(target_file.exists())

    def test_skips_identical_content_without_flagging_change(self):
        source_file = self.root / "source.txt"
        target_file = self.root / "target.txt"
        source_file.write_text("same-content", encoding="utf-8")
        target_file.write_text("same-content", encoding="utf-8")

        result = self._run_copy(source_file, target_file)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=unset", result.stdout)
        self.assertEqual(target_file.read_text(encoding="utf-8"), "same-content")

    def test_overwrites_and_flags_change_when_content_differs(self):
        source_file = self.root / "source.txt"
        target_file = self.root / "target.txt"
        source_file.write_text("v2", encoding="utf-8")
        target_file.write_text("v1", encoding="utf-8")

        result = self._run_copy(source_file, target_file)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        self.assertEqual(target_file.read_text(encoding="utf-8"), "v2")


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class OpenclawRootFallbackChainBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.block = _openclaw_root_block()
        self.skip_app_bundles_line = _skip_app_bundles_assignment_line()

    def _make_bundled_app(self):
        app_path = self.root / "Bundled.app"
        runtime = app_path / "Contents/Resources/SuperPinkie/runtime/openclaw"
        runtime.mkdir(parents=True)
        (runtime / "openclaw.mjs").write_text("// bundled", encoding="utf-8")
        return app_path, runtime

    def _make_path_openclaw(self):
        bindir = self.root / "path-bin"
        bindir.mkdir()
        shim = bindir / "openclaw"
        shim.write_text("#!/bin/bash\nexit 0\n", encoding="utf-8")
        shim.chmod(0o755)
        (bindir / "openclaw.mjs").write_text("// path", encoding="utf-8")
        return bindir

    def _make_nvm_candidate(self):
        candidate = self.home / ".nvm/versions/node/v20.0.0/lib/node_modules/openclaw"
        candidate.mkdir(parents=True)
        (candidate / "openclaw.mjs").write_text("// nvm", encoding="utf-8")
        return candidate

    def _run_block(self, skip_app_bundles, env_extra=None, path_prepend=None):
        script = f'''
set -euo pipefail
REPO_ROOT="{self.root}"
USER_HOME="{self.home}"
NODE_VERSIONS_ROOT="$USER_HOME/.nvm/versions/node"
PINKIE_SKIP_APP_BUNDLES="{skip_app_bundles}"
{self.skip_app_bundles_line}
{self.block}
echo "RESOLVED=${{OPENCLAW_ROOT:-}}"
'''
        return self.run_bash(script, extra_env=env_extra, path_prepend=path_prepend)

    def test_prefers_bundled_runtime_over_path_and_nvm(self):
        app_path, runtime = self._make_bundled_app()
        bindir = self._make_path_openclaw()
        self._make_nvm_candidate()

        result = self._run_block(
            skip_app_bundles="0",
            env_extra={"PINKIE_APP_PATH": str(app_path)},
            path_prepend=str(bindir),
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"RESOLVED={runtime}", result.stdout)

    def test_skip_app_bundles_with_explicit_app_path_still_uses_bundled_runtime(self):
        app_path, runtime = self._make_bundled_app()
        bindir = self._make_path_openclaw()
        self._make_nvm_candidate()

        result = self._run_block(
            skip_app_bundles="1",
            env_extra={"PINKIE_APP_PATH": str(app_path)},
            path_prepend=str(bindir),
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"RESOLVED={runtime}", result.stdout)

    def test_skip_app_bundles_without_app_path_falls_back_to_path_binary(self):
        self._make_bundled_app()  # exists, but must never be consulted here
        bindir = self._make_path_openclaw()
        self._make_nvm_candidate()

        result = self._run_block(skip_app_bundles="1", path_prepend=str(bindir))

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"RESOLVED={os.path.realpath(bindir)}", result.stdout)

    def test_falls_back_to_nvm_when_no_bundled_and_no_path_binary(self):
        candidate = self._make_nvm_candidate()

        result = self._run_block(skip_app_bundles="1")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"RESOLVED={candidate}", result.stdout)


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class InstallModelRetryProxyPathMatchBoundaryTest(_TempHomeMixin, unittest.TestCase):
    PLIST_TEMPLATE = '''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>{label}</string>
\t<key>ProgramArguments</key>
\t<array>
\t\t<string>/usr/bin/python3</string>
\t\t<string>{program_path}</string>
\t</array>
</dict>
</plist>
'''

    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")
        self.assertTrue(
            MM_RETRY_PROXY_SOURCE.exists(),
            "proxy/mm-retry-proxy.py must exist for install_model_retry_proxy to run",
        )
        self.launch_agents = self.home / "Library/LaunchAgents"
        self.launch_agents.mkdir(parents=True)
        self.fakebin = self.root / "fakebin"
        self.fakebin.mkdir()
        self.launchctl_log = self.root / "launchctl.log"
        launchctl_stub = self.fakebin / "launchctl"
        launchctl_stub.write_text(
            f'#!/bin/bash\necho "launchctl $*" >> "{self.launchctl_log}"\nexit 0\n',
            encoding="utf-8",
        )
        launchctl_stub.chmod(0o755)

    def _write_plist(self, label, program_path):
        plist = self.launch_agents / f"{label}.plist"
        plist.write_text(
            self.PLIST_TEMPLATE.format(label=label, program_path=program_path),
            encoding="utf-8",
        )
        return plist

    def _run_install(self):
        script = f'''
source "{self.harness}"
REPO_ROOT="{REPO}"
USER_HOME="{self.home}"
install_model_retry_proxy
'''
        return self.run_bash(script, path_prepend=str(self.fakebin))

    def _log_text(self):
        return self.launchctl_log.read_text(encoding="utf-8") if self.launchctl_log.exists() else ""

    def test_kickstarts_only_the_label_whose_plist_points_at_exact_target_path(self):
        target_script = self.home / "bin/mm-retry-proxy.py"
        other_script = self.home / "bin/some-other-proxy.py"
        self._write_plist("com.openclaw.mm-retry-proxy", str(target_script))
        self._write_plist("com.openclaw.mm-retry-proxy-force", str(other_script))
        # com.openclaw.mm-retry-proxy-codex / -codex-oc deliberately left without
        # a plist file at all: PlistBuddy fails silently and they are skipped.

        result = self._run_install()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(target_script.exists())
        log = self._log_text()
        self.assertIn("kickstart -k gui/", log)
        self.assertIn("com.openclaw.mm-retry-proxy\n", log.replace("kickstart -k gui/", "kickstart -k gui/").replace("/com.openclaw", "\ncom.openclaw") if False else log)
        self.assertIn("com.openclaw.mm-retry-proxy", log)
        self.assertNotIn("com.openclaw.mm-retry-proxy-force", log)

    def test_skips_launchctl_entirely_when_proxy_content_is_already_up_to_date(self):
        target_script = self.home / "bin/mm-retry-proxy.py"
        target_script.parent.mkdir(parents=True)
        target_script.write_bytes(MM_RETRY_PROXY_SOURCE.read_bytes())
        target_script.chmod(0o755)
        # Even a perfectly matching plist must never be touched when nothing changed.
        self._write_plist("com.openclaw.mm-retry-proxy", str(target_script))

        result = self._run_install()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self._log_text(), "")


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class SkipLaunchdGuardBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.guard = _skip_launchd_guard_block()

    def _run_guard(self, skip_launchd, real_home, user_home):
        script = f'''
set -euo pipefail
check_guard() {{
  real_home="{real_home}"
  USER_HOME="{user_home}"
  PINKIE_SKIP_LAUNCHD="{skip_launchd}"
  {self.guard}
  echo "NOT_SKIPPED"
}}
check_guard
'''
        return self.run_bash(script)

    def test_explicit_flag_skips_even_when_home_matches_real_home(self):
        same_home = self.home

        result = self._run_guard(skip_launchd="1", real_home=same_home, user_home=same_home)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("NOT_SKIPPED", result.stdout)

    def test_without_flag_and_home_matches_real_home_does_not_skip(self):
        same_home = self.home

        result = self._run_guard(skip_launchd="0", real_home=same_home, user_home=same_home)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("NOT_SKIPPED", result.stdout)

    def test_without_flag_but_home_differs_from_real_home_skips(self):
        other_home = self.root / "real-home-elsewhere"
        other_home.mkdir()

        result = self._run_guard(skip_launchd="0", real_home=other_home, user_home=self.home)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("NOT_SKIPPED", result.stdout)


if __name__ == "__main__":
    unittest.main()
