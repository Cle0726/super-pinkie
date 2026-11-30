"""Boundary tests for desktop/macos/build.sh signing, Python probe, curl
preflight, and the explicit non-notarization contract.

Slices exact blocks from desktop/macos/build.sh by unique literal markers and
runs them under /bin/bash in isolated temp dirs with stubbed HOME/PATH (never
touching /Applications/超級碧琪.app, real $HOME, or :18789). Bash subprocess
tests are darwin-only; the static notarization contract runs cross-platform.
"""
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
BUILD_SCRIPT = REPO / "desktop/macos/build.sh"
WORKFLOWS_DIR = REPO / ".github/workflows"
IS_DARWIN = sys.platform == "darwin"

_SANITIZED_ENV = (
    "PINKIE_GUARD_SIGNING_KEY_FILE",
    "PINKIE_RELEASE_BUILD",
    "PINKIE_CODESIGN_IDENTITY",
    "PINKIE_PYTHON_BIN",
    "PINKIE_BUILD_DIR",
    "PINKIE_APP_PATH",
    "PINKIE_STATE_ROOT",
    "PINKIE_CUA_DRIVER_CACHE_DIR",
    "XDG_CACHE_HOME",
    "XDG_CONFIG_HOME",
)


def _build_text():
    return BUILD_SCRIPT.read_text(encoding="utf-8")


def _slice_block(start_marker, end_marker="\nfi\n", *, end_after=None):
    text = _build_text()
    start = text.index(start_marker)
    search_from = text.index(end_after, start) if end_after else start
    end = text.index(end_marker, search_from) + len(end_marker)
    return text[start:end]


def _write_script(path, content, mode=0o755):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    path.chmod(mode)
    return path


class _IsolatedBashMixin:
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-build-boundary-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        self.tmpdir = self.root / "tmp"
        self.home.mkdir()
        self.tmpdir.mkdir()

    def _run_bash(self, script, *, path_value, extra_env=None):
        env = dict(os.environ)
        for key in _SANITIZED_ENV:
            env.pop(key, None)
        env["HOME"] = str(self.home)
        env["TMPDIR"] = str(self.tmpdir)
        env["PATH"] = path_value
        if extra_env:
            env.update(extra_env)
        return subprocess.run(
            ["/bin/bash", "-c", "set -euo pipefail\n" + script],
            cwd=self.root, env=env, capture_output=True, text=True, timeout=30,
        )


@unittest.skipUnless(IS_DARWIN, "desktop/macos/build.sh subprocess tests are macOS-only")
class ReleaseSigningKeyGuardBoundaryTest(_IsolatedBashMixin, unittest.TestCase):
    EXPECTED_ERR = "正式版打包缺少防护签名私钥（PINKIE_GUARD_SIGNING_KEY_FILE）"

    def setUp(self):
        super().setUp()
        self.snippet = _slice_block('if [[ -n "${PINKIE_GUARD_SIGNING_KEY_FILE:-}" ]]; then')
        self.runtime_root = self.root / "runtime"
        self.contents = self.root / "App.app/Contents"
        self.super_pinkie_dir = self.contents / "Resources/SuperPinkie"
        self.super_pinkie_dir.mkdir(parents=True)
        self.fake_repo = self.root / "repo"
        self.fake_repo.mkdir()
        self.node_log = self.root / "node-invocations.log"
        _write_script(
            self.runtime_root / "bin/node",
            "#!/bin/bash\nset -euo pipefail\n"
            '[[ -f "$4" ]] || { echo "missing key file: $4" >&2; exit 2; }\n'
            f'for arg in "$@"; do printf "%s\\n" "$arg" >> "{self.node_log}"; done\n',
        )

    def _run_guard(self, *, channel="release", release_build="1", key_file=None):
        extra_env = {"PINKIE_RELEASE_BUILD": release_build}
        if key_file is not None:
            extra_env["PINKIE_GUARD_SIGNING_KEY_FILE"] = str(key_file)
        script = (
            f'RUNTIME_ROOT="{self.runtime_root}"\nREPO_ROOT="{self.fake_repo}"\n'
            f'CONTENTS="{self.contents}"\nGUARD_CHANNEL="{channel}"\n' + self.snippet
        )
        return self._run_bash(script, path_value="/usr/bin:/bin", extra_env=extra_env)

    def test_release_build_without_or_empty_key_exits_1_before_writing_output(self):
        for label, key_value in (("unset", None), ("empty", "")):
            with self.subTest(key=label):
                result = self._run_guard(channel="release", release_build="1", key_file=key_value)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertIn(self.EXPECTED_ERR, result.stderr)
                self.assertFalse(self.node_log.exists())
                self.assertEqual(list(self.super_pinkie_dir.iterdir()), [])

    def test_release_build_with_valid_key_file_passes_and_invokes_guard_sign(self):
        key_file = self.root / "guard-signing-key.pem"
        key_file.write_text("FAKE-PRIVATE-KEY\n", encoding="utf-8")
        result = self._run_guard(channel="release", release_build="1", key_file=key_file)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            self.node_log.read_text(encoding="utf-8").splitlines(),
            [str(self.fake_repo / "installer/guard/guard.mjs"), "sign", str(self.super_pinkie_dir), str(key_file)],
        )


