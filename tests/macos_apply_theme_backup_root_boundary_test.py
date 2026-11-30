"""Boundary tests for the backup_root branch inside installer/macos/apply-theme.sh:
install_model_retry_proxy and install_relay_watchdog each back up the existing
target script under ~/Library/Application Support/SuperPinkie/backups/<label>-<ts>/
before overwriting it with the repo version, whenever the target already
exists and differs from the source. No existing boundary test file exercises
this branch (zero `backup_root` hits across the suite as of the 2026-11-30
audit), so it covers three edge cases per function: the backup directory is
created and holds the exact pre-overwrite content; a failed `mkdir -p` for
the backup directory aborts before the target is ever overwritten (no silent
data loss); and two successive local edits each get their own backup instead
of the second one clobbering the first.

Pure additions: no production code is touched. Each test slices the exact
function text out of the real file (by locating the same unique literal
marker already used by the sibling boundary test files) and sources that
slice inside a throwaway temporary HOME under subprocess. `date` is replaced
by a PATH stub only in the repeated-backup tests, so two runs within the same
wall-clock second still land in distinct backup directories deterministically;
all other tests use the real system date. Nothing here touches the real gui
domain, the real packaged App, the user's real home directory, or port 18789.
This script is macOS-only (PlistBuddy/launchctl usage elsewhere in the sliced
functions), so the whole file is gated to darwin.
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


def _not_root():
    return not hasattr(os, "geteuid") or os.geteuid() != 0


def _script_text():
    return APPLY_THEME.read_text(encoding="utf-8")


def _functions_snippet():
    """Everything up to (not including) the top-level OPENCLAW_ROOT resolution
    block: shebang, `set -euo pipefail`, constants, and every function def
    (including install_model_retry_proxy and install_relay_watchdog, both
    defined before that block)."""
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

    def _write_date_stub(self, fakebin, counter_file):
        """Deterministic, always-incrementing `date` so two backups taken
        within the same real-world second still land in distinct
        timestamped directories instead of colliding."""
        counter_file.write_text("0", encoding="utf-8")
        date_stub = fakebin / "date"
        date_stub.write_text(
            "#!/bin/bash\n"
            f'counter_file="{counter_file}"\n'
            'n=$(( $(cat "$counter_file") + 1 ))\n'
            'echo "$n" > "$counter_file"\n'
            'printf "20260101-%06d\\n" "$n"\n',
            encoding="utf-8",
        )
        date_stub.chmod(0o755)


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class InstallModelRetryProxyBackupRootBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")
        self.assertTrue(
            MM_RETRY_PROXY_SOURCE.exists(),
            "proxy/mm-retry-proxy.py must exist for install_model_retry_proxy to run",
        )
        self.target_script = self.home / "bin/mm-retry-proxy.py"
        self.target_script.parent.mkdir(parents=True)
        self.backups_root = self.home / "Library/Application Support/SuperPinkie/backups"

    def _run_install(self, extra_env=None, path_prepend=None):
        script = f'''
source "{self.harness}"
REPO_ROOT="{REPO}"
USER_HOME="{self.home}"
install_model_retry_proxy
'''
        return self.run_bash(script, extra_env=extra_env, path_prepend=path_prepend)

    def _backup_dirs(self):
        if not self.backups_root.exists():
            return []
        return sorted(p for p in self.backups_root.iterdir() if p.name.startswith("model-proxy-"))

    def test_backup_created_with_pre_overwrite_content_before_copying_new_version(self):
        self.target_script.write_text("OLD local edit\n", encoding="utf-8")

        result = self._run_install()

        self.assertEqual(result.returncode, 0, result.stderr)
        backups = self._backup_dirs()
        self.assertEqual(len(backups), 1)
        backup_file = backups[0] / "mm-retry-proxy.py"
        self.assertTrue(backup_file.exists())
        self.assertEqual(backup_file.read_text(encoding="utf-8"), "OLD local edit\n")
        self.assertEqual(self.target_script.read_bytes(), MM_RETRY_PROXY_SOURCE.read_bytes())

    @unittest.skipUnless(_not_root(), "root 会绕过只读目录保护")
    def test_backup_mkdir_failure_aborts_before_target_is_overwritten(self):
        self.target_script.write_text("OLD local edit\n", encoding="utf-8")
        support_dir = self.home / "Library/Application Support/SuperPinkie"
        support_dir.mkdir(parents=True)
        support_dir.chmod(0o555)
        try:
            result = self._run_install()
        finally:
            support_dir.chmod(0o755)

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.target_script.read_text(encoding="utf-8"), "OLD local edit\n")
        self.assertFalse(self.backups_root.exists())

    def test_repeated_local_edits_each_get_their_own_backup_without_overwriting_prior_one(self):
        fakebin = self.root / "fakebin"
        fakebin.mkdir()
        self._write_date_stub(fakebin, self.root / "date_counter")

        self.target_script.write_text("FIRST local edit\n", encoding="utf-8")
        result1 = self._run_install(path_prepend=str(fakebin))
        self.assertEqual(result1.returncode, 0, result1.stderr)

        self.target_script.write_text("SECOND local edit\n", encoding="utf-8")
        result2 = self._run_install(path_prepend=str(fakebin))
        self.assertEqual(result2.returncode, 0, result2.stderr)

        backups = self._backup_dirs()
        self.assertEqual(len(backups), 2)
        contents = sorted((p / "mm-retry-proxy.py").read_text(encoding="utf-8") for p in backups)
        self.assertEqual(contents, ["FIRST local edit\n", "SECOND local edit\n"])
        self.assertEqual(self.target_script.read_bytes(), MM_RETRY_PROXY_SOURCE.read_bytes())


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class InstallRelayWatchdogBackupRootBoundaryTest(_TempHomeMixin, unittest.TestCase):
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
        self.target_script = self.home / ".openclaw/scripts/cle_watchdog.sh"
        self.target_script.parent.mkdir(parents=True)
        self.backups_root = self.home / "Library/Application Support/SuperPinkie/backups"

    def _run(self, extra_env=None, path_prepend=None):
        env = {"PINKIE_SKIP_LAUNCHD": "1"}
        if extra_env:
            env.update(extra_env)
        script = f'''
source "{self.harness}"
REPO_ROOT="{self.repo_root}"
USER_HOME="{self.home}"
install_relay_watchdog
'''
        return self.run_bash(script, extra_env=env, path_prepend=path_prepend)

    def _backup_dirs(self):
        if not self.backups_root.exists():
            return []
        return sorted(p for p in self.backups_root.iterdir() if p.name.startswith("relay-watchdog-"))

    def test_backup_created_with_pre_overwrite_content_before_copying_new_version(self):
        self.target_script.write_text("OLD watchdog local edit\n", encoding="utf-8")

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        backups = self._backup_dirs()
        self.assertEqual(len(backups), 1)
        backup_file = backups[0] / "cle_watchdog.sh"
        self.assertTrue(backup_file.exists())
        self.assertEqual(backup_file.read_text(encoding="utf-8"), "OLD watchdog local edit\n")
        self.assertEqual(
            self.target_script.read_text(encoding="utf-8"),
            self.source_script.read_text(encoding="utf-8"),
        )

    @unittest.skipUnless(_not_root(), "root 会绕过只读目录保护")
    def test_backup_mkdir_failure_aborts_before_target_is_overwritten(self):
        self.target_script.write_text("OLD watchdog local edit\n", encoding="utf-8")
        support_dir = self.home / "Library/Application Support/SuperPinkie"
        support_dir.mkdir(parents=True)
        support_dir.chmod(0o555)
        try:
            result = self._run()
        finally:
            support_dir.chmod(0o755)

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.target_script.read_text(encoding="utf-8"), "OLD watchdog local edit\n")
        self.assertFalse(self.backups_root.exists())

    def test_repeated_local_edits_each_get_their_own_backup_without_overwriting_prior_one(self):
        fakebin = self.root / "fakebin"
        fakebin.mkdir()
        self._write_date_stub(fakebin, self.root / "date_counter")

        self.target_script.write_text("FIRST watchdog edit\n", encoding="utf-8")
        result1 = self._run(path_prepend=str(fakebin))
        self.assertEqual(result1.returncode, 0, result1.stderr)

        self.target_script.write_text("SECOND watchdog edit\n", encoding="utf-8")
        result2 = self._run(path_prepend=str(fakebin))
        self.assertEqual(result2.returncode, 0, result2.stderr)

        backups = self._backup_dirs()
        self.assertEqual(len(backups), 2)
        contents = sorted((p / "cle_watchdog.sh").read_text(encoding="utf-8") for p in backups)
        self.assertEqual(contents, ["FIRST watchdog edit\n", "SECOND watchdog edit\n"])
        self.assertEqual(
            self.target_script.read_text(encoding="utf-8"),
            self.source_script.read_text(encoding="utf-8"),
        )


if __name__ == "__main__":
    unittest.main()
