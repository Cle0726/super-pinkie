"""Boundary tests for macOS plist/manifest sed substitutions, lsof PID parsing,
and the cle-pkg-mac sed JSON field extractor.

Pure test addition (no production code modified). Cross-platform placeholder
set-equality contracts run on every OS; macOS bash/BSD sed subprocess tests are
gated to Darwin and run inside isolated tempfile.TemporaryDirectory() roots
without touching /Applications/超級碧琪.app, real $HOME, or port 18789.
"""

import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
DETACHED_UPDATE = REPO / "installer/macos/detached-update.sh"
BUILD_SCRIPT = REPO / "desktop/macos/build.sh"
INSTALL_FULL = REPO / "install-full.sh"
CLE_PKG_LIB = REPO / "tools/cle-pkg-mac/lib.sh"
RUNTIME_MANIFEST_IN = REPO / "desktop/macos/runtime-manifest.json.in"
INFO_PLIST_IN = REPO / "desktop/macos/Info.plist.in"
TTS_PLIST_IN = REPO / "installer/macos/com.super-pinkie.tts.plist.in"
REAPPLY_PLIST_IN = REPO / "installer/macos/com.super-pinkie.reapply.plist.in"
VERSION_FILE = REPO / "VERSION"

IS_DARWIN = sys.platform == "darwin"
PLACEHOLDER_RE = re.compile(r"@[A-Z_]+@")
SED_TARGET_RE = re.compile(r'-e\s+"s([^\s\\])(@[A-Z_]+@)\1')


def _extract_shell_function(script_path: Path, func_name: str) -> str:
    text = script_path.read_text(encoding="utf-8")
    match = re.search(rf"(?m)^{re.escape(func_name)}\(\)\s*\{{.*?\n\}}", text, re.DOTALL)
    assert match is not None, f"{func_name}() not found in {script_path}"
    return match.group(0)


def _extract_sed_block(script_path: Path, template_name: str) -> str:
    text = script_path.read_text(encoding="utf-8")
    pattern = (
        rf'(?m)^[ \t]*sed \\\n(?:[ \t]+[^\n]*\\\n)+'
        rf'[ \t]+[^\n]*{re.escape(template_name)}"[^\n]*$'
    )
    matches = re.findall(pattern, text)
    assert len(matches) == 1, f"expected 1 sed block for {template_name} in {script_path}"
    return matches[0]


def _run_bash(script: str, *, cwd: Path, home: Path, extra_env=None, path_prepend=None):
    env = dict(os.environ, HOME=str(home), TMPDIR=str(cwd))
    if path_prepend is not None:
        env["PATH"] = f"{path_prepend}:/usr/bin:/bin"
    if extra_env:
        env.update(extra_env)
    return subprocess.run(
        ["/bin/bash", "-c", script],
        cwd=cwd, env=env, capture_output=True, text=True, encoding="utf-8", timeout=30,
    )


class _TempDirMixin:
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-plist-sed-lsof-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        self.home.mkdir()


class PlaceholderContractTest(unittest.TestCase):
    """Cross-platform static set-equality contract: template placeholders == script sed -e."""

    def _assert_contract(self, script_path: Path, template_path: Path, required: set[str]):
        sed_block = _extract_sed_block(script_path, template_path.name)
        sed_list = [m.group(2) for m in SED_TARGET_RE.finditer(sed_block)]
        sed_set = set(sed_list)
        tpl_set = set(PLACEHOLDER_RE.findall(template_path.read_text(encoding="utf-8")))

        self.assertEqual(len(sed_list), len(sed_set), f"duplicate sed targets in {script_path}")
        self.assertTrue(required.issubset(tpl_set), f"missing required placeholders in {template_path}")
        self.assertEqual(
            tpl_set ^ sed_set, set(),
            f"placeholder drift for {template_path.name}: template={sorted(tpl_set)}, sed={sorted(sed_set)}",
        )

    def test_runtime_manifest_placeholders_match_build_sh_sed_flags(self):
        self._assert_contract(
            BUILD_SCRIPT, RUNTIME_MANIFEST_IN,
            {"@ARCH@", "@NODE_VERSION@", "@NPM_VERSION@",
             "@OPENCLAW_VERSION@", "@CUA_DRIVER_VERSION@", "@PYTHON_VERSION@"},
        )

    def test_info_plist_placeholders_match_build_sh_sed_flags(self):
        self._assert_contract(BUILD_SCRIPT, INFO_PLIST_IN, {"@VERSION@"})

    def test_tts_plist_placeholders_match_install_full_sed_flags(self):
        self._assert_contract(INSTALL_FULL, TTS_PLIST_IN, {"@PYTHON@", "@SERVER@"})

    def test_reapply_plist_placeholders_match_install_full_sed_flags(self):
        self._assert_contract(INSTALL_FULL, REAPPLY_PLIST_IN, {"@APPLY_SCRIPT@", "@APP_PATH@"})


