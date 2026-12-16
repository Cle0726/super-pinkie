"""Release Verify must use the same reviewed core and both UI browsers."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import textwrap
import unittest

WORKFLOWS = Path(__file__).resolve().parents[1] / ".github" / "workflows"
VERIFY = (WORKFLOWS / "verify.yml").read_text(encoding="utf-8")


class ReleaseVerifyRouting(unittest.TestCase):
    def test_release_callers_pin_cle_and_install_both_browsers(self):
        for filename in ("release.yml", "release-candidate.yml"):
            with self.subTest(filename=filename):
                job = (WORKFLOWS / filename).read_text(encoding="utf-8")
                self.assertIn("uses: ./.github/workflows/verify.yml\n    with:\n      core_target: cle", job)
        self.assertIn("install --with-deps webkit chromium", VERIFY)
        self.assertIn('export PINKIE_CLE_CORE_TARBALL="$VERIFIED_CLE_TARBALL"', VERIFY)
        self.assertIn('node tools/core/manifest.mjs fetch-cle', VERIFY)

    @unittest.skipUnless(os.name == "posix" and shutil.which("bash"), "Linux Verify shell")
    def test_real_selector_rejects_implicit_or_unknown_reusable_targets(self):
        step = VERIFY.split("id: verify_core", 1)[1].split("      - uses:", 1)[0]
        selector = textwrap.dedent(step.split("run: |\n", 1)[1])
        repo = "fixture/project"
        ref = "refs/heads/fix/windows-smoke"
        for requested, event, workflow, expected in (
            ("cle", "workflow_dispatch", "release-candidate", "cle"),
            ("cle", "push", "release", "cle"),
            ("", "push", "verify", "upstream"),
            ("", "push", "release", None),
            ("upstream", "push", "release", None),
            ("", "workflow_dispatch", "verify", None),
        ):
            with self.subTest(requested=requested, event=event, workflow=workflow), tempfile.TemporaryDirectory() as tmp:
                out = Path(tmp) / "output"
                result = subprocess.run(
                    ["bash", "-eu", "-c", selector], capture_output=True, text=True,
                    env={"PATH": os.environ["PATH"], "GITHUB_OUTPUT": str(out),
                         "REQUESTED_CORE": requested, "GITHUB_EVENT_NAME": event,
                         "GITHUB_REF": ref, "GITHUB_REPOSITORY": repo,
                         "GITHUB_WORKFLOW_REF": f"{repo}/.github/workflows/{workflow}.yml@{ref}"},
                )
                if expected:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(out.read_text().strip(), "target=" + expected)
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse(out.exists())
