"""Tests for BrowserManager idle host reaping (frees background WebView2 RAM)."""

from __future__ import annotations

import json
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path

from app import inapp_browser


class _FakeProcess:
    def __init__(self, pid: int = 51515):
        self.pid = pid
        self._code = None
        self.killed = False

    def poll(self):
        return self._code

    def finish(self, code: int = 0):
        self._code = code

    def wait(self, timeout=None):
        deadline = time.monotonic() + (timeout or 1.0)
        while self._code is None and time.monotonic() < deadline:
            time.sleep(0.01)
        if self._code is None:
            raise inapp_browser.subprocess.TimeoutExpired("host", timeout)
        return self._code

    def kill(self):
        self.killed = True
        self._code = -9


def _attach_fake_host(manager: inapp_browser.BrowserManager, *, open_flag: bool = False, desk_open: bool = False):
    """Connect a fake host socket pair to manager._host_session and capture received messages."""
    server_sock, client_sock = socket.socketpair()
    proc = _FakeProcess()
    received = []
    stop_reader = threading.Event()

    def host_loop():
        reader = client_sock.makefile("r", encoding="utf-8", newline="\n")
        try:
            for raw in reader:
                if stop_reader.is_set():
                    break
                line = raw.strip()
                if not line:
                    continue
                msg = json.loads(line)
                received.append(msg)
                if msg.get("action") == "status":
                    reply = {"id": msg["id"], "ok": True, "result": {"open": open_flag, "deskOpen": desk_open}}
                    client_sock.sendall((json.dumps(reply) + "\n").encode("utf-8"))
                elif msg.get("action") == "quit":
                    proc.finish(0)
                    break
        except OSError:
            pass
        finally:
            try:
                reader.close()
                client_sock.close()
            except OSError:
                pass

    manager.host_process = proc
    reader = server_sock.makefile("r", encoding="utf-8", newline="\n")
    session_thread = threading.Thread(target=manager._host_session, args=(server_sock, reader), daemon=True)
    host_thread = threading.Thread(target=host_loop, daemon=True)
    session_thread.start()
    host_thread.start()
    client_sock.sendall((json.dumps({"event": "ready"}) + "\n").encode("utf-8"))
    assert manager.host_ready.wait(2.0), "fake host did not become ready"

    def cleanup():
        stop_reader.set()
        proc.finish(0)
        try:
            server_sock.close()
        except OSError:
            pass
        try:
            client_sock.close()
        except OSError:
            pass

    return proc, received, cleanup


class InAppBrowserIdleReapTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="pinkie-browser-idle-")
        self.root = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def test_hidden_and_idle_host_receives_quit_and_clears_state(self):
        manager = inapp_browser.BrowserManager(self.root, idle_timeout=60.0, idle_check_interval=0)
        proc, received, cleanup = _attach_fake_host(manager, open_flag=False, desk_open=False)
        self.addCleanup(cleanup)
        manager.last_activity = time.monotonic() - 120.0
        reaped = manager.reap_idle_host()
        self.assertTrue(reaped)
        actions = [m["action"] for m in received if "action" in m]
        self.assertEqual(actions, ["status", "quit"])
        self.assertFalse(proc.killed)
        self.assertIsNone(manager.host_process)
        self.assertFalse(manager.host_running())

    def test_visible_main_window_is_never_reaped(self):
        manager = inapp_browser.BrowserManager(self.root, idle_timeout=60.0, idle_check_interval=0)
        _proc, received, cleanup = _attach_fake_host(manager, open_flag=True, desk_open=False)
        self.addCleanup(cleanup)
        manager.last_activity = time.monotonic() - 120.0
        self.assertFalse(manager.reap_idle_host())
        self.assertEqual([m["action"] for m in received if "action" in m], ["status"])
        self.assertTrue(manager.host_running())

    def test_visible_desk_window_is_never_reaped(self):
        manager = inapp_browser.BrowserManager(self.root, idle_timeout=60.0, idle_check_interval=0)
        _proc, received, cleanup = _attach_fake_host(manager, open_flag=False, desk_open=True)
        self.addCleanup(cleanup)
        manager.last_activity = time.monotonic() - 120.0
        self.assertFalse(manager.reap_idle_host())
        self.assertEqual([m["action"] for m in received if "action" in m], ["status"])
        self.assertTrue(manager.host_running())

    def test_active_pending_request_prevents_reap(self):
        manager = inapp_browser.BrowserManager(self.root, idle_timeout=60.0, idle_check_interval=0)
        _proc, received, cleanup = _attach_fake_host(manager, open_flag=False, desk_open=False)
        self.addCleanup(cleanup)
        manager.last_activity = time.monotonic() - 120.0
        manager.pending["in-flight"] = {"event": threading.Event(), "reply": None}
        try:
            self.assertFalse(manager.reap_idle_host())
            self.assertEqual([m["action"] for m in received if "action" in m], [])
            self.assertTrue(manager.host_running())
        finally:
            manager.pending.pop("in-flight", None)

    def test_recent_activity_defers_reap(self):
        manager = inapp_browser.BrowserManager(self.root, idle_timeout=60.0, idle_check_interval=0)
        _proc, received, cleanup = _attach_fake_host(manager, open_flag=False, desk_open=False)
        self.addCleanup(cleanup)
        manager.last_activity = time.monotonic() - 10.0
        self.assertFalse(manager.reap_idle_host())
        self.assertEqual([m["action"] for m in received if "action" in m], [])
        self.assertTrue(manager.host_running())

    def test_passive_status_and_tab_list_polls_do_not_prevent_idle_reap(self):
        manager = inapp_browser.BrowserManager(self.root, idle_timeout=60.0, idle_check_interval=0)
        _proc, received, cleanup = _attach_fake_host(manager, open_flag=False, desk_open=False)
        self.addCleanup(cleanup)
        stale = time.monotonic() - 120.0
        manager.last_activity = stale
        reply = manager.request({"action": "status"}, launch=False)
        self.assertTrue(reply.get("ok"))
        self.assertEqual(manager.last_activity, stale)
        self.assertTrue(manager.reap_idle_host())
        self.assertFalse(manager.host_running())


if __name__ == "__main__":
    unittest.main()
