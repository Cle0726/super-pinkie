"""边界场景补测：tools/macos-package/check_runtime.py 里 macos_package_runtime_test.py 尚未覆盖的路径——
缺失 setup.py、安装子进程失败、安装"成功"却没落地插件文件、Node 加载依赖失败、
metre-roles 资产工具子进程失败，以及 main() 的成功/异常/超时退出码与 --metre-roles-snapshot 落盘。

全部通过 mock subprocess.run 隔离，不真正执行安装器或 Node；不触碰真实
/Applications/超級碧琪.app、用户家目录或 18789 端口；纯 Python 标准库，跨平台可跑。
"""

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "mac_check_runtime_boundary", ROOT / "tools/macos-package/check_runtime.py"
)
CHECKER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CHECKER)


def installed_plugin_path(home_str):
    return Path(home_str) / ".openclaw/extensions/pinkie-mode-architecture/index.mjs"


class CheckRuntimeBoundaryTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="pinkie-mac-check-runtime-boundary-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / "SuperPinkie"
        self.mode_architecture = self.root / "services/mode-architecture"
        self.mode_architecture.mkdir(parents=True)
        self.setup_py = self.mode_architecture / "setup.py"
        self.setup_py.write_text("# stub, never executed: subprocess.run is mocked\n", encoding="utf-8")

    # ---------- 缺文件：必须在动用任何子进程之前就报错 ----------

    def test_missing_setup_py_raises_before_any_subprocess(self):
        self.setup_py.unlink()
        with mock.patch.object(CHECKER.subprocess, "run") as run:
            with self.assertRaisesRegex(RuntimeError, "missing mode setup"):
                CHECKER.check(self.root, "fake-node")
            run.assert_not_called()

    # ---------- 安装子进程失败：必须带上 stderr 并中止 ----------

    def test_install_subprocess_failure_raises_with_stderr(self):
        def fake_run(cmd, **kwargs):
            self.assertEqual(cmd[1], "-c")
            return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="install exploded")

        with mock.patch.object(CHECKER.subprocess, "run", side_effect=fake_run):
            with self.assertRaisesRegex(RuntimeError, "could not install its mode plugin"):
                CHECKER.check(self.root, "fake-node")

    # ---------- 安装子进程"成功"退出码却没有落地插件文件 ----------

    def test_install_reports_success_but_leaves_plugin_file_missing(self):
        def fake_run(cmd, **kwargs):
            self.assertEqual(cmd[1], "-c")
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        with mock.patch.object(CHECKER.subprocess, "run", side_effect=fake_run):
            with self.assertRaisesRegex(RuntimeError, "did not install the mode plugin"):
                CHECKER.check(self.root, "fake-node")

    # ---------- Node 加载已安装插件失败：必须带上 stderr 并中止 ----------

    def test_node_load_failure_raises_with_stderr(self):
        def fake_run(cmd, **kwargs):
            if cmd[1] == "-c":
                installed = installed_plugin_path(cmd[4])
                installed.parent.mkdir(parents=True, exist_ok=True)
                installed.write_text("export default {};\n", encoding="utf-8")
                return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
            return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="node boom")

        with mock.patch.object(CHECKER.subprocess, "run", side_effect=fake_run):
            with self.assertRaisesRegex(RuntimeError, "cannot load its dependencies"):
                CHECKER.check(self.root, "fake-node")

    # ---------- metre_roles=False（默认）：成功时不做角色资产安装，返回 None ----------

    def test_metre_roles_false_returns_none_and_skips_role_assets(self):
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append(cmd)
            if cmd[1] == "-c":
                installed = installed_plugin_path(cmd[4])
                installed.parent.mkdir(parents=True, exist_ok=True)
                installed.write_text("export default {};\n", encoding="utf-8")
                return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        with mock.patch.object(CHECKER.subprocess, "run", side_effect=fake_run):
            self.assertIsNone(CHECKER.check(self.root, "fake-node"))
        self.assertEqual(len(calls), 2)

    # ---------- metre-roles 资产工具子进程失败 ----------

    def test_metre_roles_asset_tool_failure_raises(self):
        def fake_run(cmd, **kwargs):
            if cmd[1] == "-c":
                installed = installed_plugin_path(cmd[4])
                installed.parent.mkdir(parents=True, exist_ok=True)
                installed.write_text("export default {};\n", encoding="utf-8")
                return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")
            if cmd[1] == "-B":
                return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="role assets exploded")
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        with mock.patch.object(CHECKER.subprocess, "run", side_effect=fake_run):
            with self.assertRaisesRegex(RuntimeError, "could not install role assets"):
                CHECKER.check(self.root, "fake-node", metre_roles=True)


class CheckRuntimeMainBoundaryTest(unittest.TestCase):
    def run_main(self, argv):
        stdout, stderr = io.StringIO(), io.StringIO()
        with mock.patch.object(CHECKER.sys, "argv", ["check_runtime.py"] + argv), \
                contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = CHECKER.main()
        return code, stdout.getvalue(), stderr.getvalue()

    def test_main_returns_zero_and_prints_ok_on_success(self):
        with mock.patch.object(CHECKER, "check", return_value=None):
            code, out, err = self.run_main(["--resource-root", "R", "--node", "N"])
        self.assertEqual(code, 0)
        self.assertIn("Mac mode plugin fresh-install import OK", out)
        self.assertEqual(err, "")

    def test_main_returns_one_and_prints_error_on_runtime_error(self):
        with mock.patch.object(CHECKER, "check", side_effect=RuntimeError("boundary boom")):
            code, out, err = self.run_main(["--resource-root", "R", "--node", "N"])
        self.assertEqual(code, 1)
        self.assertIn("boundary boom", err)
        self.assertNotIn("OK", out)

    def test_main_returns_one_on_subprocess_timeout(self):
        timeout = subprocess.TimeoutExpired(cmd=["node"], timeout=60)
        with mock.patch.object(CHECKER, "check", side_effect=timeout):
            code, out, err = self.run_main(["--resource-root", "R", "--node", "N"])
        self.assertEqual(code, 1)
        self.assertIn("timed out", err)
        self.assertNotIn("OK", out)

    def test_main_writes_metre_roles_snapshot_file_on_success(self):
        receipt = {"officialCount": 33, "ok": True}
        with tempfile.TemporaryDirectory(prefix="pinkie-mac-check-runtime-snapshot-") as temporary:
            snapshot = Path(temporary) / "snapshot.json"
            with mock.patch.object(CHECKER, "check", return_value=receipt) as check:
                code, out, _ = self.run_main([
                    "--resource-root", "R", "--node", "N",
                    "--metre-roles-snapshot", str(snapshot),
                ])
            self.assertEqual(code, 0)
            self.assertIn("OK", out)
            self.assertEqual(check.call_args.kwargs.get("metre_roles"), True)
            self.assertEqual(json.loads(snapshot.read_text(encoding="utf-8")), receipt)

    def test_main_does_not_write_snapshot_file_when_check_raises(self):
        with tempfile.TemporaryDirectory(prefix="pinkie-mac-check-runtime-snapshot-") as temporary:
            snapshot = Path(temporary) / "snapshot.json"
            with mock.patch.object(CHECKER, "check", side_effect=RuntimeError("boundary boom")):
                code, _, err = self.run_main([
                    "--resource-root", "R", "--node", "N",
                    "--metre-roles-snapshot", str(snapshot),
                ])
            self.assertEqual(code, 1)
            self.assertIn("boundary boom", err)
            self.assertFalse(snapshot.exists())


if __name__ == "__main__":
    unittest.main()
