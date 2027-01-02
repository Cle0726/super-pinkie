"""Single-window 50/50 companion split pane hosted directly inside the main WinForms Form.

Mirrors macOS LauncherWorkspace.swift: hosts a second WebView2 side-by-side
inside the primary window (equal left/right halves with a 1 px inner overlap,
shared CoreWebView2Environment, unified outer rounded HWND corners, DWM glass,
and synchronized PageZoom) instead of opening a detached floating popup window.
"""

from __future__ import annotations

import json
import os
import sys
import threading

if "_PINKIE_DESKTOP_PART" not in globals():
    try:
        from windows_bridge_scripts import COMPANION_INIT_SCRIPT
    except ImportError:  # imported as app.windows_workspace_split (tests)
        from app.windows_bridge_scripts import COMPANION_INIT_SCRIPT
    try:
        from windows_elevated import (
            SPLIT_WINDOW_MIN_SIZE,
            split_pane_bounds,
            split_window_bounds,
        )
    except ImportError:  # imported as app.windows_workspace_split (tests)
        from app.windows_elevated import (
            SPLIT_WINDOW_MIN_SIZE,
            split_pane_bounds,
            split_window_bounds,
        )

    def _desktop():
        module = sys.modules.get("app.windows_desktop") or sys.modules.get("windows_desktop")
        if module is not None:
            return module
        try:
            import windows_desktop as module
        except ImportError:  # imported as app.windows_workspace_split (tests)
            from app import windows_desktop as module
        return module

    def append_log(*args, **kwargs):
        return _desktop().append_log(*args, **kwargs)


def _primary_webview(window):
    """Locate pywebview's primary WinForms WebView2 control on a window."""
    native = getattr(window, "native", None)
    if native is None:
        return None
    view = getattr(native, "webview", None)
    if view is not None:
        return view
    browser = getattr(native, "browser", None)
    return getattr(browser, "webview", None)


def _on_ui_thread(native, fn, wait=True):
    """Run ``fn`` on the WinForms STA thread that owns ``native``."""
    if not getattr(native, "InvokeRequired", False):
        return fn()
    try:
        from System import Action as _action
    except ImportError:
        _action = lambda callback: callback  # noqa: E731 - unit test mocks off Windows

    box = {}

    def call():
        try:
            box["value"] = fn()
        except Exception as error:
            box["error"] = error

    if not wait:
        begin = getattr(native, "BeginInvoke", None) or native.Invoke
        begin(_action(call))
        return None
    native.Invoke(_action(call))
    if "error" in box:
        raise box["error"]
    return box.get("value")


def _window_dpi_scale(native):
    """Return physical-to-logical DPI ratio for ``native`` (1.0 when unknown)."""
    if os.name != "nt":
        return 1.0
    try:
        import ctypes

        handle = native.Handle
        hwnd = int(handle.ToInt64()) if hasattr(handle, "ToInt64") else int(handle)
        user = ctypes.WinDLL("user32", use_last_error=True)
        user.GetDpiForWindow.argtypes = [ctypes.c_void_p]
        user.GetDpiForWindow.restype = ctypes.c_uint32
        return (user.GetDpiForWindow(hwnd) or 96) / 96
    except Exception:
        return 1.0


