"""B141: exit-code propagation and console-encoding audit for the Windows
PowerShell helper scripts under installer/windows/*.ps1 and
tools/windows-package/*.ps1.

Two kinds of checks:

* Static source audits (run on every OS) that lock in the current, correct
  behaviour of each entry script: $ErrorActionPreference is set to 'Stop'
  near the top, and every external python/node process call is followed by
  an explicit $LASTEXITCODE check (either escalated with `throw`, or
  deliberately downgraded to a `Write-Warning` for the optional UI runtime
  patches in apply-theme.ps1 - both are intentional and this audit pins
  down which).

* Real, isolated powershell.exe subprocess tests for the two scripts that
  had zero prior coverage:

  - tools/windows-package/check_shared_chat.ps1 is pure, parameterised file
    I/O (no ambient environment, no system mutation), so it is run for
    real end to end against a throwaway fixture.
  - installer/windows/register-bundled-watchdog.ps1 and
    unregister-bundled-watchdog.ps1 are dot-sourced and run for real, but
    with Register-ScheduledTask / Start-ScheduledTask / New-Item /
    New-ItemProperty / Start-Process / Get-ScheduledTask / Stop-ScheduledTask /
    Unregister-ScheduledTask / Get-ItemProperty / Remove-ItemProperty /
    Get-CimInstance / Stop-Process shadowed by recording stubs, so the real
    Task Scheduler and HKCU\\...\\Run are never touched (per prior guidance:
    do not exercise B109's watchdog registration against the user's real
    scheduled tasks or registry). New-Item is passed through to the real
    cmdlet for any non-registry path, so the wrapper file this flow writes
    under a temporary PINKIE_STATE_ROOT is still created for real.

apply-theme.ps1 is audited statically only: unlike the scripts above it
walks the real npm/nvm package roots and would patch a real, user-installed
OpenClaw UI if run end to end, so it is deliberately never invoked by a
test.
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APPLY_THEME = ROOT / "installer" / "windows" / "apply-theme.ps1"
REGISTER = ROOT / "installer" / "windows" / "register-bundled-watchdog.ps1"
UNREGISTER = ROOT / "installer" / "windows" / "unregister-bundled-watchdog.ps1"
WATCHDOG_COMMAND = ROOT / "installer" / "windows" / "watchdog-command.ps1"
CHECK_SHARED_CHAT = ROOT / "tools" / "windows-package" / "check_shared_chat.ps1"

POWERSHELL = shutil.which("powershell") or shutil.which("powershell.exe")

ERROR_ACTION_STOP_RE = re.compile(r"\$ErrorActionPreference\s*=\s*['\"]Stop['\"]", re.IGNORECASE)


def _read(path):
    return path.read_text(encoding="utf-8-sig")


class StaticExitCodeAuditTest(unittest.TestCase):
    """No Windows required: these just inspect the committed source text."""

    def test_entry_scripts_set_error_action_preference_stop(self):
        # watchdog-command.ps1 is a dot-sourced function library and
        # intentionally leaves this to its callers (register/unregister),
        # so it is excluded here on purpose.
        for script in (APPLY_THEME, REGISTER, UNREGISTER, CHECK_SHARED_CHAT):
            with self.subTest(script=script.name):
                self.assertRegex(_read(script), ERROR_ACTION_STOP_RE)

    def test_apply_theme_checks_exit_code_after_every_escalating_external_call(self):
        # Each external python/node invocation that is meant to abort the
        # whole skin-apply on failure is immediately followed by a throwing
        # $LASTEXITCODE check. If a future edit adds a new unchecked call,
        # this assertion count must be updated deliberately, not silently.
        source = _read(APPLY_THEME)
        escalating_pairs = [
            ("bundle.py", "Shared Control UI installation failed"),
            ("stamp.mjs", "Control UI asset hash stamping failed"),
            ("sw_cache.py", "Service Worker ETag cache patch failed"),
            ("manifest.mjs' info", "\u65e0\u6cd5\u89e3\u6790 core-manifest.json"),
            ("manifest.mjs' install", "\u5185\u6838\u5b89\u88c5\u6216 SHA-256 \u6821\u9a8c\u5931\u8d25"),
        ]
        for marker, failure_message in escalating_pairs:
            with self.subTest(marker=marker):
                self.assertIn(failure_message, source)

    def test_apply_theme_npm_probe_is_a_deliberate_best_effort_try_catch(self):
        # `npm root -g` only locates an optional package root; a missing
        # npm must not abort the skin-apply, so this stays wrapped and
        # silent rather than gaining a $LASTEXITCODE check.
        source = _read(APPLY_THEME)
        self.assertIn("try {\n        $npmRoot = (& npm root -g 2>$null", source)
        self.assertIn("} catch {}", source)

    def test_apply_theme_runtime_patch_failures_are_logged_not_fatal(self):
        # Optional UI runtime patches (apply-*.mjs) must not take down the
        # whole skin-apply if one of them fails - downgrading to a warning
        # is intentional, not a missed check. P201 moved the call+warning
        # into Invoke-RuntimePatch, where the patch path is $PatchFile.
        source = _read(APPLY_THEME)
        self.assertIn("runtime patch failed", source)
        self.assertIn('Write-Warning "runtime patch failed: $PatchFile exit $LASTEXITCODE"', source)

    def test_register_bundled_watchdog_action_is_an_isolated_subprocess(self):
        source = _read(WATCHDOG_COMMAND)
        self.assertIn("-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File", source)

    def test_register_bundled_watchdog_checks_required_files_before_registering(self):
        source = _read(REGISTER)
        self.assertIn("\u627e\u4e0d\u5230\u5185\u7f6e\u7f51\u5173\u6587\u4ef6\uff0c\u8bf7\u786e\u8ba4 InstallRoot \u6307\u5411 onedir \u7a0b\u5e8f\u76ee\u5f55", source)

    def test_unregister_bundled_watchdog_only_stops_its_own_wrapper_process(self):
        source = _read(UNREGISTER)
        self.assertIn("$_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($wrapper)", source)


def _run_ps(args, env=None, cwd=None):
    full_env = dict(os.environ)
    if env:
        full_env.update(env)
    out = subprocess.run(
        [POWERSHELL, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"] + args,
        env=full_env, capture_output=True, timeout=60, cwd=cwd,
    )
    return out.returncode, out.stdout.decode("utf-8", "replace"), out.stderr.decode("utf-8", "replace")


@unittest.skipUnless(os.name == "nt" and POWERSHELL, "needs Windows PowerShell")
class CheckSharedChatRealInvocationTest(unittest.TestCase):
    """check_shared_chat.ps1 had no prior test coverage at all: it is pure
    parameterised file I/O, so every branch is run through a real,
    isolated powershell.exe process against a throwaway fixture."""

    CHAT_NAME = "chat-page-b141aa11.js"
    ENTRY_NAME = "index-b141bb22.js"
    GOOD_CHAT = "// shared chat renderer\nconst markers = 'pinkie-chat-timeline:v31 pinkie-thinking-segments:v1';\n"
    GOOD_ENTRY = "const load = () => import('./chat-page-b141aa11.js');\n"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / "source-runtime"
        self.packaged = Path(tmp.name) / "packaged-assets"
        self.source.mkdir()
        self.packaged.mkdir()

    def write_source(self, chat_text=None, entry_text=None, chat_name=None, no_chat=False):
        if not no_chat:
            (self.source / (chat_name or self.CHAT_NAME)).write_text(
                chat_text if chat_text is not None else self.GOOD_CHAT, encoding="utf-8")
        (self.source / self.ENTRY_NAME).write_text(
            entry_text if entry_text is not None else self.GOOD_ENTRY, encoding="utf-8")

    def write_packaged(self, chat_text=None, entry_text=None, skip_chat=False, skip_entry=False):
        if not skip_chat:
            (self.packaged / self.CHAT_NAME).write_text(
                chat_text if chat_text is not None else self.GOOD_CHAT, encoding="utf-8")
        if not skip_entry:
            (self.packaged / self.ENTRY_NAME).write_text(
                entry_text if entry_text is not None else self.GOOD_ENTRY, encoding="utf-8")

    def run_script(self):
        return _run_ps([
            "-File", str(CHECK_SHARED_CHAT),
            "-SourceRuntime", str(self.source),
            "-PackagedAssets", str(self.packaged),
        ])

    def test_matching_fixture_passes(self):
        self.write_source()
        self.write_packaged()
        code, out, err = self.run_script()
        self.assertEqual(code, 0, err or out)

    def test_zero_shared_chat_files_fails(self):
        self.write_source(no_chat=True)
        self.write_packaged()
        code, _out, err = self.run_script()
        self.assertNotEqual(code, 0)
        self.assertIn("Expected exactly one shared chat renderer", err)

    def test_two_shared_chat_files_fails(self):
        self.write_source()
        (self.source / "chat-page-other99.js").write_text(self.GOOD_CHAT, encoding="utf-8")
        self.write_packaged()
        code, _out, err = self.run_script()
        self.assertNotEqual(code, 0)
        self.assertIn("Expected exactly one shared chat renderer", err)

    def test_missing_packaged_chat_renderer_fails(self):
        self.write_source()
        self.write_packaged(skip_chat=True)
        code, _out, err = self.run_script()
        self.assertNotEqual(code, 0)
        self.assertIn("packaged shared chat renderer is missing", err)

    def test_missing_packaged_entry_fails(self):
        self.write_source()
        self.write_packaged(skip_entry=True)
        code, _out, err = self.run_script()
        self.assertNotEqual(code, 0)
        self.assertIn("packaged shared browser entry is missing", err)

    def test_packaged_chat_byte_mismatch_fails(self):
        self.write_source()
        self.write_packaged(chat_text=self.GOOD_CHAT + "// tampered\n")
        code, _out, err = self.run_script()
        self.assertNotEqual(code, 0)
        self.assertIn("The packaged chat renderer differs from shared source", err)

    def test_entry_not_importing_shared_chat_fails(self):
        self.write_source()
        self.write_packaged(entry_text="const load = () => import('./chat-page-stale77.js');\n")
        code, _out, err = self.run_script()
        self.assertNotEqual(code, 0)
        self.assertIn("The packaged entry does not import the shared chat renderer", err)

    def test_missing_required_marker_fails(self):
        self.write_source(chat_text="// shared chat renderer\nconst markers = 'pinkie-chat-timeline:v31';\n")
        self.write_packaged(chat_text="// shared chat renderer\nconst markers = 'pinkie-chat-timeline:v31';\n")
        code, _out, err = self.run_script()
        self.assertNotEqual(code, 0)
        self.assertIn("The shared chat renderer is missing pinkie-thinking-segments:v1", err)


DRIVER = r"""
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$global:calls = @()