@unittest.skipUnless(IS_DARWIN, "detached-update.sh lsof/sed pipeline is macOS-only")
class GatewayListenerPidsBoundaryTest(_TempDirMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.fakebin = self.root / "fakebin"
        self.fakebin.mkdir()
        self.args_log = self.root / "lsof-args.log"
        fn_src = _extract_shell_function(DETACHED_UPDATE, "gateway_listener_pids")
        self.assertEqual(fn_src.count("/usr/sbin/lsof"), 1)
        # Redirect absolute /usr/sbin/lsof to fakebin/lsof so real port 18789 is never probed.
        self.fn_harness = fn_src.replace("/usr/sbin/lsof", "lsof", 1)

    def _run_with_stub_lsof(self, stdout_text: str, stderr_text: str = "", exit_code: int = 0):
        out_file, err_file = self.root / "lsof.stdout", self.root / "lsof.stderr"
        out_file.write_text(stdout_text, encoding="utf-8")
        err_file.write_text(stderr_text, encoding="utf-8")
        stub = self.fakebin / "lsof"
        stub.write_text(
            f'#!/bin/bash\nprintf "%s\\n" "$*" > "{self.args_log}"\n'
            f'cat "{out_file}"\ncat "{err_file}" >&2\nexit {exit_code}\n',
            encoding="utf-8",
        )
        stub.chmod(0o755)
        return _run_bash(
            f"set -eu\n{self.fn_harness}\ngateway_listener_pids\n",
            cwd=self.root, home=self.home, extra_env={"LC_ALL": "C"}, path_prepend=str(self.fakebin),
        )

    def test_zero_listeners_returns_empty_output(self):
        for exit_code in (1, 0):
            with self.subTest(lsof_exit_code=exit_code):
                res = self._run_with_stub_lsof("", exit_code=exit_code)
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertEqual(res.stdout, "")
                self.assertEqual(res.stderr, "")
                self.assertEqual(
                    self.args_log.read_text(encoding="utf-8").strip(),
                    "-nP -a -iTCP:18789 -sTCP:LISTEN -Fp",
                )

    def test_multiple_pids_mixed_with_non_p_fields_and_duplicates(self):
        lsof_output = (
            "p4201\nf12\ncnode\ntIPv4\nn127.0.0.1:18789\n"
            "p4201\nf13\nn[::1]:18789\n"
            "p905\nf21\ncnode\nn*:18789\nxp7777\np12345\n"
        )
        res = self._run_with_stub_lsof(
            lsof_output, stderr_text="lsof: WARNING: simulated notice\n", exit_code=0,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stderr, "")
        self.assertEqual(res.stdout.splitlines(), ["12345", "4201", "905"])

    def test_non_p_fields_only_returns_empty_output(self):
        res = self._run_with_stub_lsof("f12\ncnode\nn127.0.0.1:18789\n")
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout, "")