@unittest.skipUnless(IS_DARWIN, "desktop/macos/build.sh subprocess tests are macOS-only")
class SignIdentityCodesignBranchBoundaryTest(_IsolatedBashMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.snippet = _slice_block('SIGN_IDENTITY="${PINKIE_CODESIGN_IDENTITY:--}"')
        self.fakebin = self.root / "fakebin"
        self.codesign_log = self.root / "codesign.log"
        self.app_path = self.root / "超級碧琪.app"
        self.app_path.mkdir()
        _write_script(
            self.fakebin / "codesign",
            "#!/bin/bash\n"
            f'printf "__CALL__\\n" >> "{self.codesign_log}"\n'
            f'for arg in "$@"; do printf "%s\\n" "$arg" >> "{self.codesign_log}"; done\n',
        )

    def _run_codesign_block(self, identity=None):
        extra_env = {"PINKIE_CODESIGN_IDENTITY": identity} if identity is not None else {}
        result = self._run_bash(
            f'APP_PATH="{self.app_path}"\n' + self.snippet,
            path_value=str(self.fakebin), extra_env=extra_env,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        raw = self.codesign_log.read_text(encoding="utf-8")
        return [chunk.splitlines() for chunk in raw.split("__CALL__\n") if chunk]

    def test_adhoc_identity_invokes_codesign_twice_with_designated_requirement(self):
        for label, identity in (("explicit-dash", "-"), ("unset-default", None)):
            with self.subTest(identity=label):
                self.codesign_log.unlink(missing_ok=True)
                calls = self._run_codesign_block(identity=identity)
                self.assertEqual(len(calls), 2, calls)
                self.assertEqual(calls[0], ["--force", "--deep", "--options", "runtime", "--sign", "-", str(self.app_path)])
                self.assertEqual(
                    calls[1],
                    [
                        "--force", "--options", "runtime", "--sign", "-",
                        "--requirements", '=designated => identifier "com.cle0726.super-pinkie"',
                        str(self.app_path),
                    ],
                )

    def test_custom_developer_id_invokes_codesign_once_and_skips_adhoc_requirement(self):
        dev_id = "Developer ID Application: Test (TEAM123456)"
        calls = self._run_codesign_block(identity=dev_id)
        self.assertEqual(len(calls), 1, calls)
        self.assertEqual(calls[0], ["--force", "--deep", "--options", "runtime", "--sign", dev_id, str(self.app_path)])
        flat = [arg for call in calls for arg in call]
        self.assertNotIn("--requirements", flat)
        self.assertFalse(any("=designated => identifier" in arg for arg in flat))


@unittest.skipUnless(IS_DARWIN, "desktop/macos/build.sh subprocess tests are macOS-only")
class PythonDriverProbeChainBoundaryTest(_IsolatedBashMixin, unittest.TestCase):
    EXPECTED_ERR = "error: 构建机没有同时带 edge-tts 的 Python；可通过 PINKIE_PYTHON_BIN 指定"

    def setUp(self):
        super().setUp()
        self.snippet = _slice_block(
            'PYTHON_DRIVER="${PINKIE_PYTHON_BIN:-}"',
            end_after='if [[ -z "$PYTHON_DRIVER" || ! -x "$PYTHON_DRIVER" ]]; then',
        )
        self.fakebin = self.root / "fakebin"
        self.fakebin.mkdir()
        self.workbuddy_python = self.home / ".workbuddy/binaries/python/envs/default/bin/python"

    @staticmethod
    def _make_fake_python(path, *, has_edge_tts, executable=True):
        body = (
            "#!/bin/sh\n"
            'if [ "${1:-}" = "-c" ] && [ "${2:-}" = "import edge_tts" ]; then\n'
            f"  exit {0 if has_edge_tts else 1}\n"
            "fi\nexit 2\n"
        )
        return _write_script(path, body, mode=0o755 if executable else 0o644)

    def _run_probe(self, *, pinkie_python_bin=None):
        extra_env = {"PINKIE_PYTHON_BIN": str(pinkie_python_bin)} if pinkie_python_bin is not None else {}
        return self._run_bash(
            self.snippet + 'printf "SELECTED=%s\\n" "$PYTHON_DRIVER"\n',
            path_value=str(self.fakebin), extra_env=extra_env,
        )

    def test_skips_candidate_without_edge_tts_and_picks_first_valid_candidate(self):
        self._make_fake_python(self.workbuddy_python, has_edge_tts=False, executable=True)
        fallback_py = self._make_fake_python(self.fakebin / "python3", has_edge_tts=True, executable=True)
        result = self._run_probe()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), f"SELECTED={fallback_py}")

    def test_prefers_workbuddy_candidate_when_executable_and_has_edge_tts(self):
        self._make_fake_python(self.workbuddy_python, has_edge_tts=True, executable=True)
        self._make_fake_python(self.fakebin / "python3", has_edge_tts=True, executable=True)
        result = self._run_probe()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), f"SELECTED={self.workbuddy_python}")

    def test_skips_non_executable_workbuddy_candidate_for_valid_python3(self):
        self._make_fake_python(self.workbuddy_python, has_edge_tts=True, executable=False)
        fallback_py = self._make_fake_python(self.fakebin / "python3", has_edge_tts=True, executable=True)
        result = self._run_probe()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), f"SELECTED={fallback_py}")

    def test_rejects_non_executable_pinkie_python_bin(self):
        non_exec = self._make_fake_python(self.root / "override-py", has_edge_tts=True, executable=False)
        self._make_fake_python(self.fakebin / "python3", has_edge_tts=True, executable=True)
        result = self._run_probe(pinkie_python_bin=non_exec)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn(self.EXPECTED_ERR, result.stderr)

    def test_exits_1_when_no_candidate_satisfies_executable_and_edge_tts(self):
        empty_result = self._run_probe()
        self.assertEqual(empty_result.returncode, 1, empty_result.stderr)
        self.assertIn(self.EXPECTED_ERR, empty_result.stderr)

        self._make_fake_python(self.workbuddy_python, has_edge_tts=False, executable=True)
        self._make_fake_python(self.fakebin / "python3", has_edge_tts=False, executable=True)
        no_tts_result = self._run_probe()
        self.assertEqual(no_tts_result.returncode, 1, no_tts_result.stderr)
        self.assertIn(self.EXPECTED_ERR, no_tts_result.stderr)


