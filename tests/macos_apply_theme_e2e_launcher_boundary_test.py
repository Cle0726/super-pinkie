"""End-to-end DID_CHANGE propagation and Launcher atomic-replace boundary tests
for installer/macos/apply-theme.sh.

Covers two remaining macOS installer audit gaps:
1. Full un-sliced `apply-theme.sh` (without `PINKIE_SKIP_APP_BUNDLES=1` or
   `PINKIE_BUNDLE_BUILD_ONLY=1`): `DID_CHANGE=1` from `apply_ui_skin` propagates
   to `lsregister -f`, `touch`, and `reseal_app_on_exit`; an idempotent re-run
   leaves `DID_CHANGE=0` and skips all three.
2. `rebuild_launcher_if_needed` interrupted/failing before atomic `mv` keeps the
   existing executable `Launcher` intact and leaves future rebuilds unblocked
   even when an orphan `.Launcher.*` temp file remains behind.

Pure test addition: never touches production scripts, `/Applications/超級碧琪.app`,
real `$HOME`, real LaunchServices, or port 18789.
"""
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
APPLY_THEME = REPO / "installer/macos/apply-theme.sh"
LSREGISTER_PATH = (
    "/System/Library/Frameworks/CoreServices.framework/"
    "Frameworks/LaunchServices.framework/Support/lsregister"
)
IS_DARWIN = sys.platform == "darwin" and Path("/bin/bash").is_file()

REQUIRED_LAUNCHER_SYMBOLS = (
    "super-pinkie.material-preview", "laolaoProjectFolder", "laolaoRoundtable",
    "laolaoWorkspaceDock", "laolaoBrowserWorkspace", "laolaoMaterialPreview",
    "pinkieNative",
)
AVATAR_FILES = (
    ("laolao-mode-chat-hd.png", "workspace", "pinkie-pie.png"),
    ("laolao-mode-project-hd.png", "workspace-project", "pinkie-pie.png"),
    ("laolao-mode-thinking-hd.png", "workspace-thinking", "pinkie-pie.png"),
    ("laolao-mode-learning-hd.png", "workspace-learning", "pinkie-pie.png"),
    ("laolao-mode-unrestricted-hd.png", "workspace-unrestricted", "unrestricted-mode.png"),
)
LAUNCHER_SUPPORT_NAMES = (
    "MaterialPreview.swift", "BrowserControl.swift", "ChatGPTBackgroundWorker.swift", "BrowserDesk.swift", "BrowserPanel.swift",
    "PinkieNative.swift", "LauncherRuntime.swift", "LauncherViews.swift",
    "LauncherServices.swift", "LauncherBrowser.swift", "LauncherWorkspace.swift",
    "LauncherWebBridge.swift", "AppWindow.swift",
)