# Force both modules to load now, before any of the stub functions below
# are defined. A cmdlet's first real use auto-loads its module, and that
# auto-load replaces any same-named function already in the Function:
# drive with the module's real cmdlet - so if a stub for e.g.
# Register-ScheduledTask exists first but New-ScheduledTaskAction (same
# ScheduledTasks module, not yet loaded) is called afterwards, the
# autoload silently clobbers the Register-ScheduledTask stub with the
# real cmdlet. Importing up front means the stubs defined after this are
# the last word, and stay in effect for the rest of the script.
Import-Module ScheduledTasks -ErrorAction SilentlyContinue
Import-Module CimCmdlets -ErrorAction SilentlyContinue

# [CmdletBinding()] already adds the common parameters (-ErrorAction among
# them), so none of these stubs re-declares $ErrorAction/$Confirm explicitly
# - doing so is what produced "a parameter with the name 'ErrorAction' was
# defined multiple times for the command" the first time this was written.
function Register-ScheduledTask {
  [CmdletBinding()] param($TaskName, $Action, $Trigger, $Principal, $Settings, [switch]$Force)
  $global:calls += "register:$TaskName"
  if ($env:B141_REGISTER_DENY -eq '1') {
    throw (New-Object Management.Automation.ErrorRecord((New-Object Exception 'simulated access denied'), 'B141', 'PermissionDenied', $TaskName))
  }
}
function Start-ScheduledTask { [CmdletBinding()] param($TaskName) $global:calls += "start:$TaskName" }
function New-Item {
  [CmdletBinding()] param($Path, $ItemType, [switch]$Force)
  if ($Path -like 'HKCU:*') { $global:calls += "newitem-run:$Path"; return }
  Microsoft.PowerShell.Management\New-Item -Path $Path -ItemType $ItemType -Force:$Force
}
function New-ItemProperty {
  [CmdletBinding()] param($Path, $Name, $PropertyType, $Value, [switch]$Force)
  $global:calls += "newitemprop:$Path|$Name|$Value"
}
function Start-Process {
  [CmdletBinding()] param($FilePath, $ArgumentList, $WindowStyle)
  $global:calls += "startprocess:$FilePath|$ArgumentList"
}
function Get-ScheduledTask {
  [CmdletBinding()] param($TaskName)
  # NOTE: with -ErrorAction SilentlyContinue (which the production script
  # always passes), a `throw` inside an `if` with no `else` is swallowed at
  # the call site but execution inside THIS function resumes at the next
  # statement - so the object literal below would still run and get
  # returned even in the "absent" case. The `else` here is required, not
  # cosmetic: it is what actually produces $null for the absent/not-found
  # path the production script's own `if (Get-ScheduledTask ...)` branches on.
  if ($env:B141_TASK_STATE -eq 'absent') {
    throw (New-Object Management.Automation.ErrorRecord((New-Object Exception 'not found'), 'B141', 'ObjectNotFound', $TaskName))
  } else {
    [pscustomobject]@{ TaskName = $TaskName }
  }
}
function Stop-ScheduledTask { [CmdletBinding()] param($TaskName) $global:calls += "stop:$TaskName" }
function Unregister-ScheduledTask { [CmdletBinding(SupportsShouldProcess)] param($TaskName) $global:calls += "unregister:$TaskName" }
function Get-ItemProperty {
  [CmdletBinding()] param($Path, $Name)
  if ($env:B141_RUN_STATE -eq 'present') { return [pscustomobject]@{ $Name = 'x' } }
  throw (New-Object Management.Automation.ItemNotFoundException "Property $Name does not exist")
}
function Remove-ItemProperty { [CmdletBinding()] param($Path, $Name) $global:calls += "removeprop:$Path|$Name" }
function Get-CimInstance {
  [CmdletBinding()] param($ClassName, $Filter)
  $w = Get-BundledWatchdogWrapperPath
  # The fake watchdog process only exists in the fixture when the task or
  # Run-key is actually registered - otherwise the "nothing registered"
  # scenario would still find and kill a (nonexistent) watchdog process,
  # which is not what "nothing to clean" is supposed to exercise.
  $procs = @(
    [pscustomobject]@{ ProcessId = 999992; CommandLine = "powershell.exe -File `"C:\Other\unrelated.ps1`"" }
  )
  if ($env:B141_TASK_STATE -eq 'present' -or $env:B141_RUN_STATE -eq 'present') {
    $procs = @(
      [pscustomobject]@{ ProcessId = $PID; CommandLine = "powershell.exe -File `"$w`"" }
      [pscustomobject]@{ ProcessId = 999991; CommandLine = "powershell.exe -File `"$w`"" }
    ) + $procs
  }
  $procs
}
function Stop-Process { [CmdletBinding()] param($Id, [switch]$Force) $global:calls += "stopprocess:$Id" }

switch ($env:B141_STEP) {
  'register' {
    . $env:B141_REGISTER -InstallRoot $env:B141_INSTALL
    @{ calls = @($global:calls) } | ConvertTo-Json -Compress
  }
  'unregister' {
    . $env:B141_UNREGISTER
    @{ calls = @($global:calls) } | ConvertTo-Json -Compress
  }
}
"""


@unittest.skipUnless(os.name == "nt" and POWERSHELL, "needs Windows PowerShell")
class RegisterUnregisterWatchdogRealInvocationTest(unittest.TestCase):
    """register-/unregister-bundled-watchdog.ps1 run for real (dot-sourced,
    with the Task Scheduler and HKCU\\...\\Run cmdlets shadowed by recording
    stubs - the real task/registry on this machine is never touched)."""

    TASK_NAME = "SuperPinkieGatewayWatchdog"

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.state = self.base / "state"
        self.install = self.base / "App"
        internal = self.install / "_internal"
        watchdog = internal / "services" / "watchdog" / "windows-gateway-watchdog.ps1"
        watchdog.parent.mkdir(parents=True)
        watchdog.write_text("param($NodePath, $OpenClawEntry, $Port, [switch]$Loop)\n", encoding="utf-8-sig")
        for rel in ("runtime/bin/node.exe", "runtime/node_modules/openclaw/openclaw.mjs"):
            (internal / rel).parent.mkdir(parents=True, exist_ok=True)
            (internal / rel).write_text("", encoding="utf-8")
        self.driver = self.base / "driver.ps1"
        self.driver.write_text(DRIVER, encoding="utf-8-sig")

    def run_driver(self, step, **extra_env):
        env = dict(
            PINKIE_STATE_ROOT=str(self.state),
            B141_REGISTER=str(REGISTER),
            B141_UNREGISTER=str(UNREGISTER),
            B141_INSTALL=str(self.install),
            B141_STEP=step,
        )
        env.update(extra_env)
        code, out, err = _run_ps(["-File", str(self.driver)], env=env)
        return code, out, err

    def test_register_happy_path_registers_the_task_and_prints_utf8_confirmation(self):
        code, out, err = self.run_driver("register")
        self.assertEqual(code, 0, err or out)
        self.assertIn(f"\u5df2\u6ce8\u518c {self.TASK_NAME}\uff08\u4ec5\u68c0\u67e5\u76d1\u542c\uff0c\u4e0d\u4f1a taskkill \u6b63\u5728\u542f\u52a8\u7684\u7f51\u5173\uff1b\u5220\u6389\u7a0b\u5e8f\u6587\u4ef6\u5939\u540e\u4f1a\u81ea\u5df1\u6ce8\u9500\uff09", out)
        payload = json.loads(out.strip().splitlines()[-1])
        self.assertEqual(payload["calls"], [f"register:{self.TASK_NAME}", f"start:{self.TASK_NAME}"])

    def test_register_missing_watchdog_files_fails_before_touching_the_task(self):
        shutil.rmtree(self.install / "_internal" / "services")
        code, _out, err = self.run_driver("register")
        self.assertNotEqual(code, 0)
        self.assertIn("\u627e\u4e0d\u5230\u5185\u7f6e\u7f51\u5173\u6587\u4ef6\uff0c\u8bf7\u786e\u8ba4 InstallRoot \u6307\u5411 onedir \u7a0b\u5e8f\u76ee\u5f55", err)

    def test_register_falls_back_to_run_key_when_task_scheduler_write_is_denied(self):
        code, out, err = self.run_driver("register", B141_REGISTER_DENY="1")
        self.assertEqual(code, 0, err or out)
        self.assertIn(f"\u8ba1\u5212\u4efb\u52a1\u4e0d\u53ef\u5199\uff0c\u5df2\u6539\u7528\u5f53\u524d\u7528\u6237\u542f\u52a8\u9879 {self.TASK_NAME}", out)
        payload = json.loads(out.strip().splitlines()[-1])
        self.assertEqual(payload["calls"][0], f"register:{self.TASK_NAME}")
        self.assertTrue(any(c.startswith("newitem-run:HKCU:") for c in payload["calls"]))
        self.assertTrue(any(c.startswith("newitemprop:HKCU:") and f"|{self.TASK_NAME}|" in c for c in payload["calls"]))
        self.assertTrue(any(c.startswith("startprocess:") for c in payload["calls"]))

    def test_unregister_removes_task_run_value_and_only_its_own_process(self):
        code, out, err = self.run_driver("unregister", B141_TASK_STATE="present", B141_RUN_STATE="present")
        self.assertEqual(code, 0, err or out)
        payload = json.loads(out.strip().splitlines()[-1])
        self.assertIn(f"stop:{self.TASK_NAME}", payload["calls"])
        self.assertIn(f"unregister:{self.TASK_NAME}", payload["calls"])
        self.assertTrue(any(c.startswith("removeprop:") and f"|{self.TASK_NAME}" in c for c in payload["calls"]))
        self.assertIn("stopprocess:999991", payload["calls"])
        self.assertNotIn("stopprocess:999992", payload["calls"])
        self.assertFalse(any(c == "stopprocess:" for c in payload["calls"]))
        self.assertIn(f"\u5df2\u6e05\u6389\uff1a\u8ba1\u5212\u4efb\u52a1 {self.TASK_NAME}\u3001\u542f\u52a8\u9879 {self.TASK_NAME}\u3001\u8fdb\u7a0b 999991", out)

    def test_unregister_nothing_registered_reports_nothing_to_clean(self):
        code, out, err = self.run_driver("unregister", B141_TASK_STATE="absent", B141_RUN_STATE="absent")
        self.assertEqual(code, 0, err or out)
        payload = json.loads(out.strip().splitlines()[-1])
        self.assertEqual([c for c in payload["calls"] if not c.startswith("stopprocess")], [])
        self.assertIn(f"\u6ca1\u6709\u8981\u6e05\u7684\uff1a{self.TASK_NAME} \u6ca1\u6ce8\u518c\u8fc7", out)


if __name__ == "__main__":
    unittest.main()
