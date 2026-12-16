"""边界场景补测：installer/macos/detached-update.sh 里既有测试
（tests/ui_polish_mac_update_test.py 只覆盖 --prepared 分支）尚未覆盖的路径——
重复触发（锁已被占用）、锁文件在失败后正确释放并允许重试、
缺位置参数时 CURRENT_PID/APP_PATH 的默认值不会卡住或出错、
以及普通（非 --prepared）更新流程里 git 拉取失败 / 安装脚本自身失败两种回滚路径。

全部用 subprocess 在 tempfile.TemporaryDirectory() 下跑真实 bash 片段，但把脚本里
检测/停止 18789 网关的片段切掉，默认 App 改用临时目录，打开和通知命令只做记录，
确保无论本机当下是否真的在跑超級碧琪的正式网关，这些测试都不会碰到它、
也绝不触碰真实 /Applications/超級碧琪.app、用户家目录或端口 18789。
"""

import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).parents[1] / "installer/macos/detached-update.sh"
SOURCE = SCRIPT.read_text(encoding="utf-8")

GATEWAY_MARKER = "# The gateway is intentionally detached"
REPO_MARKER = '\nREPO=""\n'
_gateway_start = SOURCE.index(GATEWAY_MARKER)
_repo_start = SOURCE.index(REPO_MARKER, _gateway_start)


# 去掉「检测/停止 18789 网关」与「--prepared 分支」整段，只留锁文件、等待旧进程退出、
# 以及普通 git 更新流程本身；函数定义(gateway_listener_pids 等) 还在源码里，
# 只是从此再也不会被调用。
# 绝对路径不经过 PATH。保留参数展开和 reopen_app 的目录判断，只替换外部调用。
def isolated_script():
    script = SOURCE[:_gateway_start] + SOURCE[_repo_start + 1 :]
    for original, stub, count in (
        ("/Applications/超級碧琪.app", "$HOME/Pinkie.app", 1),
        ("/usr/bin/open", "record_open", 2),
        ("/usr/bin/osascript", "record_notification", 1),
    ):
        if script.count(original) != count:
            raise RuntimeError(f"更新脚本已变化，请先复核测试隔离边界：{original}")
        script = script.replace(original, stub)
    return r"""
record_open() { printf '%s\n' "$1" >> "$HOME/open.log"; }
record_notification() { printf '%s\n' "$1" >> "$HOME/notify.log"; }
""" + script


SAFE_SCRIPT = isolated_script()


