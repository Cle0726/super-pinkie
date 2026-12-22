"""The old Work First preparation entries must fail without staging anything."""

import contextlib
import io
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest import mock


SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "tools"
    / "claude-deploy"
    / "prepare-work-first-completion.py"
)


class RetiredPrepare(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "out"
        self.candidate = self.root / "candidate"

        # Fail before a regression can touch the actual app or launch any tool.
        guards = contextlib.ExitStack()
        self.addCleanup(guards.close)
        guards.enter_context(mock.patch.object(Path, "home", return_value=self.root / "home"))
        for target in (
            "os.mkdir",
            "pathlib.Path.write_text",
            "pathlib.Path.write_bytes",
            "shutil.copy2",
            "shutil.copytree",
            "subprocess.Popen",
        ):
            guards.enter_context(
                mock.patch(target, side_effect=AssertionError(f"Unexpected side effect: {target}"))
            )

    def run_cli(self, *args):
        with mock.patch.object(sys, "argv", [str(SCRIPT), *args]):
            runpy.run_path(str(SCRIPT), run_name="__main__")

    def assert_retired(self, invoke):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            with self.assertRaises(SystemExit) as error:
                invoke()
        self.assertEqual(error.exception.code, 1)
        self.assertEqual(stdout.getvalue(), "")
        message = stderr.getvalue().strip()
        for part in ("已退役", "#841", "cle-core 内核", "不再打补丁"):
            self.assertIn(part, message)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_legacy_cli_arguments(self):
        self.assert_retired(
            lambda: self.run_cli("--out", str(self.out), "--plugin-candidate", str(self.candidate))
        )

    def test_cli_without_arguments(self):
        self.assert_retired(self.run_cli)

    def test_legacy_imported_prepare(self):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            prepare = runpy.run_path(str(SCRIPT))["prepare"]
        self.assertEqual((stdout.getvalue(), stderr.getvalue()), ("", ""))
        self.assertEqual(list(self.root.iterdir()), [])

        self.assert_retired(lambda: prepare(out=self.out, plugin_candidate=self.candidate))

    def test_help_keeps_old_options_and_retirement_notice(self):
        stdout = io.StringIO()
        with contextlib.redirect_stdout(stdout):
            with self.assertRaises(SystemExit) as error:
                self.run_cli("--help")
        self.assertEqual(error.exception.code, 0)
        help_text = " ".join(stdout.getvalue().split())
        for part in ("--out", "--plugin-candidate", "已退役", "cle-core 内核"):
            self.assertIn(part, help_text)
        self.assertEqual(list(self.root.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
