"""边界场景补测：tools/macos-package/smoke_launch.py 覆盖 macos_candidate_smoke_test.py（只测 owned_processes）
之外的关键路径——固定端口占用时必须在拉起任何进程前就失败、原生启动器刚起就从进程表消失的早退识别、
stop_owned 对新重新挂靠（reparent）子进程追上去清理直到进程表和网关都干净才收尾、清理两轮 grace 期都
耗尽后的兜底超时报错、以及 CLI 入口对缺失必填参数与非一次性 macOS GitHub Actions 跑者的守卫。

全部通过 mock 隔离真实进程表、信号、时钟、网络探测与子进程创建；绝不启动真实超級碧琪.app、绝不绑定
或探测真实 18789/18889/18891 端口、绝不依赖真实 /bin/ps 输出、绝不实际 sleep。stop_owned 用到 POSIX
信号（SIGKILL 在 Windows 上不存在），按仓库既有约定（见 ui_polish_mac_update_test.py 里 stage-git-update
测试对 win32 的 skipIf）跳过 win32。
"""

import contextlib
import importlib.util
import io
import os
from pathlib import Path
import signal
import sys
import tempfile
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools/macos-package/smoke_launch.py"
SPEC = importlib.util.spec_from_file_location("macos_smoke_launch_boundary", SCRIPT)
smoke = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(smoke)


@unittest.skipIf(sys.platform == "win32", "macOS release smoke launcher (POSIX signals, /bin/ps)")
class MacosSmokeLaunchBoundaryTest(unittest.TestCase):

    # ---------- 端口占用：任何一个夹具端口已被占用时，必须在 spawn 任何进程之前就失败 ----------

    def test_launch_raises_before_spawning_when_a_fixture_port_is_already_in_use(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-mac-smoke-boundary-") as temporary:
            root = Path(temporary)
            with mock.patch.object(smoke, "gateway_listening", side_effect=lambda port=18789: port == 18889), \
                    mock.patch("subprocess.Popen") as popen:
                with self.assertRaisesRegex(RuntimeError, r"already in use: \[18889\]"):
                    smoke.launch(root / "package", root / "profile", "port-occupied")
            popen.assert_not_called()

    # ---------- 进程残留清理（早退识别）：原生启动器刚起就从进程表消失，必须判定失败而不是当成正常收尾 ----------

    def test_launch_raises_when_native_launcher_exits_before_the_first_process_snapshot(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-mac-smoke-boundary-") as temporary:
            root = Path(temporary)
            fake_process = mock.Mock()
            fake_process.pid = 4242
            fake_process.poll.return_value = 0
            with mock.patch.object(smoke, "gateway_listening", return_value=False), \
                    mock.patch.object(smoke, "process_table", return_value={}), \
                    mock.patch("subprocess.Popen", return_value=fake_process):
                with self.assertRaisesRegex(RuntimeError, "did not remain running"):
                    smoke.launch(root / "package", root / "profile", "instant-exit")
            self.assertTrue((root / "profile/instant-exit-launcher.log").exists())

    # ---------- 进程残留清理：子进程被重新挂靠（reparent）后仍要追上去发信号，直到进程表和网关都干净才收尾 ----------

    def test_stop_owned_discovers_and_signals_a_reparented_descendant_before_returning(self):
        process = mock.Mock()
        process.poll.return_value = 0
        owned = {21: "proc-21-start"}
        tables = iter([
            {21: (1, "proc-21-start")},
            {21: (1, "proc-21-start"), 22: (21, "proc-22-start")},
            {},
        ])
        killed = []
        with mock.patch.object(smoke, "process_table", side_effect=lambda: next(tables)), \
                mock.patch.object(smoke, "gateway_listening", return_value=False), \
                mock.patch("time.monotonic", return_value=0.0), \
                mock.patch("time.sleep", return_value=None), \
                mock.patch("os.kill", side_effect=lambda pid, sig: killed.append((pid, sig))):
            smoke.stop_owned(process, owned)
        self.assertEqual(set(killed), {(21, signal.SIGTERM), (22, signal.SIGTERM)})

    # ---------- 超时：信号发了但子进程死活不退，必须在两轮 grace 期都耗尽后报错，而不是无限等待 ----------

    def test_stop_owned_raises_after_both_grace_periods_when_descendants_refuse_to_die(self):
        process = mock.Mock()
        process.poll.return_value = None
        owned = {11: "proc-11-start"}
        stuck_table = {11: (1, "proc-11-start"), 12: (11, "proc-12-start")}
        clock = iter(float(tick) for tick in range(0, 10_000))
        killed = []
        with mock.patch.object(smoke, "process_table", return_value=stuck_table), \
                mock.patch.object(smoke, "gateway_listening", return_value=True), \
                mock.patch("time.monotonic", side_effect=lambda: next(clock)), \
                mock.patch("time.sleep", return_value=None), \
                mock.patch("os.kill", side_effect=lambda pid, sig: killed.append((pid, sig))):
            with self.assertRaisesRegex(RuntimeError, "did not stop"):
                smoke.stop_owned(process, owned)
        self.assertEqual({sig for _, sig in killed}, {signal.SIGTERM, signal.SIGKILL})
        self.assertEqual({pid for pid, sig in killed if sig == signal.SIGTERM}, {11, 12})
        self.assertEqual({pid for pid, sig in killed if sig == signal.SIGKILL}, {11, 12})

    # ---------- 非法参数：缺少必填 --app 时 argparse 必须以标准的用法错误退出，不往下跑真实检查 ----------

    def test_main_rejects_invocation_missing_the_required_app_argument(self):
        with mock.patch.object(sys, "platform", "darwin"), \
                mock.patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}, clear=True), \
                mock.patch.object(sys, "argv", ["smoke_launch.py"]), \
                contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as failure:
                smoke.main()
        self.assertEqual(failure.exception.code, 2)

    # ---------- 非法调用前置条件：不是一次性 macOS GitHub Actions 跑者时必须拒绝，连参数都不解析 ----------

    def test_main_refuses_to_run_outside_a_disposable_macos_github_actions_runner(self):
        with mock.patch.object(sys, "platform", "linux"), \
                mock.patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}, clear=True), \
                mock.patch.object(sys, "argv", ["smoke_launch.py", "--app", "/tmp/whatever"]):
            with self.assertRaisesRegex(SystemExit, "disposable macOS GitHub Actions runner"):
                smoke.main()
        with mock.patch.object(sys, "platform", "darwin"), \
                mock.patch.dict(os.environ, {}, clear=True), \
                mock.patch.object(sys, "argv", ["smoke_launch.py", "--app", "/tmp/whatever"]):
            with self.assertRaisesRegex(SystemExit, "disposable macOS GitHub Actions runner"):
                smoke.main()


if __name__ == "__main__":
    unittest.main()
