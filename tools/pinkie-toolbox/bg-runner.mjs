#!/usr/bin/env node
// Cross-platform CLI wrapper for Super Pinkie's silent background runner.
// Uses sibling bg-runner.py (Win32 CreateDesktopW + JobObject / POSIX pgroup)
// when Python 3 is available, and falls back to built-in Windows PowerShell
// Win32 P/Invoke (no Python required!) so fresh Windows installs work too.
//
// Usage:
//   node bg-runner.mjs run [--desktop] [--visible] [--timeout <sec>] [--cwd <dir>] [--env K=V] -- <cmd> [args...]
//   node bg-runner.mjs cdp-exec --app <exe> --port <port> [--app-arg <arg> ...] [--reuse] [--visible] -- <worker> [args...]
//   node bg-runner.mjs session start --name <name> --app <exe> [--port <port>] [--desktop] [--idle-timeout 900] [--app-arg ...]
//   node bg-runner.mjs session status --name <name>
//   node bg-runner.mjs session stop --name <name>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const WIN = process.platform === 'win32';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PY_ENGINE = path.join(HERE, 'bg-runner.py');
const NAME_RE = /^[A-Za-z0-9._-]{1,64}$/;

function exists(file) {
  try { return Boolean(file) && fs.existsSync(file); } catch { return false; }
}

function whichExe(name) {
  const probe = spawnSync(WIN ? 'where.exe' : '/usr/bin/which', [name], {
    encoding: 'utf8', timeout: 8_000, windowsHide: true,
  });
  if (probe.error || probe.status !== 0) return '';
  const lines = String(probe.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  return lines.find(line => !/WindowsApps/i.test(line)) || '';
}

export function resolveBgPython(env = process.env) {
  if (env.PINKIE_BG_NO_PYTHON === '1') return '';
  const home = env.PINKIE_TOOLBOX_HOME ? path.resolve(env.PINKIE_TOOLBOX_HOME) : os.homedir();
  const state = env.OPENCLAW_STATE_DIR ? path.resolve(env.OPENCLAW_STATE_DIR) : path.join(home, '.openclaw');
  const box = env.PINKIE_TOOLBOX_DIR ? path.resolve(env.PINKIE_TOOLBOX_DIR)
    : WIN ? path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Pinkie', 'toolbox')
      : path.join(home, '.pinkie', 'toolbox');
  const bin = dir => WIN ? path.join(dir, 'Scripts', 'python.exe') : path.join(dir, 'bin', 'python');

  const managed = [];
  for (const root of [
    path.join(box, 'python'),
    WIN ? path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'uv', 'python')
      : path.join(home, '.local', 'share', 'uv', 'python'),
  ]) {
    try {
      for (const name of fs.readdirSync(root).filter(item => /^cpython-3\./.test(item)).sort().reverse()) {
        managed.push(WIN ? path.join(root, name, 'python.exe') : path.join(root, name, 'bin', 'python3'));
      }
    } catch {}
  }

  const candidates = [
    env.PINKIE_BG_PYTHON,
    env.PINKIE_AGENT_PYTHON,
    env.PK_PYTHON,
    bin(path.join(box, 'venv')),
    bin(path.join(state, 'agent-env')),
    ...managed,
    whichExe('python3'),
    whichExe('python'),
  ].filter(Boolean);

  for (const file of candidates) {
    if (!exists(file)) continue;
    const probe = spawnSync(file, ['-c', 'import sys; print(sys.version_info[0])'], {
      encoding: 'utf8', timeout: 8_000, windowsHide: true,
    });
    if (!probe.error && probe.status === 0 && String(probe.stdout || '').trim() === '3') return file;
  }
  return '';
}

export function defaultStateDir(env = process.env) {
  if (env.PINKIE_BG_STATE_DIR) return path.resolve(env.PINKIE_BG_STATE_DIR);
  if (env.PINKIE_STATE_ROOT) return path.join(path.resolve(env.PINKIE_STATE_ROOT), 'bg-sessions');
  if (WIN) return path.join(env.LOCALAPPDATA || os.tmpdir(), 'Pinkie', 'bg-sessions');
  return path.join(os.homedir(), '.pinkie', 'bg-sessions');
}