@unittest.skipUnless(IS_DARWIN, "desktop/macos/build.sh subprocess tests are macOS-only")
class MissingCurlPreflightBoundaryTest(_IsolatedBashMixin, unittest.TestCase):
    EXPECTED_ERR = "error: 构建机没有 curl，无法获取桌面执行器"

    def setUp(self):
        super().setUp()
        self.snippet = _slice_block('if [[ ! -f "$CUA_DRIVER_ARCHIVE_SOURCE" ]] \\')
        self.no_curl_bin = self.root / "no-curl-bin"
        self.no_curl_bin.mkdir()
        for tool in ("/usr/bin/shasum", "/usr/bin/awk", "/bin/mkdir", "/bin/chmod", "/bin/mv"):
            src = Path(tool)
            (self.no_curl_bin / src.name).symlink_to(src)

    def _run_cua_download_guard(self, cache_dir, archive_path):
        script = (
            f'CUA_CACHE_DIR="{cache_dir}"\n'
            f'CUA_DRIVER_ARCHIVE_SOURCE="{archive_path}"\n'
            'CUA_DRIVER_SHA256="0000000000000000000000000000000000000000000000000000000000000000"\n'
            'CUA_DRIVER_URL="https://example.invalid/cua-driver.tar.gz"\n'
            + self.snippet
        )
        return self._run_bash(script, path_value=str(self.no_curl_bin))

    def test_missing_curl_exits_1_before_creating_cache_dir_or_files(self):
        cache_dir = self.root / "cua-cache/0.22.0"
        result = self._run_cua_download_guard(cache_dir, cache_dir / "cua-driver.tar.gz")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn(self.EXPECTED_ERR, result.stderr)
        self.assertFalse(cache_dir.exists())

    def test_missing_curl_on_checksum_mismatch_leaves_existing_archive_untouched(self):
        cache_dir = self.root / "cua-cache/0.22.0"
        cache_dir.mkdir(parents=True)
        archive_path = cache_dir / "cua-driver.tar.gz"
        archive_path.write_bytes(b"stale-archive-bytes")
        result = self._run_cua_download_guard(cache_dir, archive_path)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn(self.EXPECTED_ERR, result.stderr)
        self.assertEqual(archive_path.read_bytes(), b"stale-archive-bytes")
        self.assertEqual(list(cache_dir.iterdir()), [archive_path])


