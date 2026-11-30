"""Boundary tests for installer/macos/apply-theme.sh's reseal_app_on_exit.

reseal_app_on_exit is an EXIT trap: it inspects DID_CHANGE / a codesign
--verify guard to decide whether the App bundle needs resealing, then walks a
preserve-metadata -> fresh ad-hoc -> stable-identity -> final-verify chain,
and finally re-exits with the original exit code (bumped to 1 on any
resealing failure).

Pure additions: no production code is touched. Each test slices the exact
function text out of the real file (by locating unique literal markers),
appends `trap reseal_app_on_exit EXIT; exit <code>` to fire it exactly the
way the real script does, and runs that under `bash -c` inside a throwaway
temp dir with a PATH-stub `codesign` that returns configurable exit
codes/output per call kind (matched by its distinguishing flags) and logs
every invocation. Nothing here touches a real App bundle, the user's real
home directory, or port 18789. This script is macOS-only (codesign usage),
so the whole file is gated to darwin.
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
APPLY_THEME = REPO / "installer/macos/apply-theme.sh"

IS_DARWIN = sys.platform == "darwin"

CODESIGN_STUB_SOURCE = """#!{python}
import json
import os
import sys

args = sys.argv[1:]
log_path = os.environ.get("CODESIGN_LOG")
if log_path:
    with open(log_path, "a", encoding="utf-8") as fh:
        fh.write(" ".join(args) + "\\n")

with open(os.environ["CODESIGN_CONFIG"], encoding="utf-8") as fh:
    config = json.load(fh)

if "-dvv" in args:
    sys.stdout.write(config.get("dvv_output", ""))
    sys.exit(0)
if "-dr" in args and "-" in args:
    sys.stdout.write(config.get("dr_output", ""))
    sys.exit(config.get("dr_exit", 0))
if "--preserve-metadata=identifier,requirements,entitlements,flags,runtime" in args:
    sys.exit(config.get("preserve_sign", 0))
if "--requirements" in args:
    sys.exit(config.get("stable_sign", 0))
if "--deep" in args and "--options" in args:
    sys.exit(config.get("fresh_sign", 0))
if "--verify" in args and "--deep" in args and "--strict" in args:
    state_path = os.environ["CODESIGN_CONFIG"] + ".verify_count"
    count = 0
    if os.path.exists(state_path):
        count = int(open(state_path, encoding="utf-8").read() or "0")
    results = config.get("verify", [0])
    idx = min(count, len(results) - 1)
    with open(state_path, "w", encoding="utf-8") as fh:
        fh.write(str(count + 1))
    sys.exit(results[idx])
