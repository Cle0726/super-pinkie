"""Boundary tests for desktop/macos/build.sh's CuaDriver.app identity guard.

The notarized-app guard (see build.sh, "Verify the complete notarized app")
rejects a downloaded cua-driver release unless its CuaDriver.app passes:
the embedded binary is present and executable, its code signature
verifies, its bundle identifier is "com.trycua.driver", and its Team ID
matches. This slices the exact guard out of the real script (by locating
unique literal markers) and runs it under `bash -c` against a staged fake
CuaDriver.app packaged the same way the real release archive is
(cua-driver-rs-<version>-darwin-universal/CuaDriver.app), asserting the
four known failure modes (missing app, bundle id mismatch, invalid
signature, not executable) are rejected with a clear error.

Pure additions: no production code is touched. Each run is isolated under
a throwaway temp dir (including TMPDIR for the guard's own mktemp), so
nothing here touches a real App bundle, the user's real home directory,
or port 18789. This script is macOS-only (real codesign/PlistBuddy), so
the whole file is gated to darwin.
"""
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
BUILD_SCRIPT = REPO / "desktop/macos/build.sh"

IS_DARWIN = sys.platform == "darwin"

INFO_PLIST_TEMPLATE = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleIdentifier</key>
\t<string>{bundle_id}</string>
\t<key>CFBundleExecutable</key>
\t<string>cua-driver</string>
</dict>
</plist>
"""

CUA_DRIVER_SCRIPT_TEMPLATE = """#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "cua-driver {version}"
fi
"""


def _verify_snippet():
    text = BUILD_SCRIPT.read_text(encoding="utf-8")
    start_marker = "# Verify the complete notarized app, not only a bare executable. macOS TCC is"
    start = text.index(start_marker)
    end = text.index("\nfi\n", start) + len("\nfi\n")
    return text[start:end]


def _read_build_var(name):
    text = BUILD_SCRIPT.read_text(encoding="utf-8")
    match = re.search(r'^' + re.escape(name) + r'="([^"]+)"', text, re.MULTILINE)
    assert match, f"{name} not found in build.sh"
    return match.group(1)


@unittest.skipUnless(IS_DARWIN, "CuaDriver.app identity guard is macOS-only (codesign/PlistBuddy)")
class CuaDriverIdentityBoundaryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-cuadriver-test-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.version = _read_build_var("CUA_DRIVER_VERSION")
        self.team_id = _read_build_var("CUA_DRIVER_TEAM_ID")

    def _stage_app(self, staging_dir, *, include_app=True, executable=True, bundle_id="com.trycua.driver"):
        if not include_app:
            return
        app = staging_dir / "CuaDriver.app"
        macos_dir = app / "Contents" / "MacOS"
        macos_dir.mkdir(parents=True)
        (app / "Contents" / "Info.plist").write_text(
            INFO_PLIST_TEMPLATE.format(bundle_id=bundle_id), encoding="utf-8"
        )
        bin_path = macos_dir / "cua-driver"
        bin_path.write_text(
            CUA_DRIVER_SCRIPT_TEMPLATE.format(version=self.version), encoding="utf-8"
        )
        bin_path.chmod(0o755 if executable else 0o644)

    def _sign_app(self, staging_dir):
        app = staging_dir / "CuaDriver.app"
        subprocess.run(
            ["codesign", "--force", "--deep", "--sign", "-", str(app)],
            check=True, capture_output=True, text=True,
        )

    def _build_archive(self, *, include_app=True, executable=True, bundle_id="com.trycua.driver", signed=False):
        staging_root = self.root / "staging"
        staging_root.mkdir()
        top_dir_name = f"cua-driver-rs-{self.version}-darwin-universal"
        top_dir = staging_root / top_dir_name
        top_dir.mkdir()
        self._stage_app(top_dir, include_app=include_app, executable=executable, bundle_id=bundle_id)
        if signed:
            self._sign_app(top_dir)
        archive_path = self.root / "cua-driver.tar.gz"
        with tarfile.open(archive_path, "w:gz") as tar:
            tar.add(top_dir, arcname=top_dir_name)
        return archive_path

    def _run_guard(self, archive_path):
        tmp_root = self.root / "bash-tmp"
        tmp_root.mkdir(exist_ok=True)
        env = dict(os.environ)
        env["TMPDIR"] = str(tmp_root)
        script = (
            "set -euo pipefail\n"
            f'CUA_DRIVER_VERSION="{self.version}"\n'
            f'CUA_DRIVER_TEAM_ID="{self.team_id}"\n'
            f'CUA_DRIVER_ARCHIVE_SOURCE="{archive_path}"\n'
            + _verify_snippet()
        )
        return subprocess.run(
            ["bash", "-c", script],
            cwd=self.root, env=env, capture_output=True, text=True, timeout=30,
        )

    # app 缺失：压包里没有 CuaDriver.app，可执行文件不存在。
    def test_missing_app_is_rejected(self):
        archive = self._build_archive(include_app=False)
        result = self._run_guard(archive)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("error: CuaDriver.app 的版本、签名或身份校验失败", result.stderr)

    # 不可执行：文件存在但没有执行位。
    def test_not_executable_is_rejected(self):
        archive = self._build_archive(executable=False)
        result = self._run_guard(archive)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("error: CuaDriver.app 的版本、签名或身份校验失败", result.stderr)

    # 签名无效：可执行且存在，但未签名，codesign --verify 应失败。
    def test_invalid_signature_is_rejected(self):
        archive = self._build_archive(signed=False)
        result = self._run_guard(archive)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("error: CuaDriver.app 的版本、签名或身份校验失败", result.stderr)

    # bundle id 不匹配：执行位、签名都正常，仅 CFBundleIdentifier 错。
    def test_bundle_id_mismatch_is_rejected(self):
        archive = self._build_archive(bundle_id="com.example.not-trycua", signed=True)
        result = self._run_guard(archive)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("error: CuaDriver.app 的版本、签名或身份校验失败", result.stderr)


if __name__ == "__main__":
    unittest.main()