@unittest.skipIf(sys.platform == "win32", "macOS detached updater (POSIX shell, git)")
class DetachedUpdateBoundaryTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="pinkie-detached-update-boundary-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.home = self.root / "home"
        self.home.mkdir()
        self.state_root = self.root / "state"
        self.config_root = self.root / "config"
        self.lock_dir = self.state_root / "updates/manual-update.lock"
        self.log_file = self.state_root / "logs/updater.log"
        self.app_path = self.root / "Pinkie.app"

    def base_env(self):
        return {
            "PATH": os.environ["PATH"],
            "GIT_ALLOW_PROTOCOL": "file",
            "GIT_CONFIG_NOSYSTEM": "1",
            "HOME": str(self.home),
            "PINKIE_STATE_ROOT": str(self.state_root),
            "PINKIE_CONFIG_ROOT": str(self.config_root),
        }

    def run_git(self, *args):
        result = subprocess.run(
            ["git", *map(str, args)],
            cwd=self.root,
            env=self.base_env(),
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        return result.stdout.strip()

    def run_script(self, current_pid="0", app_path=None, timeout=30):
        argv = ["/bin/bash", "-c", SAFE_SCRIPT, "fixture"]
        if current_pid is not None:
            argv.append(current_pid)
            if app_path is not None:
                argv.append(str(app_path))
        result = subprocess.run(
            argv,
            cwd=self.root,
            env=self.base_env(),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
        )
        log = self.log_file.read_text(encoding="utf-8") if self.log_file.exists() else ""
        return result, log

    def make_repo_with_update_full(self, update_full_body):
        """一个带 update-full.sh 的真实 git 仓库：origin 是本地裸仓库，不接触网络。"""
        remote = self.root / "remote.git"
        writer = self.root / "writer"
        repo = self.root / "installed"
        self.run_git("init", "--bare", remote)
        self.run_git("init", "-b", "main", writer)
        self.run_git("-C", writer, "config", "user.email", "test@example.invalid")
        self.run_git("-C", writer, "config", "user.name", "Test")
        update_full = writer / "update-full.sh"
        update_full.write_text(update_full_body, encoding="utf-8")
        update_full.chmod(0o755)
        self.run_git("-C", writer, "add", "update-full.sh")
        self.run_git("-C", writer, "commit", "-m", "initial")
        self.run_git("-C", writer, "remote", "add", "origin", remote)
        self.run_git("-C", writer, "push", "origin", "main")
        self.run_git("clone", "--branch", "main", str(remote), str(repo))
        self.run_git("-C", repo, "config", "user.email", "test@example.invalid")
        self.run_git("-C", repo, "config", "user.name", "Test")
        return remote, repo

    def write_config(self, repo):
        self.config_root.mkdir(parents=True, exist_ok=True)
        (self.config_root / "install.env").write_text(
            f"PINKIE_REPO={shlex.quote(str(repo))}\n", encoding="utf-8"
        )

    # ---------- 重复触发：锁已被占用时必须拒绝，且不动既有锁 ----------

    def test_duplicate_trigger_rejected_and_leaves_existing_lock_untouched(self):
        self.lock_dir.mkdir(parents=True)
        marker = self.lock_dir / "owned-by-other-run"
        marker.write_text("still running\n", encoding="utf-8")

        result, log = self.run_script(current_pid="0", app_path=self.app_path)

        self.assertEqual(result.returncode, 0, log)
        self.assertIn("another manual update is already running", log)
        self.assertTrue(self.lock_dir.is_dir())
        self.assertTrue(marker.exists())

    # ---------- 缺位置参数：CURRENT_PID/APP_PATH 用默认值时不卡住、不报错 ----------

    def test_missing_positional_arguments_fall_back_to_defaults_without_hanging(self):
        # 模拟已安装的 App，强制走到重开分支，不能靠目录不存在来避免启动。
        app = self.home / "Pinkie.app"
        app.mkdir()
        _remote, repo = self.make_repo_with_update_full("#!/bin/sh\nexit 0\n")
        self.write_config(repo)

        result, log = self.run_script(current_pid=None)

        self.assertEqual(result.returncode, 0, log)
        self.assertIn(f"old pid=0 app={app}", log)
        self.assertEqual((self.home / "open.log").read_text().splitlines(), [str(app)])
        self.assertTrue((self.home / "notify.log").is_file())
        self.assertNotIn("another manual update is already running", log)
        self.assertIn("detached update completed", log)

    # ---------- 更新失败回滚：git 拉取失败时不装、锁要释放、之后能重试成功 ----------

    def test_fetch_failure_rolls_back_and_releases_lock_for_a_later_retry(self):
        remote, repo = self.make_repo_with_update_full("#!/bin/sh\nexit 0\n")
        self.write_config(repo)
        self.run_git("-C", repo, "remote", "set-url", "origin", str(self.root / "no-such-remote.git"))

        result, log = self.run_script(current_pid="0", app_path=self.app_path)

        self.assertEqual(result.returncode, 1, log)
        self.assertIn("git fast-forward failed", log)
        self.assertFalse(self.lock_dir.exists(), "失败后必须释放锁，否则下次永远触发不了更新")

        # 修好远端后重试：锁必须能被重新拿到，且这次要走完整条更新流程。
        self.run_git("-C", repo, "remote", "set-url", "origin", str(remote))
        retry_result, retry_log = self.run_script(current_pid="0", app_path=self.app_path)

        self.assertEqual(retry_result.returncode, 0, retry_log)
        self.assertIn("detached update completed", retry_log)
        self.assertFalse(self.lock_dir.exists())

    # ---------- 更新失败回滚：git 拉取成功但安装脚本自身失败 ----------

    def test_installer_failure_is_reported_as_rollback_not_silently_swallowed(self):
        _remote, repo = self.make_repo_with_update_full("#!/bin/sh\nexit 1\n")
        self.write_config(repo)

        result, log = self.run_script(current_pid="0", app_path=self.app_path)

        self.assertEqual(result.returncode, 1, log)
        self.assertIn("installer failed; install-full.sh handled App rollback", log)
        self.assertFalse(self.lock_dir.exists())


if __name__ == "__main__":
    unittest.main()