@unittest.skipUnless(IS_DARWIN, "desktop/macos/build.sh sed substitutions are macOS-only")
class BuildSedSubstitutionBoundaryTest(_TempDirMixin, unittest.TestCase):
    def test_info_plist_version_sed_substitution_produces_valid_plist(self):
        sed_block = _extract_sed_block(BUILD_SCRIPT, INFO_PLIST_IN.name)
        repo_version = VERSION_FILE.read_text(encoding="utf-8").strip()

        for version in (repo_version, "2.9.42-rc.1"):
            with self.subTest(version=version):
                contents_dir = self.root / f"contents-{version}"
                contents_dir.mkdir()
                script = (
                    f'set -euo pipefail\nSCRIPT_DIR="{REPO / "desktop/macos"}"\n'
                    f'CONTENTS="{contents_dir}"\nVERSION="{version}"\n{sed_block}\n'
                )
                res = _run_bash(script, cwd=self.root, home=self.home)
                self.assertEqual(res.returncode, 0, res.stderr)

                raw_bytes = (contents_dir / "Info.plist").read_bytes()
                self.assertEqual(PLACEHOLDER_RE.findall(raw_bytes.decode("utf-8")), [])
                parsed = plistlib.loads(raw_bytes)
                self.assertEqual(parsed["CFBundleShortVersionString"], version)
                self.assertEqual(parsed["CFBundleVersion"], version)
                self.assertEqual(parsed["CFBundleIdentifier"], "com.cle0726.super-pinkie")

    def test_runtime_manifest_all_six_placeholders_produce_valid_json(self):
        sed_block = _extract_sed_block(BUILD_SCRIPT, RUNTIME_MANIFEST_IN.name)
        runtime_root = self.root / "runtime"
        runtime_root.mkdir()
        expected_arch = subprocess.check_output(["uname", "-m"], text=True).strip()
        versions = {
            "NODE_VERSION": "22.14.0",
            "NPM_VERSION": "10.9.2",
            "OPENCLAW_VERSION": "2026.11.30-beta.1",
            "CUA_DRIVER_VERSION": "0.22.0",
            "PYTHON_VERSION": "3.12.8",
        }
        assignments = "\n".join(f'{k}="{v}"' for k, v in versions.items())
        script = (
            f'set -euo pipefail\nSCRIPT_DIR="{REPO / "desktop/macos"}"\n'
            f'RUNTIME_ROOT="{runtime_root}"\n{assignments}\n{sed_block}\n'
        )
        res = _run_bash(script, cwd=self.root, home=self.home)
        self.assertEqual(res.returncode, 0, res.stderr)

        raw_text = (runtime_root / "runtime-manifest.json").read_text(encoding="utf-8")
        self.assertEqual(PLACEHOLDER_RE.findall(raw_text), [])
        self.assertEqual(json.loads(raw_text), {
            "architecture": expected_arch,
            "node": versions["NODE_VERSION"],
            "npm": versions["NPM_VERSION"],
            "openclaw": versions["OPENCLAW_VERSION"],
            "cuaDriver": versions["CUA_DRIVER_VERSION"],
            "python": versions["PYTHON_VERSION"],
            "configuration": "external-user-state",
        })