class _EmbeddedWorkspacePane:
    """Right-hand 50/50 split WebView2 hosted directly inside the main WinForms Form."""

    def __init__(self, window, bridge, initial_url):
        self._window = window
        self._bridge = bridge
        self._pending_url = initial_url
        self._native = getattr(window, "native", None)
        self._primary = _primary_webview(window)
        self._container = None
        self._view = None
        self._core = None
        self._disposed = False
        self._retries = 0
        self._prev_dock = None
        self._prev_min_size = None
        self._resize_handler = None
        self._init_handler = None
        self._nav_handler = None
        self._msg_handler = None
        self._zoom_key_handler = None

    def mount(self):
        if self._native is None or self._primary is None:
            raise RuntimeError("primary WebView2 control is not ready")
        _on_ui_thread(self._native, self._mount_ui, wait=True)

    def _mount_ui(self):
        from Microsoft.Web.WebView2.WinForms import WebView2
        from System.Drawing import Color, Size
        from System.Windows.Forms import DockStyle, FormWindowState, Screen

        native = self._native
        primary = self._primary
        container = getattr(primary, "Parent", None) or native
        self._container = container
        self._prev_dock = getattr(primary, "Dock", DockStyle.Fill)
        prev_min = getattr(native, "MinimumSize", None)
        if prev_min is not None:
            self._prev_min_size = (int(prev_min.Width), int(prev_min.Height))

        # Expand normal windows to at least Mac's split minimum (1180x650 logical px),
        # clamped strictly to the current monitor's working area.
        dpi_scale = _window_dpi_scale(native)
        scaled_min = (round(SPLIT_WINDOW_MIN_SIZE[0] * dpi_scale), round(SPLIT_WINDOW_MIN_SIZE[1] * dpi_scale))
        try:
            area = Screen.FromControl(native).WorkingArea
            work = (int(area.Left), int(area.Top), int(area.Width), int(area.Height))
        except Exception:
            work = (0, 0, max(int(native.Width), scaled_min[0]), max(int(native.Height), scaled_min[1]))
        current = (int(native.Left), int(native.Top), int(native.Width), int(native.Height))
        target_bounds, effective_min = split_window_bounds(current, work, scaled_min)
        native.MinimumSize = Size(effective_min[0], effective_min[1])
        if getattr(native, "WindowState", FormWindowState.Normal) == FormWindowState.Normal and target_bounds != current:
            native.SetBounds(*target_bounds)

        dock_none = getattr(DockStyle, "None")
        view = WebView2()
        try:
            view.DefaultBackgroundColor = Color.Transparent
        except Exception:
            pass
        view.Dock = dock_none
        view.Visible = True
        zoom = float(getattr(self._window, "_pinkie_zoom", 1.0))
        try:
            view.ZoomFactor = zoom
        except Exception:
            pass
        self._view = view
        self._window._pinkie_companion_view = view

        suspend = getattr(container, "SuspendLayout", None)
        resume = getattr(container, "ResumeLayout", None)
        if callable(suspend):
            suspend()
        try:
            primary.Dock = dock_none
            container.Controls.Add(view)
            self._relayout_ui()
            if hasattr(view, "BringToFront"):
                view.BringToFront()
        finally:
            if callable(resume):
                resume(True)

        self._resize_handler = lambda *_: self._relayout_ui()
        container.Resize += self._resize_handler

        page_zoom = getattr(self._window, "_pinkie_page_zoom", None)
        if page_zoom is not None and hasattr(view, "KeyDown"):
            self._zoom_key_handler = page_zoom.key
            view.KeyDown += self._zoom_key_handler

        self._init_handler = self._on_initialized
        view.CoreWebView2InitializationCompleted += self._init_handler
        env = getattr(getattr(primary, "CoreWebView2", None), "Environment", None)
        view.EnsureCoreWebView2Async(env)

    def _relayout_ui(self):
        if self._disposed or self._view is None or self._primary is None or self._container is None:
            return
        from System.Drawing import Rectangle

        client = self._container.ClientSize
        left_rect, right_rect = split_pane_bounds(int(client.Width), int(client.Height))
        self._primary.Bounds = Rectangle(*left_rect)
        self._view.Bounds = Rectangle(*right_rect)

    def _on_initialized(self, sender, args):
        if self._disposed or self._view is None:
            return
        if not bool(getattr(args, "IsSuccess", True)):
            append_log("launcher", "workspace split WebView2 initialization failed")
            return
        core = self._view.CoreWebView2
        self._core = core
        self._configure_core_settings(core)
        zoom = float(getattr(self._window, "_pinkie_zoom", 1.0))
        try:
            if abs(float(self._view.ZoomFactor) - zoom) > 0.004:
                self._view.ZoomFactor = zoom
        except Exception:
            pass

        self._msg_handler = self._on_web_message
        self._nav_handler = self._on_navigation_completed
        core.WebMessageReceived += self._msg_handler
        core.NavigationCompleted += self._nav_handler

        def navigate():
            if self._disposed or self._core is None:
                return
            url = self._pending_url
            if url:
                self._core.Navigate(url)

        try:
            task = core.AddScriptToExecuteOnDocumentCreatedAsync(COMPANION_INIT_SCRIPT)
            awaiter = task.GetAwaiter() if hasattr(task, "GetAwaiter") else None
            if awaiter is not None and hasattr(awaiter, "OnCompleted"):
                try:
                    from System import Action as _action
                except ImportError:
                    _action = lambda callback: callback  # noqa: E731
                awaiter.OnCompleted(_action(navigate))
            else:
                navigate()
        except Exception as error:
            append_log("launcher", f"companion init script registration skipped: {error}")
            navigate()

    def _configure_core_settings(self, core):
        settings = getattr(core, "Settings", None)
        if settings is None:
            return
        primary_settings = getattr(getattr(self._primary, "CoreWebView2", None), "Settings", None)
        try:
            settings.IsStatusBarEnabled = False
        except Exception:
            pass
        if primary_settings is not None:
            for attr in ("AreDevToolsEnabled", "AreDefaultContextMenusEnabled", "IsZoomControlEnabled"):
                try:
                    setattr(settings, attr, getattr(primary_settings, attr))
                except Exception:
                    pass

    def _on_navigation_completed(self, sender, args):
        if self._disposed or self._core is None:
            return
        if not bool(getattr(args, "IsSuccess", True)):
            status = str(getattr(args, "WebErrorStatus", "unknown"))
            append_log("launcher", f"workspace split navigation failed ({status})")
            if self._retries < 2 and self._pending_url:
                self._retries += 1
                url = self._pending_url

                def retry():
                    if not self._disposed:
                        self.load_url(url)

                timer = threading.Timer(0.6, retry)
                timer.daemon = True
                timer.start()
            return
        self._retries = 0
        try:
            self._core.ExecuteScriptAsync(self._bridge._companion_page_script())
        except Exception as error:
            append_log("launcher", f"companion bridge injection skipped: {error}")
        zoom = float(getattr(self._window, "_pinkie_zoom", 1.0))
        try:
            if self._view is not None and abs(float(self._view.ZoomFactor) - zoom) > 0.004:
                self._view.ZoomFactor = zoom
        except Exception:
            pass

    def _on_web_message(self, sender, args):
        if self._disposed:
            return
        raw = None
        try:
            if hasattr(args, "TryGetWebMessageAsString"):
                raw = args.TryGetWebMessageAsString()
        except Exception:
            raw = None
        if raw is None:
            raw = getattr(args, "WebMessageAsJson", None)
        if not raw:
            return
        try:
            message = json.loads(str(raw))
        except (TypeError, ValueError):
            return
        if not isinstance(message, dict) or message.get("__pinkieCompanionRpc") is not True:
            return
        threading.Thread(
            target=self._dispatch_rpc,
            args=(message,),
            name="pinkie-dock-rpc",
            daemon=True,
        ).start()

    def _dispatch_rpc(self, message):
        rpc_id = message.get("id")
        method = str(message.get("method") or "")
        args = message.get("args")
        if not isinstance(args, list):
            args = []
        try:
            result = self._bridge._invoke_companion_rpc(method, args)
            reply = (
                "window.__pinkieCompanionRpcReply?.("
                + json.dumps(rpc_id)
                + ",true,"
                + json.dumps(result, ensure_ascii=False, default=str)
                + ",null)"
            )
        except Exception as error:
            append_log("launcher", f"companion bridge {method} failed: {error}")
            reply = (
                "window.__pinkieCompanionRpcReply?.("
                + json.dumps(rpc_id)
                + ",false,null,"
                + json.dumps(str(error), ensure_ascii=False)
                + ")"
            )
        if not self._disposed:
            self.evaluate_js(reply)

    def load_url(self, url):
        self._pending_url = url
        if self._disposed or self._native is None:
            return

        def nav():
            if not self._disposed and self._core is not None:
                self._core.Navigate(url)

        _on_ui_thread(self._native, nav, wait=False)

    def show(self):
        if self._disposed or self._native is None:
            return

        def reveal():
            if self._disposed or self._view is None:
                return
            self._relayout_ui()
            self._view.Visible = True
            if hasattr(self._view, "Focus"):
                self._view.Focus()

        _on_ui_thread(self._native, reveal, wait=False)

    def evaluate_js(self, script):
        if self._disposed or self._native is None or not script:
            return

        def run():
            if not self._disposed and self._core is not None:
                self._core.ExecuteScriptAsync(script)

        try:
            _on_ui_thread(self._native, run, wait=False)
        except Exception:
            pass

    def destroy(self):
        if self._disposed:
            return
        self._disposed = True
        if self._native is None or getattr(self._native, "IsDisposed", False):
            return
        try:
            _on_ui_thread(self._native, self._destroy_ui, wait=True)
        except Exception as error:
            append_log("launcher", f"workspace split teardown failed: {error}")

    def _destroy_ui(self):
        try:
            from System.Drawing import Rectangle, Size
            from System.Windows.Forms import DockStyle
        except ImportError:
            Rectangle = Size = DockStyle = None

        if getattr(self._window, "_pinkie_companion_view", None) is self._view:
            self._window._pinkie_companion_view = None

        container = self._container
        if container is not None and self._resize_handler is not None:
            try:
                container.Resize -= self._resize_handler
            except Exception:
                pass
            self._resize_handler = None

        view = self._view
        self._view = None
        core = self._core
        self._core = None

        if core is not None:
            if self._nav_handler is not None:
                try:
                    core.NavigationCompleted -= self._nav_handler
                except Exception:
                    pass
                self._nav_handler = None
            if self._msg_handler is not None:
                try:
                    core.WebMessageReceived -= self._msg_handler
                except Exception:
                    pass
                self._msg_handler = None

        if view is not None:
            if self._init_handler is not None:
                try:
                    view.CoreWebView2InitializationCompleted -= self._init_handler
                except Exception:
                    pass
                self._init_handler = None
            if self._zoom_key_handler is not None:
                try:
                    view.KeyDown -= self._zoom_key_handler
                except Exception:
                    pass
                self._zoom_key_handler = None

        if container is not None:
            suspend = getattr(container, "SuspendLayout", None)
            resume = getattr(container, "ResumeLayout", None)
            if callable(suspend):
                suspend()
            try:
                if view is not None:
                    try:
                        container.Controls.Remove(view)
                    except Exception:
                        pass
                if self._primary is not None:
                    if self._prev_dock is not None:
                        self._primary.Dock = self._prev_dock
                    elif DockStyle is not None:
                        self._primary.Dock = DockStyle.Fill
                    if Rectangle is not None and hasattr(container, "ClientSize"):
                        client = container.ClientSize
                        self._primary.Bounds = Rectangle(0, 0, int(client.Width), int(client.Height))
            finally:
                if callable(resume):
                    resume(True)

        if self._prev_min_size is not None and Size is not None:
            try:
                self._native.MinimumSize = Size(self._prev_min_size[0], self._prev_min_size[1])
            except Exception:
                pass
            self._prev_min_size = None

        if view is not None:
            try:
                view.Dispose()
            except Exception:
                pass

        if self._primary is not None and hasattr(self._primary, "Focus"):
            try:
                self._primary.Focus()
            except Exception:
                pass
