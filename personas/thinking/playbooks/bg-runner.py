#!/usr/bin/env python3
"""Universal silent background runner for Super Pinkie.

On Windows, isolates GUI / Electron / Chromium / CLI child processes inside:
1. A Win32 Job Object with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE so the entire
   process tree (renderer, GPU, helper, grandchild processes) terminates
   atomically on completion, timeout, cancellation, or keeper exit.
2. An optional Win32 hidden virtual desktop (CreateDesktopW -> WinSta0\\<name>)
   so Chromium / Electron apps keep full rendering (`visibilityState=visible`,
   layout rects, hover overlays, screenshots) while showing ZERO windows,
   ZERO taskbar icons, and ZERO focus steal on the user's desktop.

If CreateDesktopW is unavailable in a restricted session, falls back cleanly
to SW_HIDE + CREATE_NO_WINDOW while retaining Job Object tree cleanup.
On macOS / Linux, uses a dedicated POSIX process group (start_new_session +
os.killpg) for deterministic process-tree cleanup.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

IS_WIN = os.name == "nt"
NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

# Win32 constants
CREATE_SUSPENDED = 0x00000004
DETACHED_PROCESS = 0x00000008
CREATE_NEW_PROCESS_GROUP = 0x00000200
CREATE_UNICODE_ENVIRONMENT = 0x00000400
CREATE_NO_WINDOW = 0x08000000

STARTF_USESHOWWINDOW = 0x00000001
STARTF_USESTDHANDLES = 0x00000100
SW_HIDE = 0
SW_SHOWNORMAL = 1

DESKTOP_ALL_ACCESS = 0x000F01FF
JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS = 9
JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000

WAIT_OBJECT_0 = 0x00000000
WAIT_TIMEOUT = 0x00000102
STILL_ACTIVE = 259
SYNCHRONIZE = 0x00100000
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
PROCESS_TERMINATE = 0x0001

STD_INPUT_HANDLE = -10
STD_OUTPUT_HANDLE = -11
STD_ERROR_HANDLE = -12
DUPLICATE_SAME_ACCESS = 0x00000002
GENERIC_READ = 0x80000000
GENERIC_WRITE = 0x40000000
FILE_SHARE_READ = 0x00000001
FILE_SHARE_WRITE = 0x00000002
OPEN_EXISTING = 3
INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value


if IS_WIN:
    from ctypes import wintypes

    class SECURITY_ATTRIBUTES(ctypes.Structure):
        _fields_ = [
            ("nLength", wintypes.DWORD),
            ("lpSecurityDescriptor", wintypes.LPVOID),
            ("bInheritHandle", wintypes.BOOL),
        ]

    class STARTUPINFOW(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("lpReserved", wintypes.LPWSTR),
            ("lpDesktop", wintypes.LPWSTR),
            ("lpTitle", wintypes.LPWSTR),
            ("dwX", wintypes.DWORD),
            ("dwY", wintypes.DWORD),
            ("dwXSize", wintypes.DWORD),
            ("dwYSize", wintypes.DWORD),
            ("dwXCountChars", wintypes.DWORD),
            ("dwYCountChars", wintypes.DWORD),
            ("dwFillAttribute", wintypes.DWORD),
            ("dwFlags", wintypes.DWORD),
            ("wShowWindow", wintypes.WORD),
            ("cbReserved2", wintypes.WORD),
            ("lpReserved2", ctypes.POINTER(ctypes.c_byte)),
            ("hStdInput", wintypes.HANDLE),
            ("hStdOutput", wintypes.HANDLE),
            ("hStdError", wintypes.HANDLE),
        ]

    class PROCESS_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("hProcess", wintypes.HANDLE),
            ("hThread", wintypes.HANDLE),
            ("dwProcessId", wintypes.DWORD),
            ("dwThreadId", wintypes.DWORD),
        ]

    class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64),
            ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class IO_COUNTERS(ctypes.Structure):
        _fields_ = [
            ("ReadOperationCount", ctypes.c_uint64),
            ("WriteOperationCount", ctypes.c_uint64),
            ("OtherOperationCount", ctypes.c_uint64),
            ("ReadTransferCount", ctypes.c_uint64),
            ("WriteTransferCount", ctypes.c_uint64),
            ("OtherTransferCount", ctypes.c_uint64),
        ]

    class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
            ("IoInfo", IO_COUNTERS),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]

    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _user32 = ctypes.WinDLL("user32", use_last_error=True)

    _user32.CreateDesktopW.argtypes = [
        wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.LPVOID,
        wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID,
    ]
    _user32.CreateDesktopW.restype = wintypes.HANDLE

    _user32.CloseDesktop.argtypes = [wintypes.HANDLE]
    _user32.CloseDesktop.restype = wintypes.BOOL

    _kernel32.CreateJobObjectW.argtypes = [wintypes.LPVOID, wintypes.LPCWSTR]
    _kernel32.CreateJobObjectW.restype = wintypes.HANDLE

    _kernel32.SetInformationJobObject.argtypes = [
        wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD,
    ]
    _kernel32.SetInformationJobObject.restype = wintypes.BOOL

    _kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _kernel32.AssignProcessToJobObject.restype = wintypes.BOOL

    _kernel32.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
    _kernel32.TerminateJobObject.restype = wintypes.BOOL

    _kernel32.CreateProcessW.argtypes = [
        wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.LPVOID, wintypes.LPVOID,
        wintypes.BOOL, wintypes.DWORD, wintypes.LPVOID, wintypes.LPCWSTR,
        ctypes.POINTER(STARTUPINFOW), ctypes.POINTER(PROCESS_INFORMATION),
    ]
    _kernel32.CreateProcessW.restype = wintypes.BOOL

    _kernel32.ResumeThread.argtypes = [wintypes.HANDLE]
    _kernel32.ResumeThread.restype = wintypes.DWORD

    _kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    _kernel32.WaitForSingleObject.restype = wintypes.DWORD

    _kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    _kernel32.GetExitCodeProcess.restype = wintypes.BOOL

    _kernel32.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    _kernel32.TerminateProcess.restype = wintypes.BOOL

    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel32.CloseHandle.restype = wintypes.BOOL

    _kernel32.GetCurrentProcess.argtypes = []
    _kernel32.GetCurrentProcess.restype = wintypes.HANDLE

    _kernel32.GetStdHandle.argtypes = [wintypes.DWORD]
    _kernel32.GetStdHandle.restype = wintypes.HANDLE

    _kernel32.DuplicateHandle.argtypes = [
        wintypes.HANDLE, wintypes.HANDLE, wintypes.HANDLE,
        ctypes.POINTER(wintypes.HANDLE), wintypes.DWORD, wintypes.BOOL, wintypes.DWORD,
    ]
    _kernel32.DuplicateHandle.restype = wintypes.BOOL

    _kernel32.CreateFileW.argtypes = [
        wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID,
        wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE,
    ]
    _kernel32.CreateFileW.restype = wintypes.HANDLE

    _kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    _kernel32.OpenProcess.restype = wintypes.HANDLE


def default_state_dir() -> Path:
    override = os.environ.get("PINKIE_BG_STATE_DIR", "").strip()
    if override:
        return Path(override).resolve()
    state_root = os.environ.get("PINKIE_STATE_ROOT", "").strip()
    if state_root:
        return (Path(state_root) / "bg-sessions").resolve()
    if IS_WIN:
        base = os.environ.get("LOCALAPPDATA", "").strip() or tempfile.gettempdir()
        return (Path(base) / "Pinkie" / "bg-sessions").resolve()
    return (Path.home() / ".pinkie" / "bg-sessions").resolve()


def validate_session_name(name: str) -> str:
    value = str(name or "").strip()
    if not NAME_RE.match(value):
        raise ValueError(f"invalid session name: {value!r} (allowed: A-Za-z0-9._-, max 64 chars)")
    return value


def validate_port(port: Optional[int]) -> Optional[int]:
    if port is None or port == 0:
        return None
    if not (1 <= int(port) <= 65535):
        raise ValueError(f"invalid port: {port}")
    return int(port)


def validate_ready_path(ready_path: str) -> str:
    value = str(ready_path or "/json/version").strip()
    if not value.startswith("/"):
        raise ValueError(f"ready-path must start with '/': {value!r}")
    return value


def parse_env_overrides(entries: Sequence[str]) -> Dict[str, str]:
    merged = os.environ.copy()
    for item in entries:
        if "=" not in item:
            raise ValueError(f"invalid --env entry (expected KEY=VALUE): {item!r}")
        key, val = item.split("=", 1)
        if not key:
            raise ValueError(f"empty environment variable name in {item!r}")
        merged[key] = val
    return merged


def probe_http_ready(port: int, ready_path: str = "/json/version", timeout: float = 1.5) -> bool:
    url = f"http://127.0.0.1:{int(port)}{ready_path}"
    # Bypass system HTTP proxies (e.g. Clash/VPN) for loopback probes.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(url, method="GET")
    try:
        with opener.open(req, timeout=timeout) as resp:
            return 200 <= int(getattr(resp, "status", 200)) < 400
    except (urllib.error.URLError, OSError, ValueError):
        return False


def pid_alive(pid: int) -> bool:
    if not pid or pid <= 0:
        return False
    if IS_WIN:
        handle = _kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, False, int(pid))
        if not handle:
            return False
        try:
            code = wintypes.DWORD(0)
            if not _kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == STILL_ACTIVE
        finally:
            _kernel32.CloseHandle(handle)
    try:
        os.kill(int(pid), 0)
        return True
    except OSError:
        return False


def terminate_pid(pid: int) -> bool:
    if not pid or pid <= 0:
        return False
    if IS_WIN:
        handle = _kernel32.OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, False, int(pid))
        if not handle:
            return False
        try:
            ok = bool(_kernel32.TerminateProcess(handle, 1))
            _kernel32.WaitForSingleObject(handle, 3000)
            return ok
        finally:
            _kernel32.CloseHandle(handle)
    try:
        os.kill(int(pid), signal.SIGTERM)
        return True
    except OSError:
        return False


def write_json_atomic(target: Path, payload: Dict[str, Any]) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.parent / f".{target.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
    delays = (0.02, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2)
    try:
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        for attempt in range(len(delays) + 1):
            try:
                os.replace(str(tmp), str(target))
                return
            except OSError as exc:
                transient = isinstance(exc, PermissionError) or getattr(exc, "winerror", None) in (5, 32)
                if not transient or attempt >= len(delays):
                    raise
                time.sleep(delays[attempt])
    finally:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass


def read_json_safe(target: Path) -> Optional[Dict[str, Any]]:
    try:
        return json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _build_win_env_block(env: Dict[str, str]):
    items = sorted(env.items(), key=lambda kv: kv[0].upper())
    block = "\0".join(f"{k}={v}" for k, v in items) + "\0\0"
    return ctypes.create_unicode_buffer(block)


def _open_inheritable_nul() -> int:
    sa = SECURITY_ATTRIBUTES()
    sa.nLength = ctypes.sizeof(SECURITY_ATTRIBUTES)
    sa.lpSecurityDescriptor = None
    sa.bInheritHandle = True
    handle = _kernel32.CreateFileW(
        "NUL",
        GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        ctypes.byref(sa),
        OPEN_EXISTING,
        0,
        None,
    )
    if not handle or handle == INVALID_HANDLE_VALUE:
        raise ctypes.WinError(ctypes.get_last_error())
    return handle


def _dup_inheritable_std(std_id: int) -> Optional[int]:
    handle = _kernel32.GetStdHandle(wintypes.DWORD(std_id & 0xFFFFFFFF))
    if not handle or handle == INVALID_HANDLE_VALUE:
        return None
    cur = _kernel32.GetCurrentProcess()
    dup = wintypes.HANDLE()
    ok = _kernel32.DuplicateHandle(
        cur, handle, cur, ctypes.byref(dup), 0, True, DUPLICATE_SAME_ACCESS,
    )
    if not ok:
        return None
    return dup.value


class ManagedProcess:
    """Cross-platform isolated process handle with deterministic tree cleanup."""

    def __init__(
        self,
        argv: Sequence[str],
        *,
        use_desktop: bool = False,
        visible: bool = False,
        cwd: Optional[str] = None,
        env: Optional[Dict[str, str]] = None,
        discard_stdio: bool = False,
    ) -> None:
        if not argv:
            raise ValueError("empty command")
        self.argv = [str(a) for a in argv]
        self.cwd = str(cwd) if cwd else None
        self.env = dict(env) if env is not None else os.environ.copy()
        self.use_desktop = bool(use_desktop) and not bool(visible)
        self.visible = bool(visible)
        self.discard_stdio = bool(discard_stdio)
        self.pid: int = 0
        self.desktop_name: Optional[str] = None
        self.isolation: str = "posix-pgroup"
        self.job_bound: bool = False
        self._closed: bool = False
        self._h_process: Optional[int] = None
        self._h_job: Optional[int] = None
        self._h_desktop: Optional[int] = None
        self._popen: Optional[subprocess.Popen] = None

        if IS_WIN:
            self._spawn_windows()
        else:
            self._spawn_posix()

    def _spawn_windows(self) -> None:
        # 1. Create Job Object with KILL_ON_JOB_CLOSE.
        h_job = _kernel32.CreateJobObjectW(None, None)
        if not h_job:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            ok = _kernel32.SetInformationJobObject(
                h_job,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                ctypes.byref(info),
                ctypes.sizeof(info),
            )
            if not ok:
                raise ctypes.WinError(ctypes.get_last_error())
            self._h_job = h_job
        except Exception:
            _kernel32.CloseHandle(h_job)
            raise

        # 2. Optionally create a hidden virtual desktop.
        lp_desktop: Optional[str] = None
        if self.visible:
            self.isolation = "visible-job"
        elif self.use_desktop:
            desk = f"PinkieBg_{os.getpid()}_{uuid.uuid4().hex[:8]}"
            h_desk = _user32.CreateDesktopW(desk, None, None, 0, DESKTOP_ALL_ACCESS, None)
            if h_desk:
                self._h_desktop = h_desk
                self.desktop_name = desk
                lp_desktop = f"WinSta0\\{desk}"
                self.isolation = "hidden-desktop"
            else:
                self.isolation = "sw-hide-fallback"
        else:
            self.isolation = "sw-hide-job"

        # 3. Prepare inheritable stdio handles so CLI output works cleanly without leaking consoles.
        owned_handles: List[int] = []
        try:
            if self.discard_stdio:
                h_nul = _open_inheritable_nul()
                owned_handles.append(h_nul)
                h_in = h_out = h_err = h_nul
            else:
                h_in = _dup_inheritable_std(STD_INPUT_HANDLE)
                h_out = _dup_inheritable_std(STD_OUTPUT_HANDLE)
                h_err = _dup_inheritable_std(STD_ERROR_HANDLE)
                for h in (h_in, h_out, h_err):
                    if h:
                        owned_handles.append(h)
                if not (h_in and h_out and h_err):
                    h_nul = _open_inheritable_nul()
                    owned_handles.append(h_nul)
                    h_in = h_in or h_nul
                    h_out = h_out or h_nul
                    h_err = h_err or h_nul

            si = STARTUPINFOW()
            si.cb = ctypes.sizeof(STARTUPINFOW)
            si.dwFlags = STARTF_USESTDHANDLES
            si.hStdInput = h_in
            si.hStdOutput = h_out
            si.hStdError = h_err

            if lp_desktop:
                # Inside the hidden desktop, keep windows shown so Chromium/Electron
                # keeps visibilityState=visible and full layout/rendering.
                si.lpDesktop = lp_desktop
                si.dwFlags |= STARTF_USESHOWWINDOW
                si.wShowWindow = SW_SHOWNORMAL
            elif self.visible:
                si.dwFlags |= STARTF_USESHOWWINDOW
                si.wShowWindow = SW_SHOWNORMAL
            else:
                si.dwFlags |= STARTF_USESHOWWINDOW
                si.wShowWindow = SW_HIDE

            flags = CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT
            if not self.visible:
                flags |= CREATE_NO_WINDOW

            cmdline = subprocess.list2cmdline(self.argv)
            cmd_buf = ctypes.create_unicode_buffer(cmdline)
            env_buf = _build_win_env_block(self.env)
            pi = PROCESS_INFORMATION()

            ok = _kernel32.CreateProcessW(
                None,
                cmd_buf,
                None,
                None,
                True,
                flags,
                env_buf,
                self.cwd,
                ctypes.byref(si),
                ctypes.byref(pi),
            )
            if not ok:
                err = ctypes.get_last_error()
                raise ctypes.WinError(err)

            self._h_process = pi.hProcess
            self.pid = int(pi.dwProcessId)
            try:
                if _kernel32.AssignProcessToJobObject(self._h_job, pi.hProcess):
                    self.job_bound = True
                else:
                    # Nested job restriction fallback: keep handle and fall back to explicit cleanup.
                    self.job_bound = False
                _kernel32.ResumeThread(pi.hThread)
            except Exception:
                _kernel32.TerminateProcess(pi.hProcess, 1)
                raise
            finally:
                _kernel32.CloseHandle(pi.hThread)
        except Exception:
            self.close(terminate=True)
            raise
        finally:
            for h in owned_handles:
                try:
                    _kernel32.CloseHandle(h)
                except Exception:
                    pass

    def _spawn_posix(self) -> None:
        self.isolation = "visible-pgroup" if self.visible else "posix-pgroup"
        stdio = subprocess.DEVNULL if self.discard_stdio else None
        self._popen = subprocess.Popen(
            self.argv,
            cwd=self.cwd,
            env=self.env,
            stdin=stdio,
            stdout=stdio,
            stderr=stdio,
            start_new_session=True,
        )
        self.pid = int(self._popen.pid)

    def poll(self) -> Optional[int]:
        if IS_WIN:
            if not self._h_process:
                return 0
            code = wintypes.DWORD(0)
            if not _kernel32.GetExitCodeProcess(self._h_process, ctypes.byref(code)):
                return 0
            if code.value == STILL_ACTIVE:
                return None
            return int(code.value)
        if not self._popen:
            return 0
        return self._popen.poll()

    def wait(self, timeout: Optional[float] = None) -> Optional[int]:
        deadline = None if timeout is None else (time.monotonic() + max(0.0, float(timeout)))
        while True:
            rc = self.poll()
            if rc is not None:
                return rc
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                slice_sec = min(0.15, remaining)
            else:
                slice_sec = 0.15
            if IS_WIN and self._h_process:
                _kernel32.WaitForSingleObject(self._h_process, max(1, int(slice_sec * 1000)))
            else:
                time.sleep(slice_sec)

    def close(self, terminate: bool = True) -> None:
        if self._closed:
            return
        self._closed = True
        if IS_WIN:
            if terminate:
                if self._h_job and self.job_bound:
                    try:
                        _kernel32.TerminateJobObject(self._h_job, 1)
                    except Exception:
                        pass
                elif self._h_process:
                    try:
                        _kernel32.TerminateProcess(self._h_process, 1)
                    except Exception:
                        pass
            if self._h_job:
                try:
                    _kernel32.CloseHandle(self._h_job)
                except Exception:
                    pass
                self._h_job = None
            if self._h_process:
                try:
                    _kernel32.WaitForSingleObject(self._h_process, 2000)
                except Exception:
                    pass
                try:
                    _kernel32.CloseHandle(self._h_process)
                except Exception:
                    pass
                self._h_process = None
            if self._h_desktop:
                try:
                    _user32.CloseDesktop(self._h_desktop)
                except Exception:
                    pass
                self._h_desktop = None
        else:
            if self._popen:
                if terminate and self._popen.poll() is None:
                    try:
                        os.killpg(self._popen.pid, signal.SIGTERM)
                    except OSError:
                        pass
                    try:
                        self._popen.wait(timeout=2.0)
                    except subprocess.TimeoutExpired:
                        try:
                            os.killpg(self._popen.pid, signal.SIGKILL)
                        except OSError:
                            pass
                        try:
                            self._popen.wait(timeout=1.0)
                        except subprocess.TimeoutExpired:
                            pass


def _strip_double_dash(items: List[str]) -> List[str]:
    if items and items[0] == "--":
        return items[1:]
    return items


def cmd_run(args: argparse.Namespace) -> int:
    command = _strip_double_dash(list(args.command))
    if not command:
        print(json.dumps({"ok": False, "error": "missing command after --"}, ensure_ascii=False), file=sys.stderr)
        return 2
    env = parse_env_overrides(args.env or [])
    if not args.visible:
        env.setdefault("PINKIE_BG_HIDDEN", "1")
    if args.desktop and not args.visible:
        env.setdefault("PINKIE_BG_DESKTOP", "1")

    proc = ManagedProcess(
        command,
        use_desktop=args.desktop,
        visible=args.visible,
        cwd=args.cwd,
        env=env,
        discard_stdio=False,
    )
    if args.meta_file:
        write_json_atomic(
            Path(args.meta_file),
            {
                "pid": proc.pid,
                "isolation": proc.isolation,
                "desktop": proc.desktop_name,
                "jobBound": proc.job_bound,
            },
        )
    try:
        rc = proc.wait(timeout=args.timeout)
        if rc is None:
            proc.close(terminate=True)
            print(
                json.dumps(
                    {"ok": False, "error": f"command timed out after {args.timeout}s", "pid": proc.pid},
                    ensure_ascii=False,
                ),
                file=sys.stderr,
            )
            return 124
        return int(rc)
    except KeyboardInterrupt:
        proc.close(terminate=True)
        return 130
    finally:
        # Always close Job Object & desktop so no background children survive.
        proc.close(terminate=True)


def cmd_cdp_exec(args: argparse.Namespace) -> int:
    worker = _strip_double_dash(list(args.worker))
    if not worker:
        print(json.dumps({"ok": False, "error": "missing worker command after --"}, ensure_ascii=False), file=sys.stderr)
        return 2
    port = validate_port(args.port)
    if port is None:
        print(json.dumps({"ok": False, "error": "--port is required for cdp-exec"}, ensure_ascii=False), file=sys.stderr)
        return 2
    ready_path = validate_ready_path(args.ready_path)
    env = parse_env_overrides(args.env or [])
    env["PINKIE_BG_PORT"] = str(port)

    reused = bool(args.reuse and probe_http_ready(port, ready_path, timeout=1.2))
    app_proc: Optional[ManagedProcess] = None
    try:
        if not reused:
            if not args.app:
                print(
                    json.dumps({"ok": False, "error": f"port {port} is not ready and --app was not provided"}, ensure_ascii=False),
                    file=sys.stderr,
                )
                return 2
            app_cmd = [args.app, *(args.app_arg or [])]
            app_proc = ManagedProcess(
                app_cmd,
                use_desktop=not args.visible,
                visible=args.visible,
                cwd=args.app_cwd,
                env=env,
                discard_stdio=True,
            )
            deadline = time.monotonic() + float(args.startup_timeout)
            ready = False
            while time.monotonic() < deadline:
                if probe_http_ready(port, ready_path, timeout=1.0):
                    ready = True
                    break
                rc = app_proc.poll()
                if rc is not None:
                    print(
                        json.dumps(
                            {"ok": False, "error": f"app exited early with code {rc} before port {port} became ready"},
                            ensure_ascii=False,
                        ),
                        file=sys.stderr,
                    )
                    return 3
                time.sleep(0.25)
            if not ready:
                print(
                    json.dumps(
                        {"ok": False, "error": f"app started (pid={app_proc.pid}) but 127.0.0.1:{port}{ready_path} timed out"},
                        ensure_ascii=False,
                    ),
                    file=sys.stderr,
                )
                return 3
            if not args.visible:
                env["PINKIE_BG_HIDDEN"] = "1"
                if app_proc.desktop_name:
                    env["PINKIE_BG_DESKTOP"] = "1"

        worker_proc = ManagedProcess(
            worker,
            use_desktop=False,
            visible=False,
            cwd=args.cwd,
            env=env,
            discard_stdio=False,
        )
        try:
            rc = worker_proc.wait(timeout=args.worker_timeout)
            if rc is None:
                worker_proc.close(terminate=True)
                print(
                    json.dumps({"ok": False, "error": f"worker timed out after {args.worker_timeout}s"}, ensure_ascii=False),
                    file=sys.stderr,
                )
                return 124
            return int(rc)
        finally:
            worker_proc.close(terminate=True)
    except KeyboardInterrupt:
        return 130
    finally:
        if app_proc is not None:
            app_proc.close(terminate=True)


def _session_files(state_dir: Path, name: str) -> Tuple[Path, Path]:
    safe = validate_session_name(name)
    return state_dir / f"{safe}.json", state_dir / f"{safe}.stop"


def _session_info(state_dir: Path, name: str) -> Dict[str, Any]:
    state_file, _ = _session_files(state_dir, name)
    data = read_json_safe(state_file)
    if not data:
        return {"ok": True, "name": name, "running": False, "managed": False}
    keeper_pid = int(data.get("keeperPid") or 0)
    app_pid = int(data.get("appPid") or 0)
    port = data.get("port")
    ready_path = str(data.get("readyPath") or "/json/version")
    keeper_alive = pid_alive(keeper_pid)
    app_alive = pid_alive(app_pid) if app_pid else False
    port_ready = probe_http_ready(int(port), ready_path, timeout=1.0) if port else None
    running = keeper_alive and (app_alive or bool(port_ready))
    return {
        "ok": True,
        "name": name,
        "running": running,
        "managed": keeper_alive,
        "keeperPid": keeper_pid,
        "appPid": app_pid,
        "port": port,
        "portReady": port_ready,
        "desktop": data.get("desktop"),
        "isolation": data.get("isolation"),
        "hidden": bool(data.get("hidden")),
        "app": data.get("app"),
        "startedAt": data.get("startedAt"),
        "idleTimeout": data.get("idleTimeout"),
    }


def cmd_session_start(args: argparse.Namespace) -> int:
    name = validate_session_name(args.name)
    port = validate_port(args.port)
    ready_path = validate_ready_path(args.ready_path)
    state_dir = Path(args.state_dir).resolve() if args.state_dir else default_state_dir()
    state_dir.mkdir(parents=True, exist_ok=True)
    state_file, stop_file = _session_files(state_dir, name)

    # Reuse existing managed session if alive.
    existing = _session_info(state_dir, name)
    if existing.get("running"):
        if not port or existing.get("portReady"):
            print(json.dumps({**existing, "ok": True, "reused": True}, ensure_ascii=False))
            return 0

    # Reuse existing unmanaged CDP listener on the same port.
    if port and probe_http_ready(port, ready_path, timeout=1.2):
        print(
            json.dumps(
                {
                    "ok": True,
                    "name": name,
                    "reused": True,
                    "managed": False,
                    "running": True,
                    "port": port,
                    "portReady": True,
                    "hidden": False,
                },
                ensure_ascii=False,
            )
        )
        return 0

    if not args.app:
        print(json.dumps({"ok": False, "error": "--app is required to start a new session"}, ensure_ascii=False))
        return 2

    # Clean stale files from dead keeper.
    for stale in (state_file, stop_file):
        try:
            if stale.exists():
                stale.unlink()
        except OSError:
            pass

    token = uuid.uuid4().hex
    keeper_cmd = [
        sys.executable,
        str(Path(__file__).resolve()),
        "_keeper",
        "--name", name,
        "--token", token,
        "--state-dir", str(state_dir),
        "--app", args.app,
        "--ready-path", ready_path,
        "--idle-timeout", str(args.idle_timeout),
        "--startup-timeout", str(args.startup_timeout),
    ]
    if port:
        keeper_cmd.extend(["--port", str(port)])
    if args.desktop:
        keeper_cmd.append("--desktop")
    if args.visible:
        keeper_cmd.append("--visible")
    if args.cwd:
        keeper_cmd.extend(["--cwd", args.cwd])
    for item in args.app_arg or []:
        keeper_cmd.append(f"--app-arg={item}")
    for item in args.env or []:
        keeper_cmd.append(f"--env={item}")

    popen_kwargs: Dict[str, Any] = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
    }
    if IS_WIN:
        popen_kwargs["creationflags"] = CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW
    else:
        popen_kwargs["start_new_session"] = True

    keeper = subprocess.Popen(keeper_cmd, **popen_kwargs)

    deadline = time.monotonic() + float(args.startup_timeout) + 5.0
    while time.monotonic() < deadline:
        data = read_json_safe(state_file)
        if data and data.get("token") == token:
            if data.get("status") == "ready":
                print(
                    json.dumps(
                        {
                            "ok": True,
                            "reused": False,
                            "managed": True,
                            "running": True,
                            "name": name,
                            "keeperPid": data.get("keeperPid") or keeper.pid,
                            "appPid": data.get("appPid"),
                            "port": port,
                            "portReady": bool(port),
                            "desktop": data.get("desktop"),
                            "isolation": data.get("isolation"),
                            "hidden": bool(data.get("hidden")),
                            "app": args.app,
                        },
                        ensure_ascii=False,
                    )
                )
                return 0
            if data.get("status") == "error":
                print(json.dumps({"ok": False, "name": name, "error": data.get("error", "keeper failed")}, ensure_ascii=False))
                return 3
        if keeper.poll() is not None:
            data = read_json_safe(state_file) or {}
            if data.get("token") == token and data.get("status") == "ready":
                continue
            print(
                json.dumps(
                    {"ok": False, "name": name, "error": data.get("error") or f"keeper exited early (code={keeper.returncode})"},
                    ensure_ascii=False,
                )
            )
            return 3
        time.sleep(0.15)

    terminate_pid(keeper.pid)
    data = read_json_safe(state_file) or {}
    if data.get("token") == token and data.get("keeperPid"):
        terminate_pid(int(data["keeperPid"]))
    print(json.dumps({"ok": False, "name": name, "error": f"session start timed out after {args.startup_timeout}s"}, ensure_ascii=False))
    return 3


def cmd_session_status(args: argparse.Namespace) -> int:
    name = validate_session_name(args.name)
    state_dir = Path(args.state_dir).resolve() if args.state_dir else default_state_dir()
    info = _session_info(state_dir, name)
    print(json.dumps(info, ensure_ascii=False))
    return 0


def cmd_session_stop(args: argparse.Namespace) -> int:
    name = validate_session_name(args.name)
    state_dir = Path(args.state_dir).resolve() if args.state_dir else default_state_dir()
    state_file, stop_file = _session_files(state_dir, name)
    data = read_json_safe(state_file)
    if not data:
        print(json.dumps({"ok": True, "name": name, "stopped": False, "note": "no active session"}, ensure_ascii=False))
        return 0

    keeper_pid = int(data.get("keeperPid") or 0)
    app_pid = int(data.get("appPid") or 0)
    was_alive = pid_alive(keeper_pid)
    if was_alive:
        try:
            stop_file.write_text("stop\n", encoding="utf-8")
        except OSError:
            pass
        deadline = time.monotonic() + 4.0
        while time.monotonic() < deadline and pid_alive(keeper_pid):
            time.sleep(0.1)
        if pid_alive(keeper_pid):
            terminate_pid(keeper_pid)
            time.sleep(0.2)
    if app_pid and pid_alive(app_pid):
        terminate_pid(app_pid)

    for path_item in (stop_file, state_file):
        try:
            if path_item.exists():
                path_item.unlink()
        except OSError:
            pass

    print(
        json.dumps(
            {
                "ok": True,
                "name": name,
                "stopped": bool(was_alive),
                "keeperPid": keeper_pid,
                "appPid": app_pid,
            },
            ensure_ascii=False,
        )
    )
    return 0


def cmd_keeper(args: argparse.Namespace) -> int:
    name = validate_session_name(args.name)
    port = validate_port(args.port)
    ready_path = validate_ready_path(args.ready_path)
    state_dir = Path(args.state_dir).resolve()
    state_file, stop_file = _session_files(state_dir, name)

    stop_requested = False

    def _handle_signal(_signum, _frame):
        nonlocal stop_requested
        stop_requested = True

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _handle_signal)
        except (ValueError, OSError):
            pass

    env = parse_env_overrides(args.env or [])
    if not args.visible:
        env.setdefault("PINKIE_BG_HIDDEN", "1")
        if args.desktop:
            env.setdefault("PINKIE_BG_DESKTOP", "1")
    if port:
        env.setdefault("PINKIE_BG_PORT", str(port))

    proc: Optional[ManagedProcess] = None
    try:
        proc = ManagedProcess(
            [args.app, *(args.app_arg or [])],
            use_desktop=args.desktop,
            visible=args.visible,
            cwd=args.cwd,
            env=env,
            discard_stdio=True,
        )
        base_state: Dict[str, Any] = {
            "name": name,
            "token": args.token,
            "keeperPid": os.getpid(),
            "appPid": proc.pid,
            "app": args.app,
            "port": port,
            "readyPath": ready_path,
            "desktop": proc.desktop_name,
            "isolation": proc.isolation,
            "hidden": not args.visible,
            "jobBound": proc.job_bound,
            "startedAt": time.time(),
            "idleTimeout": args.idle_timeout,
            "status": "starting",
        }
        write_json_atomic(state_file, base_state)

        if port:
            deadline = time.monotonic() + float(args.startup_timeout)
            ready = False
            while time.monotonic() < deadline and not stop_requested and not stop_file.exists():
                if probe_http_ready(port, ready_path, timeout=1.0):
                    ready = True
                    break
                rc = proc.poll()
                if rc is not None:
                    base_state["status"] = "error"
                    base_state["error"] = f"app exited early with code {rc}"
                    write_json_atomic(state_file, base_state)
                    return 3
                time.sleep(0.25)
            if not ready:
                base_state["status"] = "error"
                base_state["error"] = f"127.0.0.1:{port}{ready_path} did not become ready within {args.startup_timeout}s"
                write_json_atomic(state_file, base_state)
                return 3

        base_state["status"] = "ready"
        write_json_atomic(state_file, base_state)

        idle_deadline = (time.monotonic() + float(args.idle_timeout)) if args.idle_timeout and args.idle_timeout > 0 else None
        while not stop_requested and not stop_file.exists():
            if proc.poll() is not None:
                break
            if idle_deadline is not None and time.monotonic() >= idle_deadline:
                break
            time.sleep(0.25)
        return 0
    except Exception as exc:
        write_json_atomic(
            state_file,
            {
                "name": name,
                "token": args.token,
                "keeperPid": os.getpid(),
                "status": "error",
                "error": str(exc),
            },
        )
        return 3
    finally:
        if proc is not None:
            proc.close(terminate=True)
        for path_item in (stop_file,):
            try:
                if path_item.exists():
                    path_item.unlink()
            except OSError:
                pass
        cur = read_json_safe(state_file)
        if cur and int(cur.get("keeperPid") or 0) == os.getpid() and cur.get("status") != "error":
            try:
                state_file.unlink()
            except OSError:
                pass


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="bg-runner.py", description="Super Pinkie silent background process runner")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_run = sub.add_parser("run", help="Run a command in an isolated Job Object (and optional hidden desktop)")
    p_run.add_argument("--desktop", action="store_true", help="Isolate on a dedicated Win32 hidden desktop")
    p_run.add_argument("--visible", action="store_true", help="Run visibly on the current desktop")
    p_run.add_argument("--cwd", default=None)
    p_run.add_argument("--timeout", type=float, default=None)
    p_run.add_argument("--env", action="append", default=[])
    p_run.add_argument("--meta-file", default=None, help="Optional JSON path to record pid/desktop/isolation")
    p_run.add_argument("command", nargs=argparse.REMAINDER)
    p_run.set_defaults(func=cmd_run)

    p_cdp = sub.add_parser("cdp-exec", help="Launch a hidden CDP app, run a worker, then clean up the app tree")
    p_cdp.add_argument("--app", default=None)
    p_cdp.add_argument("--app-arg", action="append", default=[])
    p_cdp.add_argument("--app-cwd", default=None)
    p_cdp.add_argument("--port", type=int, required=True)
    p_cdp.add_argument("--ready-path", default="/json/version")
    p_cdp.add_argument("--reuse", action="store_true")
    p_cdp.add_argument("--visible", action="store_true")
    p_cdp.add_argument("--startup-timeout", type=float, default=45.0)
    p_cdp.add_argument("--worker-timeout", type=float, default=None)
    p_cdp.add_argument("--cwd", default=None)
    p_cdp.add_argument("--env", action="append", default=[])
    p_cdp.add_argument("worker", nargs=argparse.REMAINDER)
    p_cdp.set_defaults(func=cmd_cdp_exec)

    p_sess = sub.add_parser("session", help="Manage persistent hidden background sessions")
    sess_sub = p_sess.add_subparsers(dest="session_cmd", required=True)

    p_start = sess_sub.add_parser("start")
    p_start.add_argument("--name", required=True)
    p_start.add_argument("--app", default=None)
    p_start.add_argument("--app-arg", action="append", default=[])
    p_start.add_argument("--port", type=int, default=None)
    p_start.add_argument("--ready-path", default="/json/version")
    p_start.add_argument("--desktop", action="store_true")
    p_start.add_argument("--visible", action="store_true")
    p_start.add_argument("--idle-timeout", type=float, default=900.0)
    p_start.add_argument("--startup-timeout", type=float, default=45.0)
    p_start.add_argument("--cwd", default=None)
    p_start.add_argument("--env", action="append", default=[])
    p_start.add_argument("--state-dir", default=None)
    p_start.set_defaults(func=cmd_session_start)

    p_status = sess_sub.add_parser("status")
    p_status.add_argument("--name", required=True)
    p_status.add_argument("--state-dir", default=None)
    p_status.set_defaults(func=cmd_session_status)

    p_stop = sess_sub.add_parser("stop")
    p_stop.add_argument("--name", required=True)
    p_stop.add_argument("--state-dir", default=None)
    p_stop.set_defaults(func=cmd_session_stop)

    p_keep = sub.add_parser("_keeper")
    p_keep.add_argument("--name", required=True)
    p_keep.add_argument("--token", default="")
    p_keep.add_argument("--state-dir", required=True)
    p_keep.add_argument("--app", required=True)
    p_keep.add_argument("--app-arg", action="append", default=[])
    p_keep.add_argument("--port", type=int, default=None)
    p_keep.add_argument("--ready-path", default="/json/version")
    p_keep.add_argument("--desktop", action="store_true")
    p_keep.add_argument("--visible", action="store_true")
    p_keep.add_argument("--idle-timeout", type=float, default=900.0)
    p_keep.add_argument("--startup-timeout", type=float, default=45.0)
    p_keep.add_argument("--cwd", default=None)
    p_keep.add_argument("--env", action="append", default=[])
    p_keep.set_defaults(func=cmd_keeper)

    return parser


def normalize_argv(argv: Sequence[str]) -> List[str]:
    """Rewrite `--app-arg <val>` / `--env <val>` to `=` form so values starting with `-` work."""
    out: List[str] = []
    raw = list(argv)
    i = 0
    while i < len(raw):
        tok = raw[i]
        if tok == "--":
            out.extend(raw[i:])
            break
        if tok in ("--app-arg", "--env") and i + 1 < len(raw):
            out.append(f"{tok}={raw[i + 1]}")
            i += 2
            continue
        out.append(tok)
        i += 1
    return out


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    raw = sys.argv[1:] if argv is None else list(argv)
    args = parser.parse_args(normalize_argv(raw))
    try:
        return int(args.func(args))
    except ValueError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