class MacosNonNotarizationContractTest(unittest.TestCase):
    FORBIDDEN_NOTARIZATION_RE = re.compile(r"\b(?:notarytool|altool|stapler)\b", re.IGNORECASE)

    def test_build_script_and_macos_workflows_do_not_half_wire_notarization(self):
        macos_workflows = sorted(WORKFLOWS_DIR.glob("macos*.yml"))
        self.assertIn(WORKFLOWS_DIR / "macos-webkit.yml", macos_workflows)

        targets = [
            BUILD_SCRIPT,
            *macos_workflows,
            WORKFLOWS_DIR / "release.yml",
            WORKFLOWS_DIR / "release-candidate.yml",
        ]
        for path in targets:
            self.assertTrue(path.is_file(), f"expected file to exist: {path}")
            match = self.FORBIDDEN_NOTARIZATION_RE.search(path.read_text(encoding="utf-8"))
            if match is not None:
                self.fail(
                    f"unexpected notarization reference {match.group(0)!r} in {path.relative_to(REPO)}; "
                    "Super Pinkie macOS packaging currently has an explicit non-notarization contract"
                )

    def test_build_script_archives_directly_after_codesign_verify(self):
        text = _build_text()
        verify_idx = text.index('codesign --verify --deep --strict "$APP_PATH"')
        ditto_idx = text.index(
            'ditto -c -k --sequesterRsrc --keepParent "$APP_PATH" "$ARCHIVE_TEMP"',
            verify_idx,
        )
        between = text[verify_idx:ditto_idx]
        self.assertNotIn("xcrun", between)
        self.assertIsNone(self.FORBIDDEN_NOTARIZATION_RE.search(between))


if __name__ == "__main__":
    unittest.main()
