"""Pinkie Browser -- the in-app browser window process (Windows).

Started by inapp_browser.BrowserManager as
    超級碧琪.exe --inapp-browser-host --connect PORT --token T --profile DIR ...
It is its own process so its WebView2 environment can carry its own
--proxy-server (the browser-only VPN) without touching the main window, the
gateway or the system.  Crashes stay here too.

BrowserDesk owns all pages. Its DeskPanel is the only browser UI. The
process starts with a message dispatcher, not a hidden second browser.

Talks to the manager over a loopback socket with JSON lines:
  manager -> host  {"id", "action", ...}      browser requests (app_browser)
                   {"push": "vpn", "state"}   node panel updates
                   {"upreply": n, ...}        answers to our upcalls
  host -> manager  {"id", "ok", ...}          replies
                   {"up": n, "op", ...}       node panel actions
                   {"event": ...}             window state
"""

from __future__ import annotations

import argparse
import base64
import ipaddress
import json
import os
import socket
import struct
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urlsplit

try:
    import inapp_browser_art as art
except ImportError:
    from app import inapp_browser_art as art

# WebView2 errors that mean "the network path is broken" rather than "the
# site said no".  Through a node these usually mean the node is dead.
NETWORK_ERRORS = {"ServerUnreachable", "Timeout", "ErrorHttpInvalidServerResponse", "ConnectionAborted", "ConnectionReset", "Disconnected",
                  "CannotConnect", "HostNameNotResolved", "Unknown", "UnexpectedError"}

# 碧琪's own pointer, drawn inside the page so the user sees where she works.
# A zero-size, aria-hidden host with pointer-events:none and a closed shadow
# root: page scripts, hit tests and BrowserControl.js snapshots never see it.
POINTER_JS = r"""(()=>{if(!window.__pinkiePtr){const host=document.createElement('div');host.setAttribute('aria-hidden','true');
host.style.cssText='position:fixed;left:0;top:0;width:0;height:0;margin:0;padding:0;border:0;z-index:2147483647;pointer-events:none;overflow:visible';
const root=host.attachShadow({mode:'closed'}),reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
root.innerHTML='<style>*{pointer-events:none}.a{position:fixed;left:0;top:0;width:20px;height:20px;transform:translate(-100px,-100px);transition:transform .14s cubic-bezier(.2,.8,.3,1),opacity .2s;filter:drop-shadow(0 1px 1.6px #0004)}.a.still{transition:opacity .2s}'
+'.r{position:fixed;left:0;top:0;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;border:2px solid #d15491;opacity:0}.r.go{animation:p .36s ease-out}@keyframes p{from{opacity:.75;transform:var(--t) scale(.6)}to{opacity:0;transform:var(--t) scale(2.4)}}'
+'.b{position:fixed;left:0;top:0;border:2px solid #d1549199;border-radius:6px;background:#d1549112;opacity:0;transition:opacity .25s}.t{position:fixed;left:0;top:0;width:100vw;height:100vh}.tag{position:fixed;left:0;top:0;padding:2px 7px;border-radius:9px;background:#d15491;color:#fff;font:600 11px/16px "Segoe UI","Microsoft YaHei UI",sans-serif;white-space:nowrap;opacity:0;transition:opacity .2s}</style>'
+'<svg class="t"><polyline id="tr" fill="none" stroke="#d1549155" stroke-width="2" stroke-linecap="round"/></svg><div class="b" id="b"></div><div class="r" id="r"></div><div class="tag" id="g">Pinkie</div>'
+'<svg class="a" id="a" viewBox="0 0 20 20"><path id="fallback" fill="#e43784" stroke="#fff" d="M1 1 5 17 9 13 14 19 17 16 12 10 19 10Z"/><image id="cursor" width="20" height="20"/></svg>';
(document.documentElement||document.body).appendChild(host);const $=id=>root.getElementById(id);let timer=0,trail=[],first=true;
const cursor=$('cursor');cursor.onload=()=>$('fallback').remove();cursor.setAttribute('href','POINTER_ART');
window.__pinkiePtr=(x,y,phase,rect,label)=>{if(!host.isConnected)(document.documentElement||document.body).appendChild(host);const a=$('a'),r=$('r'),b=$('b'),g=$('g'),tr=$('tr');
a.classList.toggle('still',reduce||first||phase==='drag');first=false;a.style.opacity=1;a.style.transform='translate('+(x-1)+'px,'+(y-1)+'px)';
g.style.transform='translate('+(x+14)+'px,'+(y+16)+'px)';g.textContent=label||'Pinkie';g.style.opacity=label?1:0;
if(phase==='drag'){trail.push(x+','+y);trail=trail.slice(-24);tr.setAttribute('points',trail.join(' '));}else{trail=[];tr.setAttribute('points','');}
if(rect&&rect.width>0){b.style.left=rect.x+'px';b.style.top=rect.y+'px';b.style.width=rect.width+'px';b.style.height=rect.height+'px';b.style.opacity=1;}else b.style.opacity=0;
if(phase==='click'&&!reduce){r.style.setProperty('--t','translate('+x+'px,'+y+'px)');r.classList.remove('go');void r.offsetWidth;r.classList.add('go');}
clearTimeout(timer);timer=setTimeout(()=>{a.style.opacity=0;b.style.opacity=0;g.style.opacity=0;tr.setAttribute('points','');trail=[];},phase==='type'?1800:1300);};}
window.__pinkiePtr(%s);})();""".replace("POINTER_ART", art.POINTER)