sys.exit(0)
"""


def _reseal_snippet():
    text = APPLY_THEME.read_text(encoding="utf-8")
    start = text.index("reseal_app_on_exit() {")
    end = text.index("\nsync_agent_avatars() {", start)
    return text[start:end]


@unittest.skipUnless(IS_DARWIN, "reseal_app_on_exit is macOS-only (codesign)")
class ResealAppOnExitBoundaryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="pinkie-reseal-test-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.fakebin = self.root / "fakebin"
        self.fakebin.mkdir()
        self.app_path = self.root / "Pinkie.app"
        self.codesign_log = self.root / "codesign.log"
        self.codesign_config = self.root / "codesign_config.json"

    def _write_codesign_stub(self, config):
        self.codesign_config.write_text(json.dumps(config), encoding="utf-8")
        stub = self.fakebin / "codesign"
        stub.write_text(CODESIGN_STUB_SOURCE.format(python=sys.executable), encoding="utf-8")
        stub.chmod(0o755)

    def _log_text(self):
        if self.codesign_log.exists():
            return self.codesign_log.read_text(encoding="utf-8")
        return ""

    def run_reseal(self, exit_code, config, did_change="1", skip_app_bundles="0", app_exists=True):
        self._write_codesign_stub(config)
        if app_exists:
            (self.app_path / "Contents/MacOS").mkdir(parents=True, exist_ok=True)
        env = dict(os.environ)
        env["PATH"] = f"{self.fakebin}:{env['PATH']}"
        env["CODESIGN_LOG"] = str(self.codesign_log)
        env["CODESIGN_CONFIG"] = str(self.codesign_config)
        env["LAUNCHER_APP_PATH"] = str(self.app_path)
        env["DID_CHANGE"] = did_change
        env["SKIP_APP_BUNDLES"] = skip_app_bundles
        script = _reseal_snippet() + f"\ntrap reseal_app_on_exit EXIT\nexit {exit_code}\n"
        return subprocess.run(
            ["bash", "-c", script],
            cwd=self.root, env=env, capture_output=True, text=True, timeout=30,
        )

    # DID_CHANGE=0 且 App 不存在：codesign 完全不应被调用，原退出码原样继承。
    def test_no_change_and_missing_app_skips_codesign_and_keeps_exit_code(self):
        result = self.run_reseal(7, config={}, did_change="0", app_exists=False)
        self.assertEqual(result.returncode, 7)
        self.assertEqual(self._log_text(), "")

    # DID_CHANGE=0 但守卫检查 codesign --verify 失败：触发重签（走到
    # preserve-metadata 签名调用），且这次重签成功后应静默（退出码不变）。
    def test_no_change_but_failed_verify_guard_triggers_resign(self):
        result = self.run_reseal(
            0, config={"verify": [1, 0, 0], "preserve_sign": 0},
            did_change="0",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("--preserve-metadata=identifier,requirements,entitlements,flags,runtime", self._log_text())
        self.assertNotIn("error:", result.stderr)
        self.assertNotIn("warning:", result.stderr)

    # SKIP_APP_BUNDLES=1：整个重签流程必须完全跳过，codesign 一次都不调用。
    def test_skip_app_bundles_skips_entire_reseal_flow(self):
        result = self.run_reseal(0, config={}, did_change="1", skip_app_bundles="1")
        self.assertEqual(result.returncode, 0)
        self.assertEqual(self._log_text(), "")

    # 首次 preserve-metadata 签名失败，回退的 --options runtime 新签名也失败：
    # 打印 "error: failed to reseal ..."，原退出码 0 时改写为 1。
    def test_preserve_and_fresh_sign_both_fail_reports_reseal_error(self):
        result = self.run_reseal(
            0, config={"verify": [0], "preserve_sign": 1, "fresh_sign": 1},
            did_change="1",
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn(f"error: failed to reseal {self.app_path}", result.stderr)
        self.assertNotIn("did not verify", result.stderr)
        log = self._log_text()
        self.assertIn("--preserve-metadata=identifier,requirements,entitlements,flags,runtime", log)
        self.assertIn("--options", log)

    # preserve-metadata 签名失败，但回退的新签名成功：打印
    # "warning: resealed ..."，且不应出现任何 error。
    def test_fresh_sign_succeeds_after_preserve_failure_reports_warning(self):
        result = self.run_reseal(
            0, config={"verify": [0, 0], "preserve_sign": 1, "fresh_sign": 0},
            did_change="1",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"warning: resealed {self.app_path} with a fresh local signature", result.stderr)
        self.assertNotIn("error:", result.stderr)

    # preserve-metadata 签名成功且是 adhoc 签名，补签稳定身份 requirements
    # 失败：打印 stable identity 专属错误并把退出码置 1。
    def test_adhoc_stable_identity_resign_failure_reports_identity_error(self):
        result = self.run_reseal(
            0, config={
                "verify": [0, 0], "preserve_sign": 0,
                "dvv_output": "Signature=adhoc\n", "stable_sign": 1,
            },
            did_change="1",
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn(
            "error: failed to preserve C.le.'s stable local permission identity",
            result.stderr,
        )
        self.assertNotIn("failed to reseal", result.stderr)
        self.assertNotIn("did not verify", result.stderr)

    # 所有签名步骤都成功，但最终 codesign --verify 仍失败：打印
    # "error: updated C.le. App signature did not verify" 并把退出码置 1。
    def test_final_verify_failure_after_successful_signing_reports_verify_error(self):
        result = self.run_reseal(
            0, config={"verify": [0, 1], "preserve_sign": 0},
            did_change="1",
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn("error: updated C.le. App signature did not verify", result.stderr)
        self.assertNotIn("failed to reseal", result.stderr)
        self.assertNotIn("stable local permission identity", result.stderr)


if __name__ == "__main__":
    unittest.main()
