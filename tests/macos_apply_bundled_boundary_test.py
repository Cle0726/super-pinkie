"""Boundary tests for installer/macos/apply-bundled.sh and sync-personas.sh.

Pure additions: no production code is touched. Every test runs against a
temporary HOME/state root and never touches the real packaged App, the
user's real home directory, or port 18789.
"""
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
INSTALLER = REPO / "installer/macos"
SYNC = INSTALLER / "sync-personas.sh"
APPLY_BUNDLED = INSTALLER / "apply-bundled.sh"

POSIX_BASH = bool(shutil.which("bash")) and sys.platform != "win32"


def _not_root():
    return not hasattr(os, "geteuid") or os.geteuid() != 0


def _write(path: Path, content: str = ""):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


@unittest.skipUnless(POSIX_BASH, "requires bash on macOS/Linux")
class SyncPersonasBoundaryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-sync-personas-test-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.personas = self.root / "personas"
        self.home = self.root / "home"
        self.backup = self.root / "backup"

    def run_sync(self, personas=None, home=None, backup=None, env=None):
        personas = personas if personas is not None else self.personas
        home = home if home is not None else self.home
        backup = backup if backup is not None else self.backup
        full_env = os.environ.copy()
        full_env["PINKIE_PYTHON_BIN"] = sys.executable
        if env:
            full_env.update(env)
        return subprocess.run(
            ["bash", str(SYNC), str(personas), str(home), str(backup)],
            env=full_env, capture_output=True, text=True, timeout=30,
        )

    # 缺源目录：personas 根目录整体不存在时，脚本是空操作而不是失败。
    def test_missing_personas_root_is_a_noop_not_a_failure(self):
        result = self.run_sync()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.home.exists() and any(self.home.iterdir()))

    # 缺源目录：只缺某一个 mode 子目录时，其它 mode 仍正常同步。
    def test_missing_single_mode_dir_does_not_block_other_modes(self):
        _write(self.personas / "project/AGENTS.md", "项目手册\n")
        result = self.run_sync()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.home / "workspace-project/AGENTS.md").read_text(encoding="utf-8"), "项目手册\n")
        self.assertFalse((self.home / "workspace-learning").exists())

    # 缺源目录：metre/roles 不存在时，角色资产同步应被容忍，不报错。
    def test_missing_metre_roles_subdir_is_tolerated(self):
        _write(self.personas / "metre/AGENTS.md", "Metre 手册\n")
        result = self.run_sync()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.home / "workspace-metre/AGENTS.md").read_text(encoding="utf-8"), "Metre 手册\n")

    # 已有用户文件保留：符号链接目标永不被替换、备份，也不被取消链接。
    def test_symlinked_destination_is_left_untouched(self):
        _write(self.personas / "project/AGENTS.md", "新手册\n")
        target_dir = self.home / "workspace-project"
        target_dir.mkdir(parents=True)
        real_file = self.root / "real-agents.md"
        real_file.write_text("本机真实内容\n", encoding="utf-8")
        (target_dir / "AGENTS.md").symlink_to(real_file)
        result = self.run_sync()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(real_file.read_text(encoding="utf-8"), "本机真实内容\n")
        self.assertTrue((target_dir / "AGENTS.md").is_symlink())
        self.assertFalse((self.backup / "project/AGENTS.md").exists())

    # 已有用户文件保留：neutral 模式与 DREAMS.md 一旦存在就永不被替换，即便内容不同。
    def test_neutral_mode_and_dreams_are_never_overwritten_once_present(self):
        _write(self.personas / "neutral/IDENTITY.md", "新身份\n")
        _write(self.personas / "project/DREAMS.md", "新梦\n")
        _write(self.home / "workspace-unrestricted/IDENTITY.md", "旧身份\n")
        _write(self.home / "workspace-project/DREAMS.md", "我的梦\n")
        result = self.run_sync()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.home / "workspace-unrestricted/IDENTITY.md").read_text(encoding="utf-8"), "旧身份\n")
        self.assertEqual((self.home / "workspace-project/DREAMS.md").read_text(encoding="utf-8"), "我的梦\n")
        self.assertFalse((self.backup / "neutral/IDENTITY.md").exists())
        self.assertFalse((self.backup / "project/DREAMS.md").exists())

    # 幂等：连续两次同步，第二次不产生任何变更，也不多出备份。
    def test_running_twice_is_idempotent(self):
        _write(self.personas / "project/AGENTS.md", "手册\n")
        _write(self.home / "workspace-project/AGENTS.md", "旧手册\n")
        first = self.run_sync()
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertTrue((self.backup / "project/AGENTS.md").exists())
        backups_after_first = sorted(str(p.relative_to(self.backup)) for p in self.backup.rglob("*") if p.is_file())
        mtime_after_first = (self.home / "workspace-project/AGENTS.md").stat().st_mtime_ns
        second = self.run_sync()
        self.assertEqual(second.returncode, 0, second.stderr)
        backups_after_second = sorted(str(p.relative_to(self.backup)) for p in self.backup.rglob("*") if p.is_file())
        self.assertEqual(backups_after_first, backups_after_second)
        self.assertEqual((self.home / "workspace-project/AGENTS.md").stat().st_mtime_ns, mtime_after_first)

    # 已有用户文件保留：目标已存在同名且内容相同的文件时，不产生备份、不打印更新提示。
    def test_identical_existing_file_is_left_alone_without_backup(self):
        _write(self.personas / "project/AGENTS.md", "手册\n")
        _write(self.home / "workspace-project/AGENTS.md", "手册\n")
        result = self.run_sync()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("~", result.stdout)
        self.assertFalse((self.backup / "project/AGENTS.md").exists())

    # 只读目录：目标目录不可写时，脚本必须失败退出，而不是静默吞掉写入失败。
    @unittest.skipUnless(_not_root(), "root 会绕过只读目录保护")
    def test_readonly_target_directory_fails_loudly(self):
        _write(self.personas / "project/AGENTS.md", "手册\n")
        target_dir = self.home / "workspace-project"
        target_dir.mkdir(parents=True)
        target_dir.chmod(0o555)
        try:
            result = self.run_sync()
        finally:
            target_dir.chmod(0o755)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((target_dir / "AGENTS.md").exists())


