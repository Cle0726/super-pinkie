"""Session-owned browser tasks. Only the WinForms panel may grant human control."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import uuid
from collections import deque
from pathlib import Path
from urllib.parse import urlsplit

LABELS = dict(download="下载", upload="上传", open="打开网页", back="后退", forward="前进", reload="刷新", show_file="预览文件",
              read="阅读", snapshot="观察", screenshot="截图", locate="定位", status="检查状态",
              click="点击", type="填写", select="选择", press="按键", scroll="滚动", wait="等待",
              move="移动", hover="悬停", drag="拖动", set_slider="滑杆", blank="新标签")
WRITES = {"download", "upload", "click", "type", "press", "select", "drag", "set_slider", "scroll", "move", "hover"}
READS = {"snapshot", "read", "locate", "screenshot"}
PAUSED = "此页已暂停，请在网页小窗点「继续」后重新观察。"
MANUAL = "本人正在操作此页，请等「交还」后重新观察。"


def shared_input_build(root):
    if not root:
        return False
    try:
        from release_guard import guarded_bundle
    except ImportError:
        from app.release_guard import guarded_bundle
    root = Path(root)
    if guarded_bundle(root):
        return False
    try:
        info = json.loads((root / "build-info.json").read_text(encoding="utf-8-sig"))
        # build-win.ps1 labels local C.le. builds "cle".
        return info.get("guard") is False and info.get("channel") in ("dev", "cle")
    except (OSError, ValueError, AttributeError):
        return False


class Chromium:
    """One shared Playwright context, with independent request IDs for each page."""
    def __init__(self, host):
        self.host = host
        self.lock = threading.Lock()
        self.process = None
        self.pending = {}

    def start(self):
        script = Path(self.host.args.control_js).with_name("BrowserChromium.mjs")
        entry = os.environ.get("PINKIE_OPENCLAW_ENTRY")
        node = os.environ.get("PINKIE_NODE_BIN")
        if not node or not entry or not script.is_file():
            raise RuntimeError("Chromium 组件不可用，请新建 WebView2 标签。")
        args = [node, str(script), str(Path(entry).parent.parent),
                str(self.host.state_dir / "chromium"), str(self.host.args.proxy_port)]
        self.process = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        threading.Thread(target=self.read, args=(self.process,), daemon=True).start()

    def read(self, process):
        try:
            for line in process.stdout:
                reply = json.loads(line)
                with self.lock:
                    slot = self.pending.get(reply.get("id"))
                    if slot:
                        slot[1].update(reply)
                        slot[0].set()
        finally:
            with self.lock:
                for event, _, child in self.pending.values():
                    if process is child:
                        event.set()

    def send(self, fields, wait=True, timeout=15):
        key = uuid.uuid4().hex
        event, reply = threading.Event(), {}
        with self.lock:
            if not self.process or self.process.poll() is not None:
                if fields["action"] not in ("open", "blank"):
                    raise RuntimeError("Chromium 标签已断开。")
                self.start()
            self.process.stdin.write((json.dumps({**fields, "id": key}) + "\n").encode())
            self.process.stdin.flush()
            if not wait:
                return
            self.pending[key] = (event, reply, self.process)
        try:
            if not event.wait(max(0, timeout)):
                self.signal(fields["tabId"], "abort")
                raise RuntimeError("Chromium 超时，未自动重发。")
        finally:
            with self.lock:
                self.pending.pop(key, None)
        if not reply.get("ok"):
            raise RuntimeError(reply.get("reason") or "Chromium 标签已断开，请先观察。")
        return reply["result"]

    def signal(self, key, action):
        try:
            self.send({"tabId": key, "action": action}, wait=False)
        except (OSError, RuntimeError):
            pass

    def stop(self):
        if self.process and self.process.poll() is None:
            self.process.stdin.close()
            try:
                self.process.wait(2)
            except subprocess.TimeoutExpired:
                self.process.kill()


class Task:
    def __init__(self, owner, engine, shared_input=False):
        self.shared_input = shared_input
        self.owner, self.engine = owner, engine
        self.busy = self.failed = self.restore = ""
        self.paused = self.manual = self.stopped = self.interrupted = self.dialog = False
        self.cancelled = threading.Event()
        self.history = deque(maxlen=60)
        self.state = "等待打开"

    @property
    def exclusive(self):
        return self.manual and not self.shared_input

    @property
    def blocked_reason(self):
        return MANUAL if self.exclusive else PAUSED if self.paused else ""

    def check(self):
        if self.stopped or self.cancelled.is_set() or self.blocked_reason:
            raise RuntimeError(self.blocked_reason or "操作已取消，请重新观察。")

    def record(self, label, url):
        self.state = label
        self.history.append(f"{time.strftime('%H:%M:%S')}    {label}    {urlsplit(url).hostname or ''}")


def info(tab):
    task = tab.desk
    return dict(tabId=tab.id, engine=task.engine, title=tab.title, url=task.failed or tab.url,
                background=True, paused=task.paused, manual=task.exclusive, busy=bool(task.busy),
                sharedInput=task.manual and task.shared_input,
                state=task.state, loadFailed=bool(task.failed), loading=tab.loading)


class BrowserDesk:
    def __init__(self, host, tab_class):
        self.host, self.Tab = host, tab_class
        self.shared_input = shared_input_build(getattr(sys, "_MEIPASS", None))
        self.tabs, self.active = {}, {}
        self.chromium = Chromium(host)
        self.panel = None

    def refresh(self):
        if self.panel:
            self.panel.refresh()

    def ensure_panel(self):
        if not self.panel:
            from inapp_browser_panel import DeskPanel
            self.panel = DeskPanel(self)
        return self.panel

    def open_personal(self, url):
        parsed = urlsplit(url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("请输入有效的 HTTP 或 HTTPS 网址。")
        panel = self.ensure_panel()
        tab = next((t for t in self.tabs.values() if t.desk.owner == "local-user" and t.url == url), None)
        if not tab:
            if len(self.tabs) >= 12:
                raise ValueError("已有 12 个网页，请先关闭不用的标签页。")
            tab = self.Tab(uuid.uuid4().hex, None)
            tab.desk = Task("local-user", "webview2")
            tab.url = url
            self.tabs[tab.id] = tab
            self.new_view(tab, url)
        if not panel.current() or not panel.current().desk.manual:
            panel.selected = tab.id
            panel.folded = False
            panel.clear_image()
        panel.show()

    def new_view(self, tab, initial_url=None):
        if tab.view is not None:
            tab.view.Dispose()
        tab.ready.clear()
        tab.core = None
        view = tab.view = self.host._new_view()
        view.Dock = self.host.WinForms.DockStyle.Fill
        view.Enabled = False
        self.panel.content.Controls.Add(view)
        view.Visible = False
        def ready(_, args):
            if tab.view is not view or tab.desk.stopped:
                return
            if args.IsSuccess:
                self.host._wire_tab(tab)
                if initial_url:
                    self.host._navigate(tab, initial_url)
            tab.ready.set()
        view.CoreWebView2InitializationCompleted += ready
        view.EnsureCoreWebView2Async(None)

    def cancel(self, request_id):
        for tab in self.tabs.values():
            if request_id and tab.desk.busy == request_id:
                tab.desk.cancelled.set()
                if tab.desk.engine == "chromium":
                    self.chromium.signal(tab.id, "cancel")
                elif tab.core and tab.loading:
                    tab.core.Stop()
                return True
        return False

    def set_manual(self, tab, enabled, closing=False):
        task = tab.desk
        task.manual = enabled
        self.pause(tab, task.paused if task.shared_input else enabled or closing)

    def pause(self, tab, pause):
        task = tab.desk
        task.paused = pause
        task.restore = ""
        if pause:
            self.cancel(task.busy)
        label = "本人接管" if task.exclusive else "共同操作" if task.manual else "已暂停" if pause else "已交还"
        task.record(label, tab.url)
        self.refresh()

    def remove(self, tab):
        task = tab.desk
        task.stopped = True
        self.cancel(task.busy)
        self.tabs.pop(tab.id, None)
        if self.active.get(task.owner) == tab.id:
            self.active[task.owner] = next((t.id for t in reversed(self.tabs.values()) if t.desk.owner == task.owner), "")
        if tab.view is not None:
            tab.view.Dispose()
        else:
            self.chromium.signal(tab.id, "close")
        self.refresh()

    def stop(self):
        self.chromium.stop()

    def begin(self, body):
        """Runs on STA. Resolve the owner and reserve the tab before any navigation."""
        op = body.get("action")
        if op in ("deskShow", "deskHide") and not body.get("deskOwner"):
            if op == "deskHide":
                if self.panel and self.panel.form.Visible:
                    self.panel.form.Close()
                return {"open": False}
            if body.get("url"):
                self.open_personal(body["url"])
            else:
                self.ensure_panel().show()
            return {"open": True, "count": len(self.tabs)}
        owner, key = body["deskOwner"], body.get("tabId")
        mine = [t for t in self.tabs.values() if t.desk.owner == owner]
        current = self.active.get(owner, "")
        tab = next((t for t in mine if t.id == (key or current)), None)
        command = body.get("op", "list") if op == "tab" else None
        if command == "list" or (op == "status" and not key):
            return {**(info(tab) if tab else {}), "tabs": list(map(info, mine)),
                    "activeTabId": current, "open": bool(tab)}
        if key and not tab:
            raise ValueError("当前会话没有这个标签页，请先 tab list。")
        if op == "status":
            return {**info(tab), "open": True}
        if command == "switch" and tab:
            self.active[owner] = tab.id
            return info(tab)
        if command == "new":
            tab = None
            op = body["action"] = "open" if body.get("url") else "blank"
        if tab and tab.desk.blocked_reason:
            return self.blocked(tab)
        if tab and tab.desk.busy:
            raise ValueError("这个网页还有操作正在进行。")
        if command == "close" or op == "close":
            if tab:
                self.remove(tab)
            return {"open": False}
        if op not in LABELS:
            raise ValueError("后台网页不支持此操作。")
        if op in ("open", "blank", "show_file"):
            if op == "open":
                url = urlsplit(body.get("url", ""))
                if url.scheme not in ("http", "https") or not url.hostname or url.username or url.password:
                    raise ValueError("只允许普通 HTTP 或 HTTPS 网页。")
            engine = body.get("engine") or "auto"
            if engine == "auto":
                engine = tab.desk.engine if tab else "webview2"
            if op == "show_file":
                engine = "webview2"
            if engine not in ("webview2", "chromium"):
                raise ValueError("未知浏览器引擎。")
            if not tab or tab.desk.engine != engine:
                if key or len(self.tabs) >= 12:
                    raise ValueError("不能切换指定标签的内核，或已打开 12 个后台网页。")
                self.ensure_panel()
                tab = self.Tab(uuid.uuid4().hex, None)
                tab.desk = Task(owner, engine, self.shared_input)
                if engine == "webview2":
                    self.new_view(tab)
                self.tabs[tab.id] = tab
                self.active[owner] = tab.id
        if not tab:
            raise ValueError("请先打开本会话的标签页。")
        task = tab.desk
        if task.failed and op == "reload":
            body.update(action="open", url=task.failed)
        elif task.failed and op not in ("open", "show_file"):
            raise ValueError("上次页面加载失败，请 reload 或 open。")
        task.cancelled.clear()
        task.dialog = False
        task.busy = body["id"]
        task.state = "正在" + LABELS[op]
        if op not in READS:
            task.restore = ""
        self.refresh()
        return tab

    @staticmethod
    def blocked(tab):
        task = tab.desk
        return dict(ok=False, reason=task.blocked_reason,
                    result=dict(tabId=tab.id, manual=task.exclusive, paused=task.paused))

    def handle(self, message, deadline):
        fields = {k: v for k, v in message.items() if k not in ("token", "deskMode", "operation", "event", "js")}
        fields.update(focus=False, deskGuard=True)
        reply = {"id": fields.get("id"), "ok": False}
        try:
            tab = self.host._on_ui(lambda: self.begin(fields))
            if isinstance(tab, dict):
                if tab.get("ok") is False:
                    return {**reply, **tab}
                return {**reply, "ok": True, "result": tab}
        except Exception as error:
            return {**reply, "reason": str(error)}
        task = tab.desk
        fields.pop("deskOwner")
        fields["tabId"] = tab.id
        action = fields["action"]
        def run(body):
            task.check()
            if task.engine == "chromium":
                return self.chromium.send(body, timeout=deadline-time.monotonic())
            return self.native(tab, body, deadline)
        try:
            try:
                if task.interrupted:
                    if action not in ("open", "show_file"):
                        raise RuntimeError("网页进程已断开，请重新打开。")
                    self.host._on_ui(lambda: self.new_view(tab))
                result = run(fields)
            except RuntimeError as error:
                if not (action in READS and task.restore and "断开" in str(error)):
                    raise
                task.check()
                if task.interrupted:
                    self.host._on_ui(lambda: self.new_view(tab))
                run(dict(fields, action="open", url=task.restore))
                result = run(fields)
            task.check()
            if task.dialog:
                raise RuntimeError("网页要求本人确认，请接管。")
            reply.update(ok=True, result=result)
        except Exception as error:
            reply.update(reason=str(error), mayHaveExecuted=action in WRITES)

        def finish():
            task.busy = ""
            if task.blocked_reason:
                reply.update(self.blocked(tab))
            elif task.cancelled.is_set() or task.stopped:
                reply.pop("result", None)
                reply.update(ok=False, reason="操作已停止，请重新观察。")
            if action == "open":
                task.failed = "" if reply["ok"] else fields["url"]
                if reply["ok"]:
                    task.restore = fields["url"]
            if reply["ok"]:
                task.interrupted = False
                if action == "show_file":
                    task.failed = ""
                data = reply["result"]
                if task.engine == "chromium":
                    tab.url, tab.title = data.get("url", tab.url), data.get("title", tab.title)
                task.record(LABELS[action] + "完成", tab.url)
                meta = info(tab)
                if action == "download":
                    meta["taskState"] = meta.pop("state")
                data.update(meta)
            else:
                if task.failed:
                    reply["result"] = info(tab)
                task.record("需要接管" if "接管" in reply["reason"] else LABELS[action] + "未完成", tab.url)
            self.refresh()
        self.host._on_ui(finish)
        return reply

    def control(self, tab, params, deadline):
        # Page scripts cannot replace the guard or the reference table.
        cdp = lambda method, data: self.host._cdp(tab, method, data, deadline)
        frame = cdp("Page.getFrameTree", {})["frameTree"]["frame"]["id"]
        world = cdp("Page.createIsolatedWorld", {"frameId": frame, "worldName": "pinkie-desk"})
        script = self.host.control_js + "\n;globalThis.__pinkieBrowserControl.run(" + json.dumps(
            dict(params, deskGuard=True)) + ")"
        result = cdp("Runtime.evaluate", {"expression": script, "contextId": world["executionContextId"],
                                          "returnByValue": True})
        value = result.get("result", {}).get("value")
        if not isinstance(value, dict):
            raise RuntimeError("网页已变化，请重新观察。")
        return value

    def with_surface(self, tab, operation):
        # A hidden WebView2 suspends its compositor. Temporarily give this
        # exact view a transparent, non-activating surface, never the desktop.
        host = self.host
        def attach():
            import ctypes
            tab.desk.check()
            if tab.view.Visible:
                return None
            w = host.WinForms
            surface = w.Form()
            surface.FormBorderStyle = getattr(w.FormBorderStyle, "None")
            surface.ShowInTaskbar = False
            surface.StartPosition = w.FormStartPosition.Manual
            surface.Opacity = 0
            surface.SetBounds(-20000, -20000, tab.view.Width, tab.view.Height)
            hwnd = ctypes.c_void_p(surface.Handle.ToInt64())
            user = ctypes.windll.user32
            style = user.GetWindowLongW(hwnd, -20)
            user.SetWindowLongW(hwnd, -20, style | 0x08000000 | 0x80)
            surface.Controls.Add(tab.view)
            tab.view.Visible = True
            # Form.Show() asks Windows to activate even with WS_EX_NOACTIVATE.
            user.ShowWindow(hwnd, 4)  # SW_SHOWNOACTIVATE
            return surface
        surface = host._on_ui(attach)
        try:
            return operation()
        finally:
            if surface is not None:
                def detach():
                    if not tab.desk.stopped:
                        self.panel.content.Controls.Add(tab.view)
                        self.panel.refresh()
                    surface.Dispose()
                host._on_ui(detach)

    def native(self, tab, body, deadline):
        host, task, action = self.host, tab.desk, body["action"]
        if not tab.ready.wait(max(0, deadline-time.monotonic())) or not tab.core:
            raise RuntimeError("WebView2 未能初始化。")
        task.check()
        if action == "blank":
            return {"open": True}
        if action in ("open", "show_file", "back", "forward", "reload"):
            url = body.get("url")
            if action == "show_file":
                from inapp_browser_host import safe_home_file
                url = safe_home_file(body.get("path", "")).as_uri()
            def navigate():
                task.check()
                if action in ("open", "show_file"):
                    host._navigate(tab, url)
                else:
                    if (action == "back" and not tab.core.CanGoBack) or (action == "forward" and not tab.core.CanGoForward):
                        raise RuntimeError("没有可以前进或后退的网页。")
                    tab.expect_navigation()
                    {"back": tab.core.GoBack, "forward": tab.core.GoForward, "reload": tab.core.Reload}[action]()
            host._on_ui(navigate)
            event = tab.nav_event if body.get("waitUntil") == "load" else tab.dom_event
            while not event.wait(.08):
                task.check()
                if time.monotonic() >= deadline:
                    raise RuntimeError("网页加载失败，等待超时。")
            if host._load_failed(tab, deadline):
                raise RuntimeError("网页加载失败：" + tab.nav_error)
            result = {"open": True, "page": host._page(tab)}
        elif action == "download":
            from inapp_browser_download import download
            return self.with_surface(tab, lambda: download(host, tab, body, deadline))
        elif action == "upload":
            from inapp_browser_upload import upload
            return self.with_surface(tab, lambda: upload(host, tab, body, deadline))
        elif action == "screenshot":
            return self.with_surface(tab, lambda: host._screenshot(tab, body, deadline))
        elif action == "wait":
            if any(body.get(k) for k in ("ref", "selector", "name", "role", "text")):
                return host._wait(tab, body, deadline)
            ms = min(15000, max(0, int(body.get("ms") or 0)))
            task.cancelled.wait(ms / 1000)
            task.check()
            return {"waitedMs": ms}
        elif body.get("independentInput"):
            from inapp_browser_gestures import independent
            result = self.with_surface(tab, lambda: independent(host, tab, body, deadline))
        elif action in ("move", "hover", "drag", "set_slider") or (action == "click" and (
                body.get("input") == "native" or any(k in body for k in ("x", "button", "clickCount")))):
            result = self.with_surface(tab, lambda: host._pointer(tab, action, body, deadline))
        else:
            result = host._dom(tab, action, body, deadline)
        if action not in READS and body.get("observe") is not False:
            if action in WRITES:
                time.sleep(.08)
            result["observation"] = host._observe(tab, deadline)
        return result
