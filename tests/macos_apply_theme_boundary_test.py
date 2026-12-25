"""Boundary tests for installer/macos/apply-theme.sh.

Pure additions: no production code is touched. Every test runs against a
temporary HOME/state root with a cloned script under an isolated fake
REPO_ROOT, and never touches the real packaged App, the user's real home
directory, or port 18789. This script is macOS-only (shasum, PlistBuddy,
codesign, xcrun all appear unconditionally in its main path), so the whole
file is gated to darwin.
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
APPLY_THEME = REPO / "installer/macos/apply-theme.sh"

MACOS_BASH = sys.platform == "darwin" and bool(shutil.which("bash"))


def _not_root():
    return not hasattr(os, "geteuid") or os.geteuid() != 0


def _write(path: Path, content: str = ""):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


@unittest.skipUnless(MACOS_BASH, "installer/macos/apply-theme.sh is macOS-only")
class ApplyThemeBoundaryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-apply-theme-test-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        self.repo = self.root / "bundle"
        self.installer = self.repo / "installer/macos"
        self.installer.mkdir(parents=True)
        shutil.copy2(APPLY_THEME, self.installer / "apply-theme.sh")
        (self.installer / "apply-theme.sh").chmod(0o755)

    def _write_fake_bundle_py(self):
        _write(
            self.repo / "tools/ui-parity/bundle.py",
            "import sys\n"
            "from pathlib import Path\n"
            "args = sys.argv[1:]\n"
            "control_ui = None\n"
            "for i, a in enumerate(args):\n"
            "    if a == '--control-ui' and i + 1 < len(args):\n"
            "        control_ui = args[i + 1]\n"
            "Path(control_ui, 'pinkie-ui-manifest.json').write_text('{\"ok\": true}\\n', encoding='utf-8')\n",
        )

    def run_apply(self, env_overrides=None):
        env = {
            "HOME": str(self.home),
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
            "PINKIE_PYTHON_BIN": sys.executable,
            "PINKIE_SKIP_APP_BUNDLES": "1",
            "PINKIE_BUNDLE_BUILD_ONLY": "1",
            "OPENCLAW_ROOT": "",
        }
        if env_overrides:
            env.update(env_overrides)
        return subprocess.run(
            ["bash", str(self.installer / "apply-theme.sh")],
            env=env, capture_output=True, text=True, timeout=60,
        )

    # 缺少可用运行时（相当于缺少必需的“主题”运行目标）：脚本必须立即失败退出，
    # 且不能在失败前留下任何半成品（HOME 下不应出现任何新文件）。
    def test_missing_openclaw_runtime_fails_without_partial_writes(self):
        result = self.run_apply()
        self.assertEqual(result.returncode, 1)
        self.assertIn("C.le. compatibility runtime not found", result.stderr)
        self.assertFalse(self.home.exists() and any(self.home.rglob("*")))

    # UI 皮肤模板缺失：control-ui 目录存在但没有 index.html 时，apply_ui_skin
    # 必须整体跳过（不报错、不创建 manifest），而不是报错或创建半成品文件。
    def test_apply_ui_skin_skips_cleanly_when_index_html_missing(self):
        runtime = self.root / "runtime-missing-index"
        control_ui = runtime / "dist/control-ui"
        control_ui.mkdir(parents=True)
        result = self.run_apply(env_overrides={"OPENCLAW_ROOT": str(runtime)})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((control_ui / "pinkie-ui-manifest.json").exists())

    # 目标目录不存在：LAUNCHER_APP_PATH 指向的 App 包根本不存在时，所有
    # 同步/重建/重签步骤都必须是空操作，不会凭空创建该目录或报错。
    def test_nonexistent_launcher_app_path_is_a_clean_noop(self):
        runtime = self.root / "runtime-no-app"
        (runtime / "dist/control-ui").mkdir(parents=True)
        missing_app = self.root / "DoesNotExist.app"
        result = self.run_apply(env_overrides={
            "OPENCLAW_ROOT": str(runtime),
            "PINKIE_SKIP_APP_BUNDLES": "0",
            "PINKIE_APP_PATH": str(missing_app),
        })
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(missing_app.exists())

    # 目标目录只读：control-ui 目录只读时写入 manifest 必须失败退出（不能静默
    # 吞掉写入失败），且失败点之后的步骤（标题替换）绝不能执行，不留半成品。
    @unittest.skipUnless(_not_root(), "root 会绕过只读目录保护")
    def test_readonly_control_ui_fails_loudly_without_half_finished_state(self):
        runtime = self.root / "runtime-readonly"
        control_ui = runtime / "dist/control-ui"
        control_ui.mkdir(parents=True)
        original_html = "<html><head><title>原始占位</title></head></html>\n"
        (control_ui / "index.html").write_text(original_html, encoding="utf-8")
        self._write_fake_bundle_py()
        control_ui.chmod(0o555)
        try:
            result = self.run_apply(env_overrides={"OPENCLAW_ROOT": str(runtime)})
        finally:
            control_ui.chmod(0o755)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((control_ui / "index.html").read_text(encoding="utf-8"), original_html)
        self.assertFalse((control_ui / "pinkie-ui-manifest.json").exists())

    # 幂等：连续两次对同一个 control-ui 应用皮肤，第二次不应产生任何内容变化
    # （manifest 与标题替换结果都必须和第一次完全一致）。
    def test_apply_ui_skin_is_idempotent_across_repeated_runs(self):
        runtime = self.root / "runtime-idempotent"
        control_ui = runtime / "dist/control-ui"
        control_ui.mkdir(parents=True)
        (control_ui / "index.html").write_text(
            "<html><head><title>旧标题</title></head></html>\n", encoding="utf-8",
        )
        self._write_fake_bundle_py()
        first = self.run_apply(env_overrides={"OPENCLAW_ROOT": str(runtime)})
        self.assertEqual(first.returncode, 0, first.stderr)
        manifest_after_first = (control_ui / "pinkie-ui-manifest.json").read_text(encoding="utf-8")
        html_after_first = (control_ui / "index.html").read_text(encoding="utf-8")
        self.assertIn("Super Pinkie", html_after_first)

        second = self.run_apply(env_overrides={"OPENCLAW_ROOT": str(runtime)})
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertEqual(
            (control_ui / "pinkie-ui-manifest.json").read_text(encoding="utf-8"),
            manifest_after_first,
        )
        self.assertEqual(
            (control_ui / "index.html").read_text(encoding="utf-8"),
            html_after_first,
        )


if __name__ == "__main__":
    unittest.main()