def _write(path, content, mode=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    if mode is not None:
        path.chmod(mode)


def _read_lines(path):
    return [line for line in path.read_text(encoding="utf-8").splitlines() if line] if path.exists() else []


def _functions_snippet():
    text = APPLY_THEME.read_text(encoding="utf-8")
    return text[: text.index('\nOPENCLAW_ROOT="${OPENCLAW_ROOT:-}"\n') + 1]


def _age_files(oldest_to_newest):
    base = 1_700_000_000
    for i, path in enumerate(oldest_to_newest):
        os.utime(path, (base + i * 10, base + i * 10))


@unittest.skipUnless(IS_DARWIN, "installer/macos/apply-theme.sh is macOS-only")
class ApplyThemeDidChangeE2ETest(unittest.TestCase):
    LOG_KEYS = ("lsregister", "touch", "codesign", "node", "events", "unexpected")

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-e2e-didchange-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.tmpdir, self.home = self.root / "tmp", self.root / "home"
        self.repo, self.runtime = self.root / "repo", self.root / "openclaw-runtime"
        self.app_path = self.root / "FakePinkie.app"
        self.fakebin, self.logs_dir = self.root / "fakebin", self.root / "logs"
        for d in (self.tmpdir, self.home, self.fakebin, self.logs_dir):
            d.mkdir(parents=True)

        # Copy apply-theme.sh verbatim (un-sliced, unmodified).
        self.script = self.repo / "installer/macos/apply-theme.sh"
        self.script.parent.mkdir(parents=True)
        shutil.copy2(APPLY_THEME, self.script)
        self.script.chmod(0o755)
        self.logs = {k: self.logs_dir / f"{k}.log" for k in self.LOG_KEYS}
        self._setup_fake_repo_and_app()
        self._setup_stubs()

    def _setup_fake_repo_and_app(self):
        # Pre-seed avatars, icon, and fresh Launcher identically so only
        # apply_ui_skin flips DID_CHANGE on skin changes.
        for src_name, mode_dir, dst_name in AVATAR_FILES:
            data = f"avatar:{src_name}\n"
            _write(self.repo / "ui/assets" / src_name, data)
            _write(self.home / ".openclaw" / mode_dir / "avatars" / dst_name, data)

        _write(self.repo / "ui/assets/PinkieAppIcon.icns", "icns-v1\n")
        _write(self.app_path / "Contents/Resources/PinkieAppIcon.icns", "icns-v1\n")
        plist = self.app_path / "Contents/Info.plist"
        for cmd in ("Clear dict", "Add :CFBundleIdentifier string com.cle0726.super-pinkie", "Add :CFBundleIconFile string PinkieAppIcon"):
            subprocess.run(["/usr/libexec/PlistBuddy", "-c", cmd, str(plist)], check=True, capture_output=True)

        native_dir = self.repo / "desktop/macos/pinkie/Sources"
        swift_files = [native_dir / "Launcher.swift"] + [native_dir / n for n in LAUNCHER_SUPPORT_NAMES]
        for swift_file in swift_files:
            _write(swift_file, f"// {swift_file.name}\n")
        launcher = self.app_path / "Contents/MacOS/Launcher"
        _write(launcher, "\n".join(REQUIRED_LAUNCHER_SYMBOLS) + "\n", mode=0o755)
        _age_files(swift_files + [launcher])

        self.skin_version_file = self.repo / "ui/skin-version.txt"
        _write(self.skin_version_file, '{"skin": "v1"}\n')
        _write(
            self.repo / "tools/ui-parity/bundle.py",
            "import sys\nfrom pathlib import Path\na = sys.argv[1:]\n"
            "r, u = Path(a[a.index('--root') + 1]), Path(a[a.index('--control-ui') + 1])\n"
            "(u / 'pinkie-ui-manifest.json').write_text((r / 'ui/skin-version.txt').read_text(encoding='utf-8'), encoding='utf-8')\n",
        )
        _write(self.repo / "tools/assets/stamp.mjs", "// stub stamp\n")
        self.control_ui = self.runtime / "dist/control-ui"
        _write(self.control_ui / "index.html", "<html><head><title>Old Title</title></head></html>\n")

    def _setup_stubs(self):
        # Intercept absolute-path lsregister via BASH_ENV without modifying apply-theme.sh or LaunchServices.
        self.bash_env = self.root / "bash_env.sh"
        _write(
            self.bash_env,
            f'{LSREGISTER_PATH}() {{\n'
            '  case "${2:-}" in "$FAKE_TEST_ROOT"/*) ;; *) echo "bad lsregister: $*" >&2; return 99 ;; esac\n'
            '  printf "%s\\n" "$*" >> "$FAKE_LSREGISTER_LOG"; printf "lsregister %s\\n" "$*" >> "$FAKE_EVENTS_LOG"\n}\n',
        )
        stubs = {
            "touch": (
                'case "${1:-}" in "$FAKE_TEST_ROOT"/*) ;; *) echo "bad touch: $*" >&2; exit 99 ;; esac\n'
                'printf "%s\\n" "$*" >> "$FAKE_TOUCH_LOG"; printf "touch %s\\n" "$*" >> "$FAKE_EVENTS_LOG"\n'
                'exec /usr/bin/touch "$@"\n'
            ),
            "codesign": (
                'printf "%s\\n" "$*" >> "$FAKE_CODESIGN_LOG"; printf "codesign %s\\n" "$*" >> "$FAKE_EVENTS_LOG"\n'
                'case " $* " in *" -dvv "*) printf "Signature=adhoc\\n" ;;'
                ' *" -dr - "*) printf \'designated => identifier "com.cle0726.super-pinkie"\\n\' ;; esac\nexit 0\n'
            ),
            "node": 'printf "%s\\n" "$*" >> "$FAKE_NODE_LOG"\nexit 0\n',
        }
        for name, body in stubs.items():
            _write(self.fakebin / name, "#!/bin/sh\n" + body, mode=0o755)
        for name in ("xcrun", "swiftc", "launchctl"):
            _write(self.fakebin / name, f'#!/bin/sh\nprintf "{name} %s\\n" "$*" >> "$FAKE_UNEXPECTED_LOG"\nexit 99\n', mode=0o755)

    def _clear_logs(self):
        for log in self.logs.values():
            if log.exists():
                log.unlink()

    def _run_full_script(self):
        # Omit PINKIE_SKIP_APP_BUNDLES and PINKIE_BUNDLE_BUILD_ONLY so the full
        # script runs through lines 606-615 and reseal_app_on_exit.
        env = {
            "HOME": str(self.home),
            "TMPDIR": str(self.tmpdir),
            "PATH": f"{self.fakebin}:/usr/bin:/bin:/usr/sbin:/sbin",
            "OPENCLAW_ROOT": str(self.runtime),
            "PINKIE_APP_PATH": str(self.app_path),
            "PINKIE_PYTHON_BIN": sys.executable,
            "BASH_ENV": str(self.bash_env),
            "FAKE_TEST_ROOT": str(self.root),
            **{f"FAKE_{k.upper()}_LOG": str(p) for k, p in self.logs.items()},
        }
        return subprocess.run(
            ["/bin/bash", str(self.script)], cwd=self.root, env=env, capture_output=True, text=True, timeout=60,
        )

    def _assert_did_change_tail_ran(self, expected_manifest):
        self.assertEqual(_read_lines(self.logs["unexpected"]), [])
        self.assertEqual((self.control_ui / "pinkie-ui-manifest.json").read_text(encoding="utf-8"), expected_manifest)
        self.assertEqual(_read_lines(self.logs["lsregister"]), [f"-f {self.app_path}"])
        self.assertEqual(_read_lines(self.logs["touch"]), [str(self.app_path)])
        events = _read_lines(self.logs["events"])
        ls_idx = events.index(f"lsregister -f {self.app_path}")
        touch_idx = events.index(f"touch {self.app_path}")
        sign_idx = next(i for i, e in enumerate(events) if e.startswith("codesign --force "))
        self.assertLess(ls_idx, touch_idx)
        self.assertLess(touch_idx, sign_idx)

    def test_ui_skin_change_propagates_did_change_and_idempotent_rerun_skips_tail(self):
        run1 = self._run_full_script()
        self.assertEqual(run1.returncode, 0, run1.stderr)
        self.assertIn("<title>Super Pinkie</title>", (self.control_ui / "index.html").read_text(encoding="utf-8"))
        self.assertTrue(any("stamp.mjs" in line for line in _read_lines(self.logs["node"])))
        self._assert_did_change_tail_ran('{"skin": "v1"}\n')

        # Run 2: unchanged skin keeps DID_CHANGE=0 and skips lsregister/touch/reseal.
        self._clear_logs()
        run2 = self._run_full_script()
        self.assertEqual(run2.returncode, 0, run2.stderr)
        self.assertEqual(_read_lines(self.logs["unexpected"]), [])
        self.assertEqual(_read_lines(self.logs["lsregister"]), [])
        self.assertEqual(_read_lines(self.logs["touch"]), [])
        codesign_run2 = _read_lines(self.logs["codesign"])
        self.assertTrue(any("--verify" in line for line in codesign_run2))
        self.assertFalse(any("--force" in line for line in codesign_run2))

    def test_subsequent_skin_manifest_update_retriggers_lsregister_and_touch(self):
        self.assertEqual(self._run_full_script().returncode, 0)
        self._clear_logs()
        _write(self.skin_version_file, '{"skin": "v2"}\n')
        run2 = self._run_full_script()
        self.assertEqual(run2.returncode, 0, run2.stderr)
        self._assert_did_change_tail_ran('{"skin": "v2"}\n')


@unittest.skipUnless(IS_DARWIN, "installer/macos/apply-theme.sh is macOS-only")
class RebuildLauncherAtomicInterruptBoundaryTest(unittest.TestCase):
    SENTINEL_V1 = b"#!/bin/sh\n# SENTINEL-OLD-LAUNCHER-V1\nexit 0\n"
    SENTINEL_V2_LINE = "# SENTINEL-NEW-LAUNCHER-V2"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-launcher-atomic-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.home, self.fakebin = self.root / "home", self.root / "fakebin"
        self.app_path = self.root / "Pinkie.app"
        self.macos_dir = self.app_path / "Contents/MacOS"
        for d in (self.home, self.fakebin, self.macos_dir):
            d.mkdir(parents=True)
        self.harness = self.root / "harness.sh"
        _write(self.harness, _functions_snippet())
        self.target_file = self.macos_dir / "Launcher"
        self.source_file = self.root / "Launcher.swift"
        _write(self.source_file, "// launcher source\n")
        self.support_files = [self.root / "Support0.swift", self.root / "Support1.swift"]
        for i, path in enumerate(self.support_files):
            _write(path, f"// support {i}\n")
        self.xcrun_log = self.root / "xcrun.log"

    def _seed_existing_launcher(self):
        self.target_file.write_bytes(self.SENTINEL_V1)
        self.target_file.chmod(0o755)
        _age_files([self.target_file] + self.support_files + [self.source_file])
        return self.target_file.stat().st_ino

    def _orphan_temps(self):
        return sorted(self.macos_dir.glob(".Launcher.*"))

    def _write_xcrun_stub(self, mode):
        symbols_body = "".join(f'  printf "%s\\n" "{s}" >> "$out"\n' for s in REQUIRED_LAUNCHER_SYMBOLS)
        actions = {
            "fail_partial": '  printf "PARTIAL-GARBAGE-TRUNCATED" > "$out"\n  exit 1\n',
            "sigkill_partial": '  printf "PARTIAL-GARBAGE-KILLED" > "$out"\n  kill -KILL $$\n',
            "succeed": f'  printf "#!/bin/sh\\n{self.SENTINEL_V2_LINE}\\n" > "$out"\n{symbols_body}  exit 0\n',
        }
        _write(
            self.fakebin / "xcrun",
            "#!/bin/bash\n"
            f'printf "%s\\n" "$*" >> "{self.xcrun_log}"\n'
            '[[ "${1:-}" == "swiftc" ]] || exit 98\n'
            'out=""; prev=""\n'
            'for arg in "$@"; do [[ "$prev" == "-o" ]] && out="$arg"; prev="$arg"; done\n'
            '[[ "$out" == */Contents/MacOS/.Launcher.* ]] || exit 97\n'
            f"{actions[mode]}",
            mode=0o755,
        )

    def _run_rebuild(self):
        support_literal = "(" + " ".join(f'"{p}"' for p in self.support_files) + ")"
        script = (
            f'source "{self.harness}"\nLAUNCHER_SOURCE="{self.source_file}"\n'
            f"LAUNCHER_SUPPORT_SOURCES={support_literal}\n"
            'trap \'echo "EXIT_DID_CHANGE=${DID_CHANGE:-unset}"\' EXIT\n'
            f'rebuild_launcher_if_needed "{self.app_path}"\n'
        )
        env = {"HOME": str(self.home), "PATH": f"{self.fakebin}:/usr/bin:/bin:/usr/sbin:/sbin"}
        return subprocess.run(
            ["/bin/bash", "-c", script], cwd=self.root, env=env, capture_output=True, text=True, timeout=30,
        )

    def _assert_aborted_intact(self, result, original_inode, expected_partial=None):
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("EXIT_DID_CHANGE=unset", result.stdout)
        self.assertEqual(self.target_file.read_bytes(), self.SENTINEL_V1)
        st = self.target_file.stat()
        self.assertEqual(st.st_ino, original_inode)
        self.assertEqual(stat.S_IMODE(st.st_mode), 0o755)
        self.assertTrue(os.access(self.target_file, os.X_OK))
        orphans = self._orphan_temps()
        self.assertEqual(len(orphans), 1)
        if expected_partial is not None:
            self.assertEqual(orphans[0].read_text(encoding="utf-8"), expected_partial)
        return orphans

    def _assert_recovery_replaces_launcher(self, prior_orphans):
        self._write_xcrun_stub("succeed")
        recovered = self._run_rebuild()
        self.assertEqual(recovered.returncode, 0, recovered.stderr)
        self.assertIn("EXIT_DID_CHANGE=1", recovered.stdout)
        new_text = self.target_file.read_text(encoding="utf-8")
        self.assertIn(self.SENTINEL_V2_LINE, new_text)
        for symbol in REQUIRED_LAUNCHER_SYMBOLS:
            self.assertIn(symbol, new_text)
        self.assertEqual(stat.S_IMODE(self.target_file.stat().st_mode), 0o755)
        self.assertTrue(os.access(self.target_file, os.X_OK))
        self.assertEqual(self._orphan_temps(), prior_orphans)

    def test_compile_failure_mid_write_preserves_existing_launcher_and_allows_recovery(self):
        original_inode = self._seed_existing_launcher()
        self._write_xcrun_stub("fail_partial")
        orphans = self._assert_aborted_intact(self._run_rebuild(), original_inode, "PARTIAL-GARBAGE-TRUNCATED")
        self._assert_recovery_replaces_launcher(orphans)

        # Follow-up run reaches steady-state idempotency even with orphan left behind.
        self.xcrun_log.unlink()
        steady = self._run_rebuild()
        self.assertEqual(steady.returncode, 0, steady.stderr)
        self.assertIn("EXIT_DID_CHANGE=unset", steady.stdout)
        self.assertFalse(self.xcrun_log.exists())

    def test_sigkill_mid_compile_preserves_existing_launcher_and_allows_recovery(self):
        original_inode = self._seed_existing_launcher()
        self._write_xcrun_stub("sigkill_partial")
        orphans = self._assert_aborted_intact(self._run_rebuild(), original_inode, "PARTIAL-GARBAGE-KILLED")
        self._assert_recovery_replaces_launcher(orphans)

    def test_chmod_failure_before_atomic_mv_preserves_existing_launcher(self):
        original_inode = self._seed_existing_launcher()
        self._write_xcrun_stub("succeed")
        chmod_stub = self.fakebin / "chmod"
        _write(chmod_stub, "#!/bin/sh\nexit 1\n", mode=0o755)
        orphans = self._assert_aborted_intact(self._run_rebuild(), original_inode)
        chmod_stub.unlink()
        self._assert_recovery_replaces_launcher(orphans)


if __name__ == "__main__":
    unittest.main()