@unittest.skipUnless(IS_DARWIN, "install-full.sh plist sed substitutions are macOS-only")
class InstallFullPlistSedBoundaryTest(_TempDirMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.staged_repo = self.root / "My Repo Dir/super pinkie"
        staged_installer = self.staged_repo / "installer/macos"
        staged_installer.mkdir(parents=True)
        shutil.copy2(TTS_PLIST_IN, staged_installer / TTS_PLIST_IN.name)
        shutil.copy2(REAPPLY_PLIST_IN, staged_installer / REAPPLY_PLIST_IN.name)

    def test_tts_plist_sed_handles_spaces_and_slashes_in_paths(self):
        sed_block = _extract_sed_block(INSTALL_FULL, TTS_PLIST_IN.name)
        venv_root = self.root / "Application Support/Super Pinkie/venv"
        out_plist = self.root / "com.super-pinkie.tts.plist"
        script = (
            f'set -euo pipefail\nREPO_ROOT="{self.staged_repo}"\n'
            f'VENV_ROOT="{venv_root}"\nTTS_PLIST="{out_plist}"\n{sed_block}\n'
        )
        res = _run_bash(script, cwd=self.root, home=self.home)
        self.assertEqual(res.returncode, 0, res.stderr)

        raw_bytes = out_plist.read_bytes()
        self.assertEqual(PLACEHOLDER_RE.findall(raw_bytes.decode("utf-8")), [])
        parsed = plistlib.loads(raw_bytes)
        self.assertEqual(parsed["Label"], "com.super-pinkie.tts")
        self.assertEqual(
            parsed["ProgramArguments"],
            [f"{venv_root}/bin/python", f"{self.staged_repo}/services/tts/edge_tts_server.py", "18888"],
        )

    def test_reapply_plist_sed_handles_spaces_slashes_and_unicode_app_path(self):
        sed_block = _extract_sed_block(INSTALL_FULL, REAPPLY_PLIST_IN.name)
        target_app = self.root / "User Apps/超級碧琪.app"
        out_plist = self.root / "com.super-pinkie.reapply.plist"
        script = (
            f'set -euo pipefail\nREPO_ROOT="{self.staged_repo}"\n'
            f'TARGET_APP="{target_app}"\nUPDATE_PLIST="{out_plist}"\n{sed_block}\n'
        )
        res = _run_bash(script, cwd=self.root, home=self.home)
        self.assertEqual(res.returncode, 0, res.stderr)

        raw_bytes = out_plist.read_bytes()
        self.assertEqual(PLACEHOLDER_RE.findall(raw_bytes.decode("utf-8")), [])
        parsed = plistlib.loads(raw_bytes)
        self.assertEqual(parsed["Label"], "com.super-pinkie.reapply")
        self.assertEqual(
            parsed["ProgramArguments"],
            ["/usr/bin/env", "bash", f"{self.staged_repo}/installer/macos/apply-theme.sh"],
        )
        self.assertEqual(parsed["EnvironmentVariables"]["PINKIE_APP_PATH"], str(target_app))


@unittest.skipUnless(IS_DARWIN, "tools/cle-pkg-mac/lib.sh BSD sed extractor is macOS-only")
class ClePkgLibJsonExtractorBoundaryTest(_TempDirMixin, unittest.TestCase):
    def _extract_field(self, json_path: Path, key: str) -> str:
        script = f'set -eu\nsource "{CLE_PKG_LIB}"\ncle_info_field "{json_path}" "{key}"\n'
        res = _run_bash(script, cwd=self.root, home=self.home, extra_env={"LC_ALL": "C"})
        self.assertEqual(res.returncode, 0, res.stderr)
        return res.stdout.rstrip("\n")

    def _write_valid_json(self, name: str, body: str) -> Path:
        json.loads(body)  # confirm fixture is valid JSON before feeding to sed
        path = self.root / name
        path.write_text(body, encoding="utf-8")
        return path

    def test_whitespace_variations_do_not_break_extraction(self):
        cases = [
            ("compact.json", '{"core":"cle","channel":"release","version":"2.5.54"}\n', "release"),
            ("tabs.json", '{  "core"\t:\t "cle" ,   "channel"   :   "dev"  }\n', "dev"),
            ("multi.json", '{\n  "guard": false,\n  "channel"   :   "release",\n  "core"\t:\t"cle"\n}\n', "release"),
        ]
        for name, body, channel in cases:
            with self.subTest(case=name):
                p = self._write_valid_json(name, body)
                self.assertEqual(self._extract_field(p, "core"), "cle")
                self.assertEqual(self._extract_field(p, "channel"), channel)

    def test_reordered_keys_and_prefix_similar_keys_extract_exact_values(self):
        reordered = self._write_valid_json(
            "reordered.json",
            '{"coreVersion":"9.9.9","version":"2.5.54","core":"cle","guard":false,"channel":"release"}\n',
        )
        self.assertEqual(self._extract_field(reordered, "core"), "cle")
        self.assertEqual(self._extract_field(reordered, "coreVersion"), "9.9.9")
        self.assertEqual(self._extract_field(reordered, "channel"), "release")

        duplicated = self._write_valid_json(
            "duplicated.json",
            '{\n  "core": "cle",\n  "nested": {\n    "core": "shadowed"\n  }\n}\n',
        )
        self.assertEqual(self._extract_field(duplicated, "core"), "cle")

    def test_special_characters_in_other_keys_do_not_break_extraction(self):
        special_multi = self._write_valid_json(
            "special-multi.json",
            "{\n"
            '  "endpoint": "https://relay.example.com/v1?a=1&b=2|3",\n'
            '  "note": "超級碧琪 / regex .*+?[0-9](x)^$ \\\\ \\"quoted\\"",\n'
            '  "core": "cle",\n'
            '  "channel": "release"\n'
            "}\n",
        )
        self.assertEqual(self._extract_field(special_multi, "core"), "cle")
        self.assertEqual(self._extract_field(special_multi, "channel"), "release")

        special_inline = self._write_valid_json(
            "special-inline.json",
            '{"note":"超級碧琪 / a|b & c:d .*?[0-9] \\"hi\\"","core":"cle",'
            '"endpoint":"https://example.com/v1?x=1&y=2","channel":"dev"}\n',
        )
        self.assertEqual(self._extract_field(special_inline, "core"), "cle")
        self.assertEqual(self._extract_field(special_inline, "channel"), "dev")
        self.assertEqual(self._extract_field(special_inline, "missing_key"), "")
        self.assertEqual(self._extract_field(self.root / "does-not-exist.json", "core"), "")


if __name__ == "__main__":
    unittest.main()
