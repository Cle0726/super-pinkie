"""Boundary tests for selected logic inside installer/macos/apply-theme.sh:
apply_ui_skin's external bundle.py/stamp.mjs invocation and manifest-diff
DID_CHANGE detection, apply_bundle_icon's icon/key sync decision, and
sync_launcher_resources' resource fan-out (complete/missing sources,
unchanged-skip, changed-overwrite, and the set -euo pipefail abort when a
required source is missing).

Pure additions: no production code is touched. Each test slices the exact
function text out of the real file (by locating unique literal markers) and
sources that slice inside a throwaway temporary HOME under subprocess, with
python3/node/PlistBuddy either stubbed via PATH or (for PlistBuddy, a safe
read-only-ish standard macOS utility operating only on a throwaway plist)
used for real. Nothing here touches the real gui domain, a real packaged
App, the user's real home directory, a real Swift/UI bundler, or port 18789.
This script is macOS-only (PlistBuddy usage), so the whole file is gated to
darwin.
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

NATIVE_FILES = [
    "Launcher.swift",
    "LauncherRuntime.swift",
    "LauncherViews.swift",
    "LauncherServices.swift",
    "LauncherBrowser.swift",
    "LauncherWorkspace.swift",
    "LauncherWebBridge.swift",
    "AppWindow.swift",
    "MaterialPreview.swift",
    "BrowserControl.swift",
    "ChatGPTBackgroundWorker.swift",
    "PinkieNative.swift",
    "BrowserControl.js",
]

REQUIRED_REPO_FILES = [
    "installer/macos/apply-bundled.sh",
    "installer/macos/sync-personas.sh",
    "installer/macos/agent-setup-plan.py",
    "installer/macos/apply-theme.sh",
    "tools/ui-parity/bundle.py",
    "tools/assets/stamp.mjs",
    "ui/parity-policy.json",
    "ui/control-ui.index.html",
    "ui/launcher-loading.html",
    "services/party/identities.json",
    "services/party/live.py",
    "services/party/openclaw-live.mjs",
    "services/party/server.py",
    "services/party/setup.py",
    "services/party/usage.py",
    "services/roundtable/server.py",
    "services/state_root.py",
    "services/http_drain.py",
    "services/context/context_budget.py",
    "services/context/setup.py",
    "services/context/budget.mjs",
    "services/context/policy.json",
    "services/project-scope/index.mjs",
    "services/project-scope/setup.py",
    "services/project-scope/package.json",
    "services/project-scope/openclaw.plugin.json",
    "services/first-person-renderer/index.mjs",
    "services/first-person-renderer/setup.py",
    "services/first-person-renderer/package.json",
    "services/first-person-renderer/openclaw.plugin.json",
    "services/chatgpt-collab/index.mjs",
    "skills/deep-think/SKILL.md",
    "skills/web-gpt-collab/SKILL.md",
    "proxy/mm-retry-proxy.py",
]

# Representative entries for the function's glob loops and the
# existence-checked mode-architecture loop: these sections skip cleanly when
# empty/absent, so a small sample is enough to prove the copy itself works.
REPRESENTATIVE_GLOB_FILES = [
    "ui/runtime/app.js",
    "ui/party/party.html",
    "ui/roundtable/roundtable.html",
    "patch/apply-foo.mjs",
    "services/mode-architecture/index.mjs",
    "services/mode-architecture/memory.mjs",
]


def _script_text():
    return APPLY_THEME.read_text(encoding="utf-8")


def _functions_snippet():
    """Everything up to (not including) the top-level OPENCLAW_ROOT resolution
    block: shebang, `set -euo pipefail`, constants, and every function def
    (including apply_ui_skin, apply_bundle_icon and sync_launcher_resources,
    all defined before that block)."""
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
            "PINKIE_PYTHON_BIN",
            "PINKIE_RELEASE_BUILD",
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

    def _write(self, path, content):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class ApplyUiSkinBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")
        self.repo_root = self.root / "repo"
        self.ui_root = self.root / "control-ui"
        self.ui_root.mkdir(parents=True)
        self.index_file = self.ui_root / "index.html"
        self.fakebin = self.root / "fakebin"
        self.fakebin.mkdir()
        self.py_log = self.root / "python.log"

    def _write_python_stub(self, manifest_path=None, manifest_content=None):
        stub = self.root / "python3-stub.sh"
        body = "#!/bin/bash\n" + f'echo "python3 $*" >> "{self.py_log}"\n'
        if manifest_path is not None and manifest_content is not None:
            body += f'echo "{manifest_content}" > "{manifest_path}"\n'
        body += "exit 0\n"
        stub.write_text(body, encoding="utf-8")
        stub.chmod(0o755)
        return stub

    def _write_node_stub(self):
        node_stub = self.fakebin / "node"
        node_log = self.root / "node.log"
        node_stub.write_text(
            "#!/bin/bash\n" f'echo "node $*" >> "{node_log}"\n' "exit 0\n",
            encoding="utf-8",
        )
        node_stub.chmod(0o755)
        return node_log

    def _run(self, python_stub, extra_env=None, with_node=False):
        env = {"PINKIE_PYTHON_BIN": str(python_stub)}
        if extra_env:
            env.update(extra_env)
        path_prepend = str(self.fakebin) if with_node else None
        script = f'''
source "{self.harness}"
REPO_ROOT="{self.repo_root}"
apply_ui_skin "{self.ui_root}"
echo "DID_CHANGE=${{DID_CHANGE:-unset}}"
'''
        return self.run_bash(script, extra_env=env, path_prepend=path_prepend)

    def test_returns_early_without_invoking_anything_when_index_html_missing(self):
        stub = self._write_python_stub()

        result = self._run(stub)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=unset", result.stdout)
        self.assertFalse(self.py_log.exists())

    def test_rewrites_title_regardless_of_manifest_or_service_worker_state(self):
        self.index_file.write_text(
            "<html><head><title>Old Title</title></head><body></body></html>",
            encoding="utf-8",
        )
        stub = self._write_python_stub()

        result = self._run(stub)

        self.assertEqual(result.returncode, 0, result.stderr)
        content = self.index_file.read_text(encoding="utf-8")
        self.assertIn("<title>超級碧琪</title>", content)
        self.assertNotIn("Old Title", content)

    def test_sets_did_change_when_bundle_py_changes_the_manifest_hash(self):
        self.index_file.write_text("<title>x</title>", encoding="utf-8")
        manifest = self.ui_root / "pinkie-ui-manifest.json"
        manifest.write_text("v1", encoding="utf-8")
        stub = self._write_python_stub(manifest_path=manifest, manifest_content="v2")

        result = self._run(stub)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        self.assertEqual(manifest.read_text(encoding="utf-8").strip(), "v2")

    def test_no_did_change_when_bundle_py_rewrites_manifest_with_same_content(self):
        self.index_file.write_text("<title>x</title>", encoding="utf-8")
        manifest = self.ui_root / "pinkie-ui-manifest.json"
        manifest.write_text("same\n", encoding="utf-8")
        stub = self._write_python_stub(manifest_path=manifest, manifest_content="same")

        result = self._run(stub)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=unset", result.stdout)

    def test_invokes_node_stamp_when_node_available_and_stamp_script_present(self):
        self.index_file.write_text("<title>x</title>", encoding="utf-8")
        self._write(self.repo_root / "tools/assets/stamp.mjs", "// stamp")
        node_log = self._write_node_stub()
        stub = self._write_python_stub()

        result = self._run(stub, with_node=True)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(node_log.exists())
        self.assertIn(str(self.ui_root), node_log.read_text(encoding="utf-8"))

    def test_skips_node_stamp_when_stamp_script_missing_even_if_node_available(self):
        self.index_file.write_text("<title>x</title>", encoding="utf-8")
        node_log = self._write_node_stub()
        stub = self._write_python_stub()

        result = self._run(stub, with_node=True)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(node_log.exists())

    def test_rewrites_service_worker_cache_version_and_strategy_comment(self):
        self.index_file.write_text("<title>x</title>", encoding="utf-8")
        sw = self.ui_root / "sw.js"
        sw.write_text(
            'const EMBEDDED_CACHE_VERSION = "base-v1";\n'
            "// Cache-first for hashed assets; network-first for HTML/other.\n",
            encoding="utf-8",
        )
        stub = self._write_python_stub()

        result = self._run(stub)

        self.assertEqual(result.returncode, 0, result.stderr)
        content = sw.read_text(encoding="utf-8")
        self.assertIn('EMBEDDED_CACHE_VERSION = "base-v1-clekk-history-render-59"', content)
        self.assertIn(
            "// Network-first for all UI files; cached copies remain an offline fallback.",
            content,
        )
        self.assertIn("sw_cache.py", self.py_log.read_text(encoding="utf-8"))

    def test_skips_service_worker_rewrite_and_sw_cache_py_when_sw_js_absent(self):
        self.index_file.write_text("<title>x</title>", encoding="utf-8")
        stub = self._write_python_stub()

        result = self._run(stub)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.ui_root / "sw.js").exists())
        self.assertNotIn("sw_cache.py", self.py_log.read_text(encoding="utf-8"))


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class ApplyBundleIconBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")
        self.asset_root = self.root / "assets"
        self.asset_root.mkdir()
        self.app_path = self.root / "Pinkie.app"
        self.resources = self.app_path / "Contents/Resources"
        self.plist = self.app_path / "Contents/Info.plist"
        self.icon_name = "PinkieAppIcon"
        self.target_icon = self.resources / f"{self.icon_name}.icns"

    def _write_plist(self, icon_file=None):
        self.resources.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["/usr/libexec/PlistBuddy", "-c", "Clear dict", str(self.plist)],
            check=True,
            capture_output=True,
        )
        subprocess.run(
            [
                "/usr/libexec/PlistBuddy",
                "-c",
                "Add :CFBundleIdentifier string com.example.pinkie",
                str(self.plist),
            ],
            check=True,
            capture_output=True,
        )
        if icon_file is not None:
            subprocess.run(
                [
                    "/usr/libexec/PlistBuddy",
                    "-c",
                    f"Add :CFBundleIconFile string {icon_file}",
                    str(self.plist),
                ],
                check=True,
                capture_output=True,
            )

    def _plist_icon(self):
        result = subprocess.run(
            ["/usr/libexec/PlistBuddy", "-c", "Print :CFBundleIconFile", str(self.plist)],
            capture_output=True,
            text=True,
        )
        return result.stdout.strip()

    def _run(self):
        script = f'''
source "{self.harness}"
ASSET_ROOT="{self.asset_root}"
apply_bundle_icon "{self.app_path}" "{self.icon_name}"
echo "DID_CHANGE=${{DID_CHANGE:-unset}}"
'''
        return self.run_bash(script)

    def test_returns_early_when_app_bundle_or_plist_missing(self):
        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=unset", result.stdout)
        self.assertFalse(self.target_icon.exists())

    def test_first_run_copies_icon_and_adds_missing_icon_key(self):
        self._write_plist(icon_file=None)
        self._write(self.asset_root / "PinkieAppIcon.icns", "v1:icon")

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        self.assertEqual(self.target_icon.read_text(encoding="utf-8"), "v1:icon")
        self.assertEqual(self._plist_icon(), self.icon_name)

    def test_sets_icon_key_via_set_when_key_already_present_with_different_value(self):
        self._write_plist(icon_file="OldIcon")
        self._write(self.asset_root / "PinkieAppIcon.icns", "v1:icon")

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        self.assertEqual(self.target_icon.read_text(encoding="utf-8"), "v1:icon")
        self.assertEqual(self._plist_icon(), self.icon_name)

    def test_skips_entirely_when_icon_content_and_key_already_match(self):
        self._write_plist(icon_file=self.icon_name)
        self._write(self.asset_root / "PinkieAppIcon.icns", "v1:icon")
        self._write(self.target_icon, "v1:icon")

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=unset", result.stdout)
        self.assertEqual(self.target_icon.read_text(encoding="utf-8"), "v1:icon")

    def test_recopies_when_content_differs_even_if_key_already_matches(self):
        self._write_plist(icon_file=self.icon_name)
        self._write(self.asset_root / "PinkieAppIcon.icns", "v2:icon")
        self._write(self.target_icon, "v1:icon")

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        self.assertEqual(self.target_icon.read_text(encoding="utf-8"), "v2:icon")
        self.assertEqual(self._plist_icon(), self.icon_name)

    def test_missing_icon_source_aborts_without_touching_plist_or_icon(self):
        self._write_plist(icon_file=None)

        result = self._run()

        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.target_icon.exists())
        self.assertEqual(self._plist_icon(), "")


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class SyncLauncherResourcesBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.harness = self.root / "harness.sh"
        self.harness.write_text(_functions_snippet(), encoding="utf-8")
        self.repo_root = self.root / "repo"
        self.asset_root = self.repo_root / "ui/assets"
        self.injection_root = self.repo_root / "ui/injections"
        self.native_source_dir = self.repo_root / "desktop/macos/pinkie/Sources"
        self.app_path = self.root / "Pinkie.app"
        self.bundled_root = self.app_path / "Contents/Resources/SuperPinkie"

    def _build_complete_repo(self):
        for rel in REQUIRED_REPO_FILES:
            self._write(self.repo_root / rel, f"v1:{rel}")
        for name in NATIVE_FILES:
            self._write(self.native_source_dir / name, f"v1:{name}")
        self._write(self.asset_root / "laolao-splash.mp4", "v1:splash-video")
        self._write(self.asset_root / "laolao-splash-video-poster.png", "v1:splash-poster")
        for rel in REPRESENTATIVE_GLOB_FILES:
            self._write(self.repo_root / rel, f"v1:{rel}")
        self._write(
            self.injection_root / "laolao-head.fragment.html",
            "v1:ui/injections/laolao-head.fragment.html",
        )
        self._write(self.injection_root / "vendor/lib.js", "v1:vendor-lib")
        self._write(self.asset_root / "study-desk/desk.png", "v1:study-desk")
        self._write(self.asset_root / "fonts/font.ttf", "v1:font")
        self._write(self.asset_root / "misc-asset.png", "v1:misc-asset.png")

    def _enable_target(self):
        self._write(self.bundled_root / "ui/assets/.keep", "keep")
        (self.bundled_root / "installer/macos").mkdir(parents=True, exist_ok=True)

    def _run(self, extra_env=None):
        script = f'''
source "{self.harness}"
REPO_ROOT="{self.repo_root}"
ASSET_ROOT="{self.asset_root}"
INJECTION_ROOT="{self.injection_root}"
PINKIE_NATIVE_SOURCE_DIR="{self.native_source_dir}"
sync_launcher_resources "{self.app_path}"
echo "DID_CHANGE=${{DID_CHANGE:-unset}}"
'''
        return self.run_bash(script, extra_env=extra_env)

    def test_returns_early_without_any_copy_when_target_ui_assets_dir_missing(self):
        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=unset", result.stdout)
        self.assertFalse(self.bundled_root.exists())

    def test_complete_repo_copies_every_required_resource_category(self):
        self._build_complete_repo()
        self._enable_target()

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        spot_checks = [
            ("installer/macos/apply-bundled.sh", "installer/macos/apply-bundled.sh"),
            ("tools/ui-parity/bundle.py", "tools/ui-parity/bundle.py"),
            ("ui/runtime/app.js", "ui/runtime/app.js"),
            ("ui/launcher-loading.html", "ui/launcher-loading.html"),
            ("ui/assets/laolao-splash.mp4", None),
            ("ui/injections/laolao-head.fragment.html", "ui/injections/laolao-head.fragment.html"),
            ("ui/injections/vendor/lib.js", None),
            ("ui/assets/study-desk/desk.png", None),
            ("ui/assets/fonts/font.ttf", None),
            ("ui/assets/misc-asset.png", "misc-asset.png"),
            ("ui/party/party.html", "ui/party/party.html"),
            ("ui/roundtable/roundtable.html", "ui/roundtable/roundtable.html"),
            ("services/party/setup.py", "services/party/setup.py"),
            ("services/roundtable/server.py", "services/roundtable/server.py"),
            ("services/state_root.py", "services/state_root.py"),
            ("services/context/budget.mjs", "services/context/budget.mjs"),
            ("services/project-scope/package.json", "services/project-scope/package.json"),
            (
                "services/first-person-renderer/openclaw.plugin.json",
                "services/first-person-renderer/openclaw.plugin.json",
            ),
            ("services/mode-architecture/index.mjs", "services/mode-architecture/index.mjs"),
            ("services/chatgpt-collab/index.mjs", "services/chatgpt-collab/index.mjs"),
            ("skills/deep-think/SKILL.md", "skills/deep-think/SKILL.md"),
            ("patch/apply-foo.mjs", "patch/apply-foo.mjs"),
            ("proxy/mm-retry-proxy.py", "proxy/mm-retry-proxy.py"),
            ("desktop/macos/Sources/Launcher.swift", None),
            ("desktop/macos/pinkie/Sources/Launcher.swift", None),
        ]
        for target_rel, source_rel in spot_checks:
            target = self.bundled_root / target_rel
            self.assertTrue(target.exists(), target_rel)
            if source_rel is not None:
                self.assertEqual(
                    target.read_text(encoding="utf-8"),
                    f"v1:{source_rel}",
                    target_rel,
                )

    def test_optional_mode_architecture_file_absent_is_skipped_not_aborted(self):
        self._build_complete_repo()
        self._enable_target()
        # "memory.mjs" is one of the existence-checked optional files: remove
        # it and confirm the rest of the (unconditional) run still completes.
        (self.repo_root / "services/mode-architecture/memory.mjs").unlink()

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.bundled_root / "services/mode-architecture/memory.mjs").exists())
        self.assertTrue((self.bundled_root / "services/mode-architecture/index.mjs").exists())
        self.assertTrue((self.bundled_root / "proxy/mm-retry-proxy.py").exists())

    def test_second_run_with_unchanged_resources_sets_no_did_change(self):
        self._build_complete_repo()
        self._enable_target()
        self._run()

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=unset", result.stdout)

    def test_changing_one_resource_only_overwrites_its_own_target(self):
        self._build_complete_repo()
        self._enable_target()
        self._run()
        (self.repo_root / "services/party/setup.py").write_text("v2:changed", encoding="utf-8")

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DID_CHANGE=1", result.stdout)
        self.assertEqual(
            (self.bundled_root / "services/party/setup.py").read_text(encoding="utf-8"),
            "v2:changed",
        )
        self.assertEqual(
            (self.bundled_root / "services/party/live.py").read_text(encoding="utf-8"),
            "v1:services/party/live.py",
        )

    def test_missing_required_source_aborts_and_leaves_later_copies_undone(self):
        self._build_complete_repo()
        self._enable_target()
        (self.repo_root / "services/project-scope/package.json").unlink()

        result = self._run()

        self.assertNotEqual(result.returncode, 0)
        self.assertTrue((self.bundled_root / "installer/macos/apply-bundled.sh").exists())
        self.assertTrue((self.bundled_root / "services/context/budget.mjs").exists())
        self.assertFalse((self.bundled_root / "services/mode-architecture/index.mjs").exists())
        self.assertFalse((self.bundled_root / "skills/deep-think/SKILL.md").exists())
        self.assertFalse((self.bundled_root / "proxy/mm-retry-proxy.py").exists())

    def test_release_build_info_json_selects_release_splash_assets(self):
        self._build_complete_repo()
        self._write(self.asset_root / "laolao-splash-release.mp4", "v1:splash-video-release")
        self._write(
            self.asset_root / "laolao-splash-video-poster-release.png",
            "v1:splash-poster-release",
        )
        self._enable_target()
        self._write(self.bundled_root / "build-info.json", '{"channel": "release"}')

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            (self.bundled_root / "ui/assets/laolao-splash.mp4").read_text(encoding="utf-8"),
            "v1:splash-video-release",
        )
        self.assertEqual(
            (self.bundled_root / "ui/assets/laolao-splash-video-poster.png").read_text(
                encoding="utf-8"
            ),
            "v1:splash-poster-release",
        )

    def test_pinkie_release_build_env_selects_release_splash_assets_without_build_info(self):
        self._build_complete_repo()
        self._write(self.asset_root / "laolao-splash-release.mp4", "v1:splash-video-release")
        self._write(
            self.asset_root / "laolao-splash-video-poster-release.png",
            "v1:splash-poster-release",
        )
        self._enable_target()

        result = self._run(extra_env={"PINKIE_RELEASE_BUILD": "1"})

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(
            (self.bundled_root / "ui/assets/laolao-splash.mp4").read_text(encoding="utf-8"),
            "v1:splash-video-release",
        )

    def test_missing_chatgpt_collab_directory_does_not_abort(self):
        self._build_complete_repo()
        self._enable_target()
        import shutil

        shutil.rmtree(self.repo_root / "services/chatgpt-collab")

        result = self._run()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.bundled_root / "services/chatgpt-collab/index.mjs").exists())
        self.assertTrue((self.bundled_root / "proxy/mm-retry-proxy.py").exists())


if __name__ == "__main__":
    unittest.main()