def parse_args(argv: List[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--inapp-browser-host", action="store_true")
    parser.add_argument("--connect", type=int, required=True)
    parser.add_argument("--token", required=True)
    parser.add_argument("--profile", required=True)
    parser.add_argument("--state-dir", required=True)
    parser.add_argument("--control-js", default="")
    parser.add_argument("--proxy-port", type=int, default=0)
    args, _ = parser.parse_known_args(argv)
    return args


def png_size(data: bytes) -> tuple:
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        return struct.unpack(">II", data[16:24])
    return (0, 0)


def safe_home_file(raw: str) -> Path:
    """Same rule as the Mac browser: only existing files in the user's home,
    never keys or 碧琪's own configuration."""
    home = Path.home().resolve()
    text = str(raw or "").strip()
    if len(text) > 1 and text[0] in "\\/" and text[1] in "\\/":
        # \\host\share, //host, \\?\UNC\..., \\.\device: resolving one on Windows
        # already opens an SMB connection (and offers NTLM credentials).
        raise ValueError("为保护系统文件，只能打开用户主目录里现有的文件。")
    if text.startswith("~"):
        text = str(home) + text[1:]
    path = Path(text)
    if not path.is_absolute():
        raise ValueError("请填写本地文件的绝对路径。")
    try:
        path = path.resolve(strict=True)
        relative = path.relative_to(home)
    except (OSError, ValueError):
        raise ValueError("为保护系统文件，只能打开用户主目录里现有的文件。") from None
    parts = [p.casefold() for p in relative.parts]
    state = bool(parts) and (parts[0] == ".openclaw" or parts[0].startswith(".openclaw-"))
    workspace = state and len(parts) > 1 and (parts[1] == "workspace" or parts[1].startswith("workspace-"))
    if parts and (parts[0] == ".ssh" or (state and not workspace)):
        raise ValueError("这个位置包含密钥或 Pinkie 配置，不能从浏览器里打开。")
    if not path.is_file():
        raise ValueError("show_file 只能打开文件。")
    return path


def local_page(url: str) -> bool:
    if not url:
        return False
    lowered = url.lower()
    if lowered.startswith("file:///"):
        return True
    try:
        parts = urlsplit(lowered)
    except ValueError:
        return False
    if parts.scheme not in ("http", "https"):
        return False
    hostname = parts.hostname
    if not hostname:
        return False
    if hostname == "localhost":
        return True
    try:
        address = ipaddress.ip_address(hostname)
    except ValueError:
        return False
    return isinstance(address, ipaddress.IPv4Address) and address.is_loopback


class Channel:
    def __init__(self, port: int, token: str):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=10)
        self.sock.settimeout(None)
        self.lock = threading.Lock()
        self.reader = self.sock.makefile("r", encoding="utf-8", newline="\n")
        self.send({"hello": "host", "token": token, "pid": os.getpid()})

    def send(self, message: Dict[str, Any]) -> None:
        data = (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")
        with self.lock:
            try:
                self.sock.sendall(data)
            except OSError:
                pass

    def lines(self):
        for line in self.reader:
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except ValueError:
                continue


class Tab:
    def __init__(self, tab_id: str, view: Any):
        self.id = tab_id
        self.view = view
        self.desk = None
        self.core = None
        self.ready = threading.Event()
        self.title = "新标签页"
        self.url = ""
        self.loading = False
        self.nav_event = threading.Event()
        self.dom_event = threading.Event()
        self.nav_ok = True
        self.nav_error = ""
        self.nav_id = -1
        self.awaiting_start = False
        self.expected_web = False

    def expect_navigation(self, url: str = "") -> None:
        self.awaiting_start = True
        self.expected_web = url.lower().startswith(("http://", "https://", "file:"))
        self.nav_event.clear()
        self.dom_event.clear()


LOGIN_KEEP_SECONDS = 180 * 24 * 3600


def lasting_cookies(cookies: List[Dict[str, Any]], now: float) -> List[Dict[str, Any]]:
    """The cookies that would vanish with the browser, rewritten to outlive it."""
    kept = []
    for cookie in cookies:
        if not cookie.get("session") or not cookie.get("name"):
            continue
        fresh = {k: cookie[k] for k in ("name", "value", "domain", "path", "secure", "httpOnly", "sameSite",
                                        "priority", "sourceScheme", "sourcePort", "partitionKey") if k in cookie}
        fresh["expires"] = now + LOGIN_KEEP_SECONDS
        # A __Host- cookie must not name a domain; its address says where it belongs.
        if not str(cookie.get("domain", "")).startswith("."):
            fresh["url"] = ("https://" if cookie.get("secure") else "http://") + str(fresh.pop("domain", "")) + str(cookie.get("path") or "/")
        kept.append(fresh)
    return kept


def run(argv: Optional[List[str]] = None) -> None:
    args = parse_args(list(sys.argv[1:] if argv is None else argv))
    channel = Channel(args.connect, args.token)
    art.identify_browser()
    # Load .NET only after the manager accepted us, so a bad launch fails fast.
    os.environ.setdefault("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FFFFFFFF")
    try:
        import clr  # noqa: F401
    except Exception:
        os.environ["PYTHONNET_RUNTIME"] = "coreclr"
        import clr  # noqa: F401
    import clr as _clr
    import webview

    lib = Path(webview.__file__).resolve().parent / "lib"
    _clr.AddReference("System.Windows.Forms")
    _clr.AddReference("System.Drawing")
    _clr.AddReference("System.Threading")
    _clr.AddReference(str(lib / "Microsoft.Web.WebView2.Core.dll"))
    _clr.AddReference(str(lib / "Microsoft.Web.WebView2.WinForms.dll"))
    for platform in ("win-x64", "win-arm64", "win-x86"):
        os.environ["Path"] = os.environ.get("Path", "") + ";" + str(lib / "runtimes" / platform / "native")
    try:
        import ctypes

        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:  # noqa: BLE001
        pass
    from System.Threading import ApartmentState, Thread, ThreadStart

    holder: Dict[str, Any] = {}

    def start():
        app = BrowserApp(args, channel)
        holder["app"] = app
        app.run()

    thread = Thread(ThreadStart(start))
    thread.SetApartmentState(ApartmentState.STA)
    thread.Start()
    thread.Join()
    os._exit(0)


class BrowserApp:
    def __init__(self, args: argparse.Namespace, channel: Channel):
        import System.Windows.Forms as WinForms
        from Microsoft.Web.WebView2.WinForms import CoreWebView2CreationProperties, WebView2
        from inapp_browser_desk import BrowserDesk

        self.WinForms = WinForms
        self.WebView2 = WebView2
        self.Props = CoreWebView2CreationProperties
        self.args = args
        self.channel = channel
        self.state_dir = Path(args.state_dir)
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.control_js = ""
        if args.control_js and Path(args.control_js).is_file():
            self.control_js = Path(args.control_js).read_text(encoding="utf-8")
        self.browser_args = " ".join(self._browser_args())
        self.upcalls: Dict[int, Dict[str, Any]] = {}
        self.upcall_seq = 0
        self.user_closed = False
        self.cancelled: set = set()
        self.vpn_state: Dict[str, Any] = {}

        WinForms.Application.EnableVisualStyles()
        # A Control provides STA invocation without a Form, toolbar or startup tab.
        self.dispatcher = WinForms.Control()
        self.desk = BrowserDesk(self, Tab)
        self.login_timer: Optional[threading.Timer] = None
        self.login_lock = threading.Lock()

    # ── setup ──
    def _browser_args(self) -> List[str]:
        from browser_vpn_core import browser_proxy_arguments

        base = ["--disable-features=ElasticOverscroll", "--no-first-run"]
        return base + browser_proxy_arguments(self.args.proxy_port)

    def _new_view(self):
        view = self.WebView2()
        props = self.Props()
        props.UserDataFolder = self.args.profile
        props.AdditionalBrowserArguments = self.browser_args
        view.CreationProperties = props
        return view

    def run(self) -> None:
        WinForms = self.WinForms
        _ = self.dispatcher.Handle
        # Start dispatch only once Invoke has a handle, even for concurrent cold opens.
        threading.Thread(target=self._read_loop, name="inapp-browser-read", daemon=True).start()
        self.channel.send({"event": "ready", "proxyPort": self.args.proxy_port})
        WinForms.Application.Run()

    # ── threading helpers ──
    def _on_ui(self, fn: Callable[[], Any], wait: bool = True) -> Any:
        from System import Action

        if not self.dispatcher.InvokeRequired:
            return fn()
        box: Dict[str, Any] = {}

        def call():
            try:
                box["value"] = fn()
            except Exception as error:  # noqa: BLE001
                box["error"] = error

        if not wait:
            self.dispatcher.BeginInvoke(Action(call))
            return None
        self.dispatcher.Invoke(Action(call))
        if "error" in box:
            raise box["error"]
        return box.get("value")

    @staticmethod
    def _await(task, timeout: float) -> Any:
        if not task.Wait(int(timeout * 1000)):
            raise TimeoutError("浏览器操作超时，请确认页面状态后再试。")
        return task.Result

    def upcall(self, op: str, payload: Dict[str, Any], timeout: float = 60) -> Dict[str, Any]:
        self.upcall_seq += 1
        number = self.upcall_seq
        slot = {"event": threading.Event(), "reply": None}
        self.upcalls[number] = slot
        self.channel.send({"up": number, "op": op, **payload})
        if not slot["event"].wait(timeout):
            self.upcalls.pop(number, None)
            return {"ok": False, "message": "Pinkie 主程序没有回应，请稍后再试。"}
        self.upcalls.pop(number, None)
        return slot["reply"] or {"ok": False}

    def _wire_tab(self, tab: Tab) -> None:
        core = tab.view.CoreWebView2
        tab.core = core
        from inapp_browser_download import wire
        wire(tab, core)
        settings = core.Settings
        settings.IsStatusBarEnabled = True
        settings.AreDevToolsEnabled = False
        settings.AreDefaultScriptDialogsEnabled = False
        # Never open an OS prompt or switch apps because of a background site.
        def dialog(_, args):
            tab.desk.dialog = True

        def permission(_, args):
            if not tab.desk.manual:
                from Microsoft.Web.WebView2.Core import CoreWebView2PermissionState
                args.State = CoreWebView2PermissionState.Deny
                tab.desk.dialog = True

        def cancel_external(_, args):
            if not tab.desk.manual:
                args.Cancel = True
                tab.desk.dialog = True

        core.PermissionRequested += permission

        if hasattr(core, "LaunchingExternalUriScheme"):
            core.LaunchingExternalUriScheme += cancel_external
        core.ScriptDialogOpening += dialog
        core.ProcessFailed += lambda *_: setattr(tab.desk, "interrupted", True)

        # Only the newest navigation may complete a wait: replacing a page
        # that is still loading finishes the old one as ConnectionAborted.
        def starting(sender, args):
            tab.loading = True
            if tab.awaiting_start and tab.expected_web and str(args.Uri or "").startswith(("data:", "about:")):
                return  # Ignore a provisional document, not the requested URL.
            tab.nav_id = int(args.NavigationId)
            tab.awaiting_start = False
            tab.nav_event.clear()
            tab.dom_event.clear()

        def completed(sender, args):
            if tab.awaiting_start or int(args.NavigationId) != tab.nav_id:
                return
            tab.loading = False
            tab.nav_ok = bool(args.IsSuccess)
            tab.nav_error = "" if args.IsSuccess else str(args.WebErrorStatus)
            tab.nav_event.set()
            tab.dom_event.set()
            self._keep_logins_soon()
            if (not tab.nav_ok and not tab.desk.stopped and tab.desk.owner == "local-user"
                    and not tab.desk.busy and self._node_suspect(tab.nav_error)):
                threading.Thread(target=self._user_failover, args=(tab, tab.nav_id), daemon=True).start()

        def dom_loaded(sender, args):
            if not tab.awaiting_start and int(args.NavigationId) == tab.nav_id:
                tab.dom_event.set()

        def source(sender, args):
            tab.url = str(core.Source or "")

        def title(sender, args):
            tab.title = str(core.DocumentTitle or "")
            if not tab.desk.stopped:
                self.desk.refresh()

        def new_window(sender, args):
            args.Handled = True
            uri = str(args.Uri or "")
            if not tab.desk.stopped and uri.startswith(("http://", "https://")):
                core.Navigate(uri)

        core.NavigationStarting += starting
        core.NavigationCompleted += completed
        core.DOMContentLoaded += dom_loaded
        core.SourceChanged += source
        core.DocumentTitleChanged += title
        core.NewWindowRequested += new_window

    def _navigate(self, tab: Tab, url: str) -> None:
        tab.expect_navigation(url)
        tab.core.Navigate(url)

    # ── node failover ──
    def _node_suspect(self, error: str) -> bool:
        return bool(self.args.proxy_port) and error in NETWORK_ERRORS

    def _failover(self, reason: str) -> Dict[str, Any]:
        reply = self.upcall("vpn.failover", {"reason": reason}, timeout=45)
        return reply if isinstance(reply, dict) else {}

    def _user_failover(self, tab: Tab, nav_id: int) -> None:
        reply = self._failover(f"网页打不开（{tab.nav_error}）")
        if reply.get("switched"):
            self._on_ui(lambda: not tab.desk.stopped and tab.nav_id == nav_id and not tab.desk.busy
                        and tab.core and tab.core.Reload(), wait=False)

    # ── 碧琪's visible pointer ──
    def _show_pointer(self, tab: Tab, x: Any, y: Any, phase: str, rect: Any = None, label: str = "") -> None:
        """Draw the pointer in the page without waiting for it."""
        try:
            fx, fy = float(x), float(y)
        except (TypeError, ValueError):
            return
        if fx != fx or fy != fy:  # NaN
            return
        box = None
        if isinstance(rect, dict):
            try:
                box = {k: float(rect[k]) for k in ("x", "y", "width", "height")}
            except (KeyError, TypeError, ValueError):
                box = None
        script = POINTER_JS.replace("window.__pinkiePtr(%s)", "window.__pinkiePtr(" + ",".join(
            json.dumps(v, ensure_ascii=False) for v in (round(fx, 1), round(fy, 1), phase, box, label)) + ")")

        def run():
            if tab.core is not None:
                tab.core.ExecuteScriptAsync(script)
        try:
            self._on_ui(run, wait=False)
        except Exception:  # noqa: BLE001
            pass

    def _pointer_feedback(self, tab: Tab, action: str, result: Dict[str, Any]) -> None:
        info = result.get("pointer") if isinstance(result.get("pointer"), dict) else None
        if info is None and result.get("x") is not None and action in ("click",):
            info = {"x": result.get("x"), "y": result.get("y")}
        if not info:
            return
        phase = {"click": "click", "type": "type", "select": "click"}.get(action, "move")
        label = {"type": "Pinkie 在输入", "select": "Pinkie 在选择"}.get(action, "")
        self._show_pointer(tab, info.get("x"), info.get("y"), phase, info.get("rect"), label)

    # ── logins ──
    # Many sites sign people in with a cookie that dies with the browser. The
    # person signed in once and expects to stay signed in, so those cookies get
    # a real expiry; everything else already lives in the profile folder.
    def _keep_logins_soon(self) -> None:
        if self.user_closed or self.login_timer:
            return
        self.login_timer = threading.Timer(4, self._keep_logins)
        self.login_timer.daemon = True
        self.login_timer.start()

    def _any_core(self):
        return next((tab.core for tab in self.desk.tabs.values() if tab.core is not None), None)

    def _keep_logins(self, *, final=False) -> None:
        # Both callers are worker threads. Never wait for this lock on the UI
        # thread: the pending read itself needs the UI thread to complete.
        with self.login_lock:
            if not final and self.user_closed:
                return
            if final and self.login_timer:
                self.login_timer.cancel()
            self.login_timer = None
            self._save_logins()

    def _save_logins(self) -> None:
        try:
            core = self._on_ui(self._any_core)
            if core is None:
                return
            def call(method, data):
                return self._await(self._on_ui(lambda: core.CallDevToolsProtocolMethodAsync(method, json.dumps(data))), 2)

            try:
                snapshot = call("Storage.getCookies", {})
            except Exception:
                # A background task can close its temporary tab during this read.
                # Only re-read through a surviving view of the same profile.
                replacement = self._on_ui(self._any_core)
                if replacement is None or replacement is core:
                    raise
                core = replacement
                snapshot = call("Storage.getCookies", {})
            fresh = lasting_cookies(json.loads(str(snapshot or "{}")).get("cookies") or [], time.time())
            if fresh:
                call("Storage.setCookies", {"cookies": fresh})
        except Exception as error:  # noqa: BLE001
            self.channel.send({"event": "error", "message": "登录记录没有保存：" + type(error).__name__})

    def _finish_browser(self) -> None:
        """Let the browser process end by itself: killing it loses the last half minute of cookies."""
        def close() -> int:
            panel = self.desk.panel
            core = self._any_core() or (panel.bar.CoreWebView2 if panel else None)
            pid = int(core.BrowserProcessId) if core is not None else 0
            for tab in self.desk.tabs.values():
                if tab.view is not None:
                    tab.view.Dispose()
            if panel:
                panel.bar.Dispose()
            return pid

        pid = self._on_ui(close)
        if pid:
            import ctypes

            kernel32 = ctypes.windll.kernel32
            kernel32.OpenProcess.restype = ctypes.c_void_p
            handle = kernel32.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
            if handle:
                kernel32.WaitForSingleObject(ctypes.c_void_p(handle), 4000)
                kernel32.CloseHandle(ctypes.c_void_p(handle))

    # ── manager channel ──
    def _read_loop(self) -> None:
        try:
            for message in self.channel.lines():
                if "upreply" in message:
                    slot = self.upcalls.get(message["upreply"])
                    if slot:
                        slot["reply"] = message
                        slot["event"].set()
                elif message.get("push") == "vpn":
                    self.vpn_state = message.get("state") or {}
                    if self.desk.panel:
                        self._on_ui(self.desk.panel.sync_nodes, wait=False)
                elif message.get("action") == "cancel":
                    target = str(message.get("requestId", ""))
                    self._on_ui(lambda: self.desk.cancel(target))
                    self.channel.send({"id": message.get("id"), "ok": True, "result": {"cancelled": True}})
                elif message.get("action") == "quit":
                    break
                elif "action" in message:
                    threading.Thread(target=self._handle, args=(message,), daemon=True).start()
        finally:
            self.user_closed = True
            try:
                self.desk.stop()
                self._keep_logins(final=True)
                self._finish_browser()
            except Exception:  # noqa: BLE001
                pass
            os._exit(0)

    def _handle(self, message: Dict[str, Any]) -> None:
        request_id = message.get("id")
        action = str(message.get("action", ""))
        timeout = min(30.0, max(1.0, float(message.get("timeoutMs") or 15000) / 1000))
        deadline = time.monotonic() + timeout
        if message.get("deskOwner") or action in ("deskShow", "deskHide"):
            reply = self.desk.handle(message, deadline)
        elif action == "status":
            # The manager only needs visibility for idle cleanup and proxy changes.
            # Unscoped requests must never enumerate another session's pages.
            visible = self._on_ui(lambda: bool(self.desk.panel and self.desk.panel.form.Visible))
            reply = {"id": request_id, "ok": True, "result": {
                "open": False, "tabs": 0, "url": "", "title": "", "deskOpen": visible,
                "proxied": bool(self.args.proxy_port)}}
        else:
            reply = {"id": request_id, "ok": False, "reason": "请通过当前会话的网页小窗操作。"}
        self.channel.send(reply)

    def _page(self, tab: Tab) -> Dict[str, Any]:
        return self._on_ui(lambda: {"url": "" if tab.url.startswith(("about:", "data:")) else tab.url, "title": tab.title})

    def _load_failed(self, tab: Tab, deadline: float) -> bool:
        """WebView2 shows its own error page and fires DOMContentLoaded for it
        before NavigationCompleted(IsSuccess=false), so "DOM ready" alone
        reported a dead page as opened.  Settle that here."""
        if tab.nav_event.is_set():
            return not tab.nav_ok
        if tab.nav_event.wait(0.3):
            return not tab.nav_ok
        try:
            href = json.loads(self._execute(tab, "location.href", min(deadline, time.monotonic() + 2)) or '""')
        except Exception:  # noqa: BLE001
            return False
        if str(href).startswith("chrome-error:"):
            tab.nav_event.wait(2)
            if tab.nav_ok or not tab.nav_error:
                tab.nav_error = tab.nav_error or "Unknown"
            return True
        return False

    def _execute(self, tab: Tab, script: str, deadline: float) -> str:
        task = self._on_ui(lambda: tab.core.ExecuteScriptAsync(script))
        return str(self._await(task, max(0.5, deadline - time.monotonic())) or "")

    def _run_control(self, tab: Tab, params: Dict[str, Any], deadline: float) -> Dict[str, Any]:
        return self.desk.control(tab, params, deadline)

    def _retrying(self, tab: Tab, params: Dict[str, Any], deadline: float, request_id: str = "") -> Dict[str, Any]:
        while True:
            if request_id and request_id in self.cancelled:
                raise RuntimeError("浏览器操作已取消；请重新观察页面确认已完成的部分。")
            value = self._run_control(tab, params, deadline)
            if value.get("reason") and value.get("retryable") and time.monotonic() + 0.1 < deadline:
                time.sleep(0.08)
                continue
            return value

    def _observe(self, tab: Tab, deadline: float) -> Dict[str, Any]:
        try:
            return self._run_control(tab, {"action": "snapshot", "compact": True}, min(deadline + 3, time.monotonic() + 5))
        except Exception:  # noqa: BLE001
            return {}

    def _dom(self, tab: Tab, action: str, body: Dict[str, Any], deadline: float) -> Dict[str, Any]:
        params = dict(body)
        params["action"] = action
        value = self._retrying(tab, params, deadline, str(body.get("id", "")))
        if value.get("reason"):
            raise RuntimeError(value["reason"])
        self._pointer_feedback(tab, action, value)
        return value

    def _wait(self, tab: Tab, body: Dict[str, Any], deadline: float) -> Dict[str, Any]:
        params = dict(body)
        params["action"] = "wait"
        while True:
            value = self._run_control(tab, params, deadline)
            if value.get("reason") and not value.get("retryable"):
                raise RuntimeError(value["reason"])
            if value.get("matched"):
                return {"matched": True}
            if time.monotonic() + 0.15 >= deadline:
                raise RuntimeError("等待的内容没有出现，请先观察页面。")
            time.sleep(0.12)

    def _cdp(self, tab: Tab, method: str, params: Dict[str, Any], deadline: float) -> Dict[str, Any]:
        payload = json.dumps(params)
        def issue():
            if tab.desk:
                tab.desk.check()
            return tab.core.CallDevToolsProtocolMethodAsync(method, payload)
        task = self._on_ui(issue)
        raw = self._await(task, max(0.5, deadline - time.monotonic()))
        return json.loads(str(raw)) if raw else {}

    def _mouse(self, tab: Tab, kind: str, x: float, y: float, deadline: float, button: str = "left", count: int = 1) -> None:
        params = {"type": kind, "x": float(x), "y": float(y), "button": button if kind != "mouseMoved" else "none",
                  "clickCount": count if kind != "mouseMoved" else 0}
        if kind == "mouseMoved" and button and button != "none":
            params["button"] = "none"
        self._cdp(tab, "Input.dispatchMouseEvent", params, deadline)

    def _pointer(self, tab: Tab, action: str, body: Dict[str, Any], deadline: float) -> Dict[str, Any]:
        operation = {"move": "move", "hover": "hover", "drag": "drag", "set_slider": "set_slider"}.get(action, "click")
        params = dict(body)
        identity = (tab.core, tab.nav_id, tab.desk)
        params.update({"action": "pointer-plan", "operation": operation})
        plan = self._retrying(tab, params, deadline, str(body.get("id", "")))
        if plan.get("reason"):
            raise RuntimeError(plan["reason"])
        x, y = plan["x"], plan["y"]
        button = str(body.get("button") or "left")
        rect = plan.get("rect")
        if action in ("move", "hover"):
            self._show_pointer(tab, x, y, "move", rect)
            self._mouse(tab, "mouseMoved", x, y, deadline)
            return {"moved": True, "x": x, "y": y, **({"ref": plan["ref"]} if plan.get("ref") else {})}
        if action == "click":
            count = max(1, min(3, int(body.get("clickCount") or 1)))
            self._show_pointer(tab, x, y, "click", rect, "右键" if button == "right" else ("双击" if count == 2 else ""))
            self._mouse(tab, "mouseMoved", x, y, deadline)
            for index in range(1, count + 1):
                self._mouse(tab, "mousePressed", x, y, deadline, button, index)
                self._mouse(tab, "mouseReleased", x, y, deadline, button, index)
            return {"clicked": True, "x": x, "y": y, "input": "native", **({"ref": plan["ref"]} if plan.get("ref") else {})}
        to = plan.get("to") or {}
        if "x" not in to:
            raise RuntimeError("拖拽终点无效。")
        from inapp_browser_gestures import drag
        drag(self, tab, body, plan, deadline, identity)
        if action == "set_slider":
            slider = plan.get("slider") or {}
            check = self._run_control(tab, {"action": "slider-value", "ref": plan.get("ref")}, deadline).get("slider") or {}
            if abs(float(check.get("value", 0)) - float(slider.get("target", 0))) > float(slider.get("tolerance", 0.5)):
                raise RuntimeError(f"滑杆停在 {check.get('value')}，没有到 {slider.get('target')}；请重新观察后再试。")
            return {"slider": check, "ref": plan.get("ref")}
        return {"dragged": True, "from": {"x": x, "y": y}, "to": {"x": to["x"], "y": to["y"]}}

    def _screenshot(self, tab: Tab, body: Dict[str, Any], deadline: float) -> Dict[str, Any]:
        full = bool(body.get("fullPage"))
        value = self._cdp(tab, "Page.captureScreenshot", {"format": "png", "captureBeyondViewport": full, "fromSurface": True}, deadline)
        data = base64.b64decode(value.get("data") or "")
        if not data:
            raise RuntimeError("浏览器截图失败，请稍后再试。")
        folder = self.state_dir / "desk-snapshots"
        folder.mkdir(parents=True, exist_ok=True)
        try:
            old = sorted(folder.glob("*.png"), key=lambda p: p.stat().st_mtime)
        except FileNotFoundError:  # A parallel analysis consumed its viewport.
            old = []
        for stale in old[:-40]:
            try:
                stale.unlink()
            except OSError:
                pass
        path = folder / (uuid.uuid4().hex + ".png")
        path.write_bytes(data)
        width, height = png_size(data)
        metrics = self._execute(tab, "JSON.stringify({width:innerWidth,height:innerHeight})", deadline)
        try:
            viewport = json.loads(json.loads(metrics)) if metrics else {}
        except (ValueError, TypeError):
            viewport = {}
        return {"path": str(path), "width": width, "height": height,
                "coordinateSpace": "document-image" if full else "viewport-css", "viewport": viewport, "message": "用 image 工具查看"}


if __name__ == "__main__":
    run()
