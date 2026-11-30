"""Boundary tests for two untested branches inside installer/macos/apply-theme.sh:

1. The apply-computer-v2.mjs call is the one patch invocation in the whole
   OPENCLAW_ROOT patch chain that is deliberately allowed to fail (`if ! ...;
   then echo "warning: ..." >&2; fi`), so a runtime without a matching chunk
   prints a warning and the script keeps going instead of being killed by
   `set -euo pipefail`. No existing test exercises a non-zero exit from this
   call.
2. The OPENCLAW_ROOT resolution chain's first branch: when
   `PINKIE_INSTALL_CORE=1` or `PINKIE_CORE_PREFIX` is set and
   `tools/core/manifest.mjs` exists, the script shells out to that manifest
   to install a pinned core and must prefer the resulting path over the
   bundled app runtime, a PATH `openclaw`, and nvm-installed candidates. The
   existing OPENCLAW_ROOT fallback-chain tests only cover the three branches
   after this one.

Pure additions: no production code is touched. Each test slices the exact
function/condition text out of the real file (reusing the same unique
literal markers the sibling boundary test files already rely on) and sources
or evaluates that slice inside a throwaway temporary HOME under subprocess,
so a change to the real script's logic is what the slice reflects. `node` is
replaced by a logging PATH stub rather than ever invoking a real Node
runtime or the real tools/core/manifest.mjs. Nothing here touches the real
gui domain, the real packaged App, the user's real home directory, or port
18789. This script is macOS-only, so the whole file is gated to darwin.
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


def _script_text():
    return APPLY_THEME.read_text(encoding="utf-8")


def _openclaw_root_block():
    """The OPENCLAW_ROOT multi-level fallback chain (core manifest, bundled
    app runtime, PATH `openclaw`, nvm-installed openclaw)."""
    text = _script_text()
    start = text.index('OPENCLAW_ROOT="${OPENCLAW_ROOT:-}"')
    end = text.index("\nDID_CHANGE=0\n", start)
    return text[start:end]


def _apply_computer_v2_guard_block():
    """`run_runtime_patch` helper + the lone `if ! ...; then echo warning; fi` around apply-computer-v2.mjs."""
    text = _script_text()
    fn_start = text.index("run_runtime_patch() {\n")
    fn_end = text.index("\n}\n", fn_start) + len("\n}\n")
    marker = 'if ! run_runtime_patch "$REPO_ROOT/patch/apply-computer-v2.mjs"; then'
    start = text.index(marker)
    end = text.index("\n    fi\n", start) + len("\n    fi\n")
    return text[fn_start:fn_end] + "\n" + text[start:end]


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


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class ApplyComputerV2SwallowedErrorBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.block = _apply_computer_v2_guard_block()

    def _write_context_node_stub(self, exit_code):
        node_stub = self.root / "context_node_stub.sh"
        node_stub.write_text(
            "#!/bin/bash\n"
            'if [[ "${2:-}" == "--check-skip" ]]; then\n'
            '  echo "apply"\n'
            "  exit 0\n"
            "fi\n"
            f"exit {exit_code}\n",
            encoding="utf-8",
        )
        node_stub.chmod(0o755)
        return node_stub

    def _run_block(self, context_node):
        script = f'''
set -euo pipefail
REPO_ROOT="{self.root}"
OPENCLAW_ROOT="/fake/openclaw-root"
CONTEXT_NODE="{context_node}"
{self.block}
echo "AFTER_BLOCK_OK"
'''
        return self.run_bash(script)

    def test_warns_and_continues_when_patch_exits_nonzero(self):
        context_node = self._write_context_node_stub(exit_code=1)

        result = self._run_block(context_node)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(
            "warning: Computer Use v2 patch skipped because this runtime has no matching chunk",
            result.stderr,
        )
        self.assertIn("AFTER_BLOCK_OK", result.stdout)

    def test_no_warning_when_patch_succeeds(self):
        context_node = self._write_context_node_stub(exit_code=0)

        result = self._run_block(context_node)

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("warning:", result.stderr)
        self.assertIn("AFTER_BLOCK_OK", result.stdout)


@unittest.skipUnless(IS_DARWIN, "apply-theme.sh is macOS-only")
class OpenclawRootCoreManifestBoundaryTest(_TempHomeMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.block = _openclaw_root_block()
        self.node_log = self.root / "node_invocations.log"

    def _make_core_manifest(self):
        manifest = self.root / "tools/core/manifest.mjs"
        manifest.parent.mkdir(parents=True)
        manifest.write_text("// stub manifest; node itself is stubbed, this is never parsed", encoding="utf-8")
        return manifest

    def _write_node_stub(self, fakebin):
        node_stub = fakebin / "node"
        node_stub.write_text(
            "#!/bin/bash\n"
            f'echo "node $*" >> "{self.node_log}"\n'
            'if [[ "$2" == "field" ]]; then\n'
            '  echo "mock-core"\n'
            "fi\n"
            "exit 0\n",
            encoding="utf-8",
        )
        node_stub.chmod(0o755)
        return node_stub

    def _make_bundled_app(self):
        app_path = self.root / "Bundled.app"
        runtime = app_path / "Contents/Resources/SuperPinkie/runtime/openclaw"
        runtime.mkdir(parents=True)
        (runtime / "openclaw.mjs").write_text("// bundled", encoding="utf-8")
        return app_path, runtime

    def _make_nvm_candidate(self):
        candidate = self.home / ".nvm/versions/node/v20.0.0/lib/node_modules/openclaw"
        candidate.mkdir(parents=True)
        (candidate / "openclaw.mjs").write_text("// nvm", encoding="utf-8")
        return candidate

    def _run_block(self, env_extra=None, path_prepend=None):
        script = f'''
set -euo pipefail
REPO_ROOT="{self.root}"
USER_HOME="{self.home}"
NODE_VERSIONS_ROOT="$USER_HOME/.nvm/versions/node"
SKIP_APP_BUNDLES="${{PINKIE_SKIP_APP_BUNDLES:-0}}"
{self.block}
echo "RESOLVED=${{OPENCLAW_ROOT:-}}"
'''
        return self.run_bash(script, extra_env=env_extra, path_prepend=path_prepend)

    def test_core_manifest_takes_priority_over_bundled_app_and_nvm(self):
        self._make_core_manifest()
        fakebin = self.root / "fakebin"
        fakebin.mkdir()
        self._write_node_stub(fakebin)
        app_path, _runtime = self._make_bundled_app()
        self._make_nvm_candidate()

        result = self._run_block(
            env_extra={"PINKIE_INSTALL_CORE": "1", "PINKIE_APP_PATH": str(app_path)},
            path_prepend=str(fakebin),
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        expected = self.home / ".super-pinkie/core/mock-core/node_modules/openclaw"
        self.assertIn(f"RESOLVED={expected}", result.stdout)

    def test_explicit_core_prefix_overrides_default_location(self):
        self._make_core_manifest()
        fakebin = self.root / "fakebin"
        fakebin.mkdir()
        self._write_node_stub(fakebin)
        custom_prefix = self.root / "custom-core-prefix"

        result = self._run_block(
            env_extra={"PINKIE_CORE_PREFIX": str(custom_prefix)},
            path_prepend=str(fakebin),
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        expected = custom_prefix / "node_modules/openclaw"
        self.assertIn(f"RESOLVED={expected}", result.stdout)

    def test_falls_back_to_bundled_runtime_when_manifest_script_missing(self):
        # No core manifest created: the -f check must fail closed, not error.
        fakebin = self.root / "fakebin"
        fakebin.mkdir()
        self._write_node_stub(fakebin)
        app_path, runtime = self._make_bundled_app()

        result = self._run_block(
            env_extra={"PINKIE_INSTALL_CORE": "1", "PINKIE_APP_PATH": str(app_path)},
            path_prepend=str(fakebin),
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"RESOLVED={runtime}", result.stdout)
        self.assertFalse(self.node_log.exists(), "node must never be invoked when the manifest script is absent")

    def test_core_install_invoked_with_expected_root_and_prefix_arguments(self):
        self._make_core_manifest()
        fakebin = self.root / "fakebin"
        fakebin.mkdir()
        self._write_node_stub(fakebin)
        custom_prefix = self.root / "custom-core-prefix"

        result = self._run_block(
            env_extra={"PINKIE_INSTALL_CORE": "1", "PINKIE_CORE_PREFIX": str(custom_prefix)},
            path_prepend=str(fakebin),
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        log = self.node_log.read_text(encoding="utf-8")
        self.assertIn("field core --root", log)
        self.assertIn(f"install --root {self.root} --prefix {custom_prefix}", log)


if __name__ == "__main__":
    unittest.main()