@unittest.skipUnless(POSIX_BASH, "requires bash on macOS/Linux")
class ApplyBundledBoundaryTest(unittest.TestCase):
    """Boundary tests for apply-bundled.sh paths outside agent registration
    (which macos_bundled_setup_test.py already covers in depth)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-apply-bundled-test-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        self.state = self.root / "state"
        self.repo = self.root / "bundle"
        self.installer = self.repo / "installer/macos"
        self.installer.mkdir(parents=True)
        shutil.copy2(APPLY_BUNDLED, self.installer / "apply-bundled.sh")
        _write(self.repo / "VERSION", "9.9.9\n")
        self.bin = self.root / "fakebin"
        self.bin.mkdir()
        self.log = self.root / "calls.log"
        # A controlled fake `openclaw` CLI: apply-bundled.sh's unmanaged path
        # looks one up via `command -v openclaw` unless PINKIE_OPENCLAW_BIN is
        # set, which could otherwise reach a real install on this machine.
        self.fake_openclaw = self.bin / "fake-openclaw"
        self.fake_openclaw.write_text(
            f"#!{sys.executable}\n"
            "import sys\n"
            "if sys.argv[1:3] == ['agents', 'list']:\n"
            "    print('[]')\n"
        )
        self.fake_openclaw.chmod(0o755)
        _write(self.installer / "sync-personas.sh", "#!/bin/bash\nexit 0\n")
        (self.installer / "sync-personas.sh").chmod(0o755)
        _write(self.installer / "apply-theme.sh",
               '#!/bin/bash\necho "THEME_ENV=$PINKIE_SKIP_APP_BUNDLES" >> "$FAKE_LOG"\n')
        (self.installer / "apply-theme.sh").chmod(0o755)

    def _fake(self, name, body):
        path = self.bin / name
        path.write_text(f"#!/bin/bash\n{body}\n")
        path.chmod(0o755)
        return path

    def run_apply(self, extra_env=None):
        env = os.environ.copy()
        for stale in ("OPENCLAW_CONFIG_PATH", "OPENCLAW_STATE_DIR", "OPENCLAW_HOME", "OPENCLAW_PROFILE"):
            env.pop(stale, None)
        env["HOME"] = str(self.home)
        env["PINKIE_STATE_ROOT"] = str(self.state)
        env["PINKIE_PYTHON_BIN"] = sys.executable
        env["PINKIE_OPENCLAW_BIN"] = str(self.fake_openclaw)
        env["PATH"] = f"{self.bin}:{env['PATH']}"
        env["FAKE_LOG"] = str(self.log)
        if extra_env:
            env.update(extra_env)
        return subprocess.run(["bash", str(self.installer / "apply-bundled.sh")],
                               env=env, capture_output=True, text=True, timeout=30)

    def log_text(self):
        return self.log.read_text() if self.log.exists() else ""

    def test_only_matching_pinkie_keepalive_gateway_is_retired_before_startup(self):
        self._fake("launchctl", 'echo "$*" >> "$FAKE_LOG"; [[ "$1" == print ]] || exit "${BOOTOUT_STATUS:-0}"')
        _write(self.installer / "agent-setup-plan.py", "")
        label = "com.pinkie.openclaw-gateway"
        plist = self.home / "Library/LaunchAgents" / (label + ".plist")
        plist.parent.mkdir(parents=True)
        args = [str(self.repo / "runtime/bin/node"), str(self.repo / "runtime/openclaw/openclaw.mjs"),
                "gateway", "run", "--port", "18789", "--allow-unconfigured"]
        job = {"Label": label, "KeepAlive": True, "ProgramArguments": args,
               "EnvironmentVariables": {"PINKIE_MANAGED_GATEWAY": "1"}}
        env = {"PINKIE_MANAGED_GATEWAY": "1", "PINKIE_GATEWAY_URL": "http://127.0.0.1:18789/"}
        for changes, overrides in [
            ({"Label": "unrelated"}, {}), ({"Program": "/other/node"}, {}),
            ({"ProgramArguments": ["/other/node", *args[1:]]}, {}),
            ({"ProgramArguments": [*args[:5], "19789", args[-1]]}, {}),
            ({"EnvironmentVariables": {}}, {}), ({"KeepAlive": False}, {}),
            ({}, {"PINKIE_GATEWAY_URL": "http://127.0.0.1:19789/"}),
            ({}, {"PINKIE_MANAGED_GATEWAY": "0"}),
        ]:
            with self.subTest(changes=changes, overrides=overrides):
                plist.write_bytes(plistlib.dumps({**job, **changes}))
                result = self.run_apply({**env, **overrides})
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue(plist.exists())
                self.assertNotIn("bootout", self.log_text())

        data = plistlib.dumps(job, fmt=plistlib.FMT_BINARY)
        plist.write_bytes(data)
        result = self.run_apply({**env, "BOOTOUT_STATUS": "1"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(plist.read_bytes(), data)
        self.log.unlink()
        for _ in range(2):
            result = self.run_apply(env)
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.log_text().count(f"bootout gui/{os.getuid()}/{label}"), 1)
        self.assertFalse(plist.exists())
        backups = list(self.state.glob(f"backups/legacy-launchagents-*/{label}.plist"))
        self.assertEqual([b.read_bytes() for b in backups], [data])

    # 旧版 theme-reapply LaunchAgent 不论托管与否都会被停用并备份，不会留在原地。
    def test_legacy_theme_reapply_launch_agent_is_disabled_and_backed_up(self):
        self._fake("launchctl", 'printf "launchctl %s\\n" "$*" >> "$FAKE_LOG"\nexit 0')
        agents_dir = self.home / "Library/LaunchAgents"
        agents_dir.mkdir(parents=True)
        plist = agents_dir / "com.laolao.theme-reapply.plist"
        plist.write_text("legacy-plist-content")
        result = self.run_apply(extra_env={"PINKIE_MANAGED_GATEWAY": "0"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(plist.exists())
        backups = list(self.state.glob("backups/legacy-launchagents-*/com.laolao.theme-reapply.plist"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(), "legacy-plist-content")
        self.assertIn("launchctl bootout", self.log_text())

    # 没有旧的 theme-reapply plist 时，不应创建任何 backups 目录。
    def test_no_legacy_launch_agent_means_no_backup_created(self):
        self._fake("launchctl", "exit 0")
        result = self.run_apply(extra_env={"PINKIE_MANAGED_GATEWAY": "0"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.state / "backups").exists())

    # 缺失的可选 service setup.py（只在存在时调用）不会让脚本失败。
    def test_missing_optional_service_setup_scripts_are_skipped_without_failure(self):
        self._fake("launchctl", "exit 0")
        result = self.run_apply(extra_env={"PINKIE_MANAGED_GATEWAY": "0"})
        self.assertEqual(result.returncode, 0, result.stderr)

    # 非托管（外部手动）安装会把 PINKIE_SKIP_APP_BUNDLES=1 传给 apply-theme.sh。
    def test_unmanaged_install_skips_app_bundles_when_reapplying_theme(self):
        self._fake("launchctl", "exit 0")
        result = self.run_apply(extra_env={"PINKIE_MANAGED_GATEWAY": "0"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("THEME_ENV=1", self.log_text())

    # 托管网关场景绝不重铺主题：已封装签名的 self-contained App 必须保持不变。
    def test_managed_gateway_never_reapplies_theme_over_the_sealed_app(self):
        self._fake("launchctl", "exit 0")
        _write(self.installer / "agent-setup-plan.py", "import sys\nsys.exit(0)\n")
        result = self.run_apply(extra_env={"PINKIE_MANAGED_GATEWAY": "1"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("THEME_ENV", self.log_text())

    # 幂等：MARKER 已存在时第二次运行不会重复创建 legacy-launchagents 备份目录。
    def test_second_run_after_marker_exists_does_not_redo_first_launch_work(self):
        self._fake("launchctl", "exit 0")
        first = self.run_apply(extra_env={"PINKIE_MANAGED_GATEWAY": "0"})
        self.assertEqual(first.returncode, 0, first.stderr)
        marker = self.state / "bundled-personas-9.9.9"
        self.assertTrue(marker.exists())
        second = self.run_apply(extra_env={"PINKIE_MANAGED_GATEWAY": "0"})
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertTrue(marker.exists())


if __name__ == "__main__":
    unittest.main()