export function findBgRunner(fromDir = HERE, env = process.env) {
  const candidates = [
    env.PINKIE_BG_RUNNER,
    path.join(fromDir, 'bg-runner.mjs'),
    path.resolve(fromDir, '../../tools/pinkie-toolbox/bg-runner.mjs'),
    path.resolve(fromDir, '../../../tools/pinkie-toolbox/bg-runner.mjs'),
    path.resolve(fromDir, '../../personas/chat/playbooks/bg-runner.mjs'),
    path.resolve(fromDir, '../../../personas/chat/playbooks/bg-runner.mjs'),
    env.PINKIE_MANAGED_SKILLS_DIR ? path.resolve(env.PINKIE_MANAGED_SKILLS_DIR, '../personas/chat/playbooks/bg-runner.mjs') : '',
    path.join(process.cwd(), 'playbooks', 'bg-runner.mjs'),
    path.join(env.OPENCLAW_STATE_DIR || path.join(os.homedir(), '.openclaw'), 'workspace', 'playbooks', 'bg-runner.mjs'),
  ].filter(Boolean);
  return candidates.find(exists) || '';
}

async function probeHttpReady(port, readyPath = '/json/version', timeoutMs = 1500) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}${readyPath}`, {signal: AbortSignal.timeout(timeoutMs)});
    return res.ok;
  } catch {
    return false;
  }
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function winQuoteArg(arg) {
  const s = String(arg);
  if (s === '') return '""';
  if (!/[\s"&|<>^]/.test(s)) return s;
  return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

function buildWinCmdLine(exe, args) {
  return [exe, ...args].map(winQuoteArg).join(' ');
}

// Built-in Windows PowerShell + Win32 P/Invoke fallback when Python is not installed.
const WIN_PS_CSHARP = `
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class PinkieBgWin32 {
  public const uint CREATE_SUSPENDED = 0x00000004;
  public const uint CREATE_NO_WINDOW = 0x08000000;
  public const uint STARTF_USESHOWWINDOW = 0x00000001;
  public const short SW_HIDE = 0;
  public const short SW_SHOWNORMAL = 1;
  public const uint DESKTOP_ALL_ACCESS = 0x000F01FF;
  public const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
  public const uint WAIT_TIMEOUT = 0x00000102;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct STARTUPINFOW {
    public int cb;
    public string lpReserved;
    public string lpDesktop;
    public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2;
    public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct PROCESS_INFORMATION {
    public IntPtr hProcess, hThread;
    public int dwProcessId, dwThreadId;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
    public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
    public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct IO_COUNTERS {
    public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
    public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
    public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
    public IO_COUNTERS IoInfo;
    public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
  }

  public sealed class SpawnResult {
    public IntPtr Job;
    public IntPtr Desktop;
    public IntPtr Process;
    public int Pid;
    public string DesktopName;
    public string Isolation;
    public bool JobBound;
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateDesktopW(string lpszDesktop, string lpszDevice, IntPtr pDevmode, uint dwFlags, uint dwDesiredAccess, IntPtr lpsa);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool CloseDesktop(IntPtr hDesktop);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string lpName);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, uint len);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool TerminateJobObject(IntPtr hJob, uint uExitCode);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CreateProcessW(
    string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes,
    bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory,
    ref STARTUPINFOW lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern uint ResumeThread(IntPtr hThread);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);

  public static SpawnResult Start(string cmdline, string cwd, bool useDesktop, bool visible) {
    IntPtr hJob = CreateJobObjectW(IntPtr.Zero, null);
    if (hJob == IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "CreateJobObjectW failed");
    var jInfo = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
    jInfo.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    SetInformationJobObject(hJob, 9, ref jInfo, (uint)Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)));

    IntPtr hDesk = IntPtr.Zero;
    string deskName = null;
    string iso = "sw-hide-job";
    if (visible) {
      iso = "visible-job";
    } else if (useDesktop) {
      deskName = "PinkieBg_" + System.Diagnostics.Process.GetCurrentProcess().Id + "_" + Guid.NewGuid().ToString("N").Substring(0, 8);
      hDesk = CreateDesktopW(deskName, null, IntPtr.Zero, 0, DESKTOP_ALL_ACCESS, IntPtr.Zero);
      if (hDesk != IntPtr.Zero) { iso = "hidden-desktop"; } else { deskName = null; iso = "sw-hide-fallback"; }
    }

    var si = new STARTUPINFOW();
    si.cb = Marshal.SizeOf(typeof(STARTUPINFOW));
    si.dwFlags = (int)STARTF_USESHOWWINDOW;
    if (hDesk != IntPtr.Zero) { si.lpDesktop = "WinSta0\\\\" + deskName; si.wShowWindow = SW_SHOWNORMAL; }
    else if (visible) { si.wShowWindow = SW_SHOWNORMAL; }
    else { si.wShowWindow = SW_HIDE; }

    uint flags = CREATE_SUSPENDED | (visible ? 0u : CREATE_NO_WINDOW);
    var cmdBuf = new StringBuilder(cmdline);
    string dir = string.IsNullOrEmpty(cwd) ? null : cwd;
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(null, cmdBuf, IntPtr.Zero, IntPtr.Zero, false, flags, IntPtr.Zero, dir, ref si, out pi)) {
      int err = Marshal.GetLastWin32Error();
      CloseHandle(hJob);
      if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
      throw new System.ComponentModel.Win32Exception(err, "CreateProcessW failed (" + err + ")");
    }
    bool jobBound = AssignProcessToJobObject(hJob, pi.hProcess);
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    return new SpawnResult { Job = hJob, Desktop = hDesk, Process = pi.hProcess, Pid = pi.dwProcessId, DesktopName = deskName, Isolation = iso, JobBound = jobBound };
  }
}
`;

function parseSimpleFlags(argv) {
  const flags = {appArg: [], env: []};
  let rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { rest = argv.slice(i + 1); break; }
    if (['--desktop', '--visible', '--reuse'].includes(a)) { flags[a.slice(2)] = true; continue; }
    if (a === '--app-arg') { flags.appArg.push(argv[++i]); continue; }
    if (a.startsWith('--app-arg=')) { flags.appArg.push(a.slice('--app-arg='.length)); continue; }
    if (a === '--env') { flags.env.push(argv[++i]); continue; }
    if (a.startsWith('--env=')) { flags.env.push(a.slice('--env='.length)); continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 2) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else flags[a.slice(2)] = argv[++i];
      continue;
    }
    rest.push(a);
  }
  return {flags, rest};
}

function winPsFallbackScript(mode, cfg) {
  return [
    "$ErrorActionPreference = 'Stop'",
    `Add-Type -TypeDefinition @'\n${WIN_PS_CSHARP}\n'@`,
    `$cfg = ConvertFrom-Json ${psQuote(JSON.stringify(cfg))}`,
    '$r = [PinkieBgWin32]::Start([string]$cfg.cmdline, [string]$cfg.cwd, [bool]$cfg.desktop, [bool]$cfg.visible)',
    'try {',
    ...(mode === 'keeper' ? [
      '$state = @{ name=$cfg.name; keeperPid=$PID; appPid=$r.Pid; app=$cfg.app; port=$cfg.port; readyPath=$cfg.readyPath; desktop=$r.DesktopName; isolation=$r.Isolation; hidden=(-not [bool]$cfg.visible); jobBound=$r.JobBound; startedAt=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); idleTimeout=$cfg.idleTimeout; status="ready" }',
      '($state | ConvertTo-Json -Compress) | Set-Content -LiteralPath $cfg.stateFile -Encoding UTF8',
      '$deadline = if ($cfg.idleTimeout -gt 0) { [DateTime]::UtcNow.AddSeconds($cfg.idleTimeout) } else { [DateTime]::MaxValue }',
      'while ((-not (Test-Path -LiteralPath $cfg.stopFile)) -and ([DateTime]::UtcNow -lt $deadline)) {',
      '  if ([PinkieBgWin32]::WaitForSingleObject($r.Process, 250) -ne [PinkieBgWin32]::WAIT_TIMEOUT) { break }',
      '}',
    ] : [
      'if ($cfg.metaFile) { (@{ pid=$r.Pid; isolation=$r.Isolation; desktop=$r.DesktopName; jobBound=$r.JobBound } | ConvertTo-Json -Compress) | Set-Content -LiteralPath $cfg.metaFile -Encoding UTF8 }',
      '$waitMs = if ($cfg.timeoutSec -gt 0) { [uint32]($cfg.timeoutSec * 1000) } else { [uint32]::MaxValue }',
      '$w = [PinkieBgWin32]::WaitForSingleObject($r.Process, $waitMs)',
      'if ($w -eq [PinkieBgWin32]::WAIT_TIMEOUT) { exit 124 }',
      '[uint32]$ec = 0; [PinkieBgWin32]::GetExitCodeProcess($r.Process, [ref]$ec) | Out-Null; exit ([int]$ec)',
    ]),
    '} finally {',
    '  if ($r.JobBound) { [PinkieBgWin32]::TerminateJobObject($r.Job, 1) | Out-Null }',
    '  [PinkieBgWin32]::CloseHandle($r.Job) | Out-Null',
    '  [PinkieBgWin32]::WaitForSingleObject($r.Process, 2000) | Out-Null',
    '  [PinkieBgWin32]::CloseHandle($r.Process) | Out-Null',
    '  if ($r.Desktop -ne [IntPtr]::Zero) { [PinkieBgWin32]::CloseDesktop($r.Desktop) | Out-Null }',
    ...(mode === 'keeper' ? ['  Remove-Item -LiteralPath $cfg.stopFile -Force -ErrorAction SilentlyContinue; Remove-Item -LiteralPath $cfg.stateFile -Force -ErrorAction SilentlyContinue'] : []),
    '}',
  ].join('\n');
}

function pidAliveWin(pid) {
  if (!pid || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err && err.code === 'EPERM'; }
}

function writeTempPs(dir, prefix, content) {
  fs.mkdirSync(dir, {recursive: true});
  const file = path.join(dir, `.${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.ps1`);
  fs.writeFileSync(file, '\uFEFF' + content, 'utf8');
  return file;
}

async function runFallback(argv) {
  if (!WIN) {
    console.error(JSON.stringify({ok: false, error: 'Python 3 is required for bg-runner on non-Windows platforms'}));
    return 2;
  }
  const sub = argv[0];
  if (sub === '_ps-keeper') {
    const psFile = argv[1];
    if (!psFile || !exists(psFile)) return 2;
    try {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psFile], {
        stdio: 'ignore', windowsHide: true,
      });
      return r.status ?? 0;
    } finally {
      try { fs.rmSync(psFile, {force: true}); } catch {}
    }
  }
  if (sub === 'run') {
    const {flags, rest} = parseSimpleFlags(argv.slice(1));
    if (!rest.length) {
      console.error(JSON.stringify({ok: false, error: 'missing command after --'}));
      return 2;
    }
    const script = winPsFallbackScript('run', {
      cmdline: buildWinCmdLine(rest[0], rest.slice(1)),
      cwd: flags.cwd || null,
      desktop: Boolean(flags.desktop),
      visible: Boolean(flags.visible),
      timeoutSec: flags.timeout ? Number(flags.timeout) : 0,
      metaFile: flags['meta-file'] || null,
    });
    const env = {...process.env};
    for (const pair of flags.env) {
      const idx = pair.indexOf('=');
      if (idx > 0) env[pair.slice(0, idx)] = pair.slice(idx + 1);
    }
    if (!flags.visible) env.PINKIE_BG_HIDDEN = env.PINKIE_BG_HIDDEN || '1';
    if (flags.desktop && !flags.visible) env.PINKIE_BG_DESKTOP = env.PINKIE_BG_DESKTOP || '1';
    const psFile = writeTempPs(os.tmpdir(), 'pinkie-bg-run', script);
    try {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psFile], {
        stdio: 'inherit', windowsHide: true, env,
      });
      return r.status ?? 1;
    } finally {
      try { fs.rmSync(psFile, {force: true}); } catch {}
    }
  }

  if (sub === 'session') {
    const action = argv[1];
    const {flags} = parseSimpleFlags(argv.slice(2));
    const name = String(flags.name || '').trim();
    if (!NAME_RE.test(name)) {
      console.error(JSON.stringify({ok: false, error: `invalid session name: ${name}`}));
      return 2;
    }
    const stateDir = flags['state-dir'] ? path.resolve(flags['state-dir']) : defaultStateDir();
    fs.mkdirSync(stateDir, {recursive: true});
    const stateFile = path.join(stateDir, `${name}.json`);
    const stopFile = path.join(stateDir, `${name}.stop`);
    const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

    if (action === 'status') {
      const data = readState();
      if (!data) {
        console.log(JSON.stringify({ok: true, name, running: false, managed: false}));
        return 0;
      }
      const keeperAlive = pidAliveWin(Number(data.keeperPid));
      const appAlive = pidAliveWin(Number(data.appPid));
      const portReady = data.port ? await probeHttpReady(Number(data.port), data.readyPath || '/json/version', 1000) : null;
      console.log(JSON.stringify({
        ok: true, name, running: keeperAlive && (appAlive || Boolean(portReady)), managed: keeperAlive,
        keeperPid: data.keeperPid, appPid: data.appPid, port: data.port, portReady,
        desktop: data.desktop, isolation: data.isolation, hidden: Boolean(data.hidden), app: data.app,
      }));
      return 0;
    }

    if (action === 'stop') {
      const data = readState();
      if (!data) {
        console.log(JSON.stringify({ok: true, name, stopped: false, note: 'no active session'}));
        return 0;
      }
      const keeperPid = Number(data.keeperPid || 0);
      const wasAlive = pidAliveWin(keeperPid);
      if (wasAlive) {
        fs.writeFileSync(stopFile, 'stop\n', 'utf8');
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline && pidAliveWin(keeperPid)) await new Promise(r => setTimeout(r, 100));
        if (pidAliveWin(keeperPid)) { try { process.kill(keeperPid, 'SIGKILL'); } catch {} }
      }
      for (const f of [stopFile, stateFile]) { try { fs.rmSync(f, {force: true}); } catch {} }
      console.log(JSON.stringify({ok: true, name, stopped: wasAlive, keeperPid, appPid: data.appPid}));
      return 0;
    }

    if (action === 'start') {
      const port = flags.port ? Number(flags.port) : null;
      const readyPath = flags['ready-path'] || '/json/version';
      const existing = readState();
      if (existing && pidAliveWin(Number(existing.keeperPid))) {
        if (!port || await probeHttpReady(port, readyPath, 1000)) {
          console.log(JSON.stringify({...existing, ok: true, reused: true, managed: true, running: true}));
          return 0;
        }
      }
      if (port && await probeHttpReady(port, readyPath, 1200)) {
        console.log(JSON.stringify({ok: true, name, reused: true, managed: false, running: true, port, portReady: true, hidden: false}));
        return 0;
      }
      if (!flags.app) {
        console.log(JSON.stringify({ok: false, error: '--app is required to start a new session'}));
        return 2;
      }
      for (const f of [stopFile, stateFile]) { try { fs.rmSync(f, {force: true}); } catch {} }
      const psFile = writeTempPs(stateDir, `keeper-${name}`, '');
      const script = winPsFallbackScript('keeper', {
        name, app: flags.app, cmdline: buildWinCmdLine(flags.app, flags.appArg),
        cwd: flags.cwd || null, port, readyPath, desktop: Boolean(flags.desktop),
        visible: Boolean(flags.visible), idleTimeout: Number(flags['idle-timeout'] || 900),
        stateFile, stopFile,
      }) + `\nRemove-Item -LiteralPath ${psQuote(psFile)} -Force -ErrorAction SilentlyContinue\n`;
      fs.writeFileSync(psFile, '\uFEFF' + script, 'utf8');
      const keeper = spawn(process.execPath, [fileURLToPath(import.meta.url), '_ps-keeper', psFile], {
        detached: true, stdio: 'ignore', windowsHide: true, env: {...process.env, PINKIE_BG_NO_PYTHON: '1'},
      });
      let keeperExited = false;
      keeper.on('exit', () => { keeperExited = true; });
      keeper.unref();

      const startupMs = Number(flags['startup-timeout'] || 45) * 1000;
      const deadline = Date.now() + startupMs;
      while (Date.now() < deadline) {
        const data = readState();
        if (data && (!port || await probeHttpReady(port, readyPath, 1000))) {
          console.log(JSON.stringify({
            ok: true, reused: false, managed: true, running: true, name,
            keeperPid: data.keeperPid, appPid: data.appPid, port, portReady: Boolean(port),
            desktop: data.desktop, isolation: data.isolation, hidden: Boolean(data.hidden), app: flags.app,
          }));
          return 0;
        }
        if (keeperExited) {
          console.log(JSON.stringify({ok: false, name, error: 'keeper exited early before session became ready'}));
          return 3;
        }
        await new Promise(r => setTimeout(r, 200));
      }
      try { fs.writeFileSync(stopFile, 'stop\n', 'utf8'); } catch {}
      console.log(JSON.stringify({ok: false, name, error: `session start timed out after ${startupMs / 1000}s`}));
      return 3;
    }
  }

  if (sub === 'cdp-exec') {
    const {flags, rest} = parseSimpleFlags(argv.slice(1));
    const port = Number(flags.port || 0);
    if (!port || !rest.length) {
      console.error(JSON.stringify({ok: false, error: 'cdp-exec requires --port and worker command after --'}));
      return 2;
    }
    const readyPath = flags['ready-path'] || '/json/version';
    const reused = Boolean(flags.reuse && await probeHttpReady(port, readyPath, 1200));
    const tmpName = `cdp-${process.pid}-${Date.now()}`;
    const stateDir = defaultStateDir();
    let started = false;
    try {
      if (!reused) {
        if (!flags.app) {
          console.error(JSON.stringify({ok: false, error: `port ${port} is not ready and --app was not provided`}));
          return 2;
        }
        const startArgs = ['session', 'start', '--name', tmpName, '--state-dir', stateDir, '--app', flags.app,
          '--port', String(port), '--ready-path', readyPath, '--startup-timeout', String(flags['startup-timeout'] || 45)];
        if (flags.visible) startArgs.push('--visible'); else startArgs.push('--desktop');
        if (flags['app-cwd']) startArgs.push('--cwd', flags['app-cwd']);
        for (const a of flags.appArg) startArgs.push('--app-arg', a);
        const startRc = await runFallback(startArgs);
        if (startRc !== 0) return startRc;
        started = true;
      }
      const env = {...process.env, PINKIE_BG_PORT: String(port)};
      for (const pair of flags.env) {
        const idx = pair.indexOf('=');
        if (idx > 0) env[pair.slice(0, idx)] = pair.slice(idx + 1);
      }
      if (!reused && !flags.visible) { env.PINKIE_BG_HIDDEN = '1'; env.PINKIE_BG_DESKTOP = '1'; }
      const worker = spawnSync(rest[0], rest.slice(1), {
        stdio: 'inherit', cwd: flags.cwd || undefined, env, windowsHide: true,
        timeout: flags['worker-timeout'] ? Number(flags['worker-timeout']) * 1000 : undefined,
      });
      if (worker.error && worker.error.code === 'ETIMEDOUT') return 124;
      return worker.status ?? 1;
    } finally {
      if (started) await runFallback(['session', 'stop', '--name', tmpName, '--state-dir', stateDir]);
    }
  }

  console.error(JSON.stringify({ok: false, error: `unsupported command in no-python fallback: ${sub || ''}`}));
  return 2;
}

export async function runCli(argv = process.argv.slice(2)) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log([
      'Super Pinkie silent background runner (bg-runner.mjs)',
      '  run [--desktop] [--visible] [--timeout <sec>] [--cwd <dir>] [--env K=V] -- <cmd> [args...]',
      '  cdp-exec --app <exe> --port <port> [--app-arg <arg> ...] [--reuse] [--visible] -- <worker> [args...]',
      '  session start|status|stop --name <name> [--app <exe>] [--port <port>] [--desktop] [--idle-timeout 900]',
    ].join('\n'));
    return 0;
  }
  const py = resolveBgPython();
  if (py && exists(PY_ENGINE)) {
    const res = spawnSync(py, [PY_ENGINE, ...argv], {stdio: 'inherit', windowsHide: true, env: process.env});
    if (res.error) {
      console.error(JSON.stringify({ok: false, error: res.error.message}));
      return 1;
    }
    return res.status ?? 1;
  }
  return runFallback(argv);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli().then(code => process.exit(code));
}
