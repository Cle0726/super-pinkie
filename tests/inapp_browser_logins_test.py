"""Sites that sign people in with a browser-lifetime cookie keep them signed in (12-23)."""
import sys
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, call

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
from inapp_browser_host import BrowserApp, LOGIN_KEEP_SECONDS, lasting_cookies  # noqa: E402


class LastingCookiesTest(unittest.TestCase):
    def test_only_browser_lifetime_cookies_are_rewritten(self):
        kept = lasting_cookies([
            {"name": "sid", "value": "a", "domain": ".site.com", "path": "/", "session": True, "httpOnly": True, "secure": True, "size": 4, "expires": -1},
            {"name": "remember", "value": "b", "domain": ".site.com", "path": "/", "session": False, "expires": 9e9},
        ], 1000)
        self.assertEqual(kept, [{"name": "sid", "value": "a", "domain": ".site.com", "path": "/", "secure": True, "httpOnly": True,
                                 "expires": 1000 + LOGIN_KEEP_SECONDS}])

    def test_a_cookie_bound_to_one_host_stays_bound_to_it(self):
        kept = lasting_cookies([{"name": "__Host-s", "value": "a", "domain": "chatgpt.com", "path": "/", "session": True, "secure": True}], 0)
        self.assertNotIn("domain", kept[0])
        self.assertEqual(kept[0]["url"], "https://chatgpt.com/")


class BackgroundLoginReadTest(unittest.TestCase):
    def setUp(self):
        self.app = BrowserApp.__new__(BrowserApp)
        self.app.channel = Mock()
        self.app.user_closed = False
        self.app.login_timer = None
        self.app.login_lock = threading.Lock()
        self.app._on_ui = lambda fn: fn()
        self.app._await = lambda task, timeout: task()
        self.first, self.other = Mock(), Mock()
        self.app._any_core = Mock(side_effect=[self.first, self.other])

    def test_quit_cancels_the_timer_and_rejects_its_late_callback(self):
        self.app.login_timer = timer = Mock()
        self.app.user_closed = True
        self.app._save_logins = Mock()
        self.app._keep_logins(final=True)
        timer.cancel.assert_called_once()
        self.app._keep_logins_soon()
        self.assertIsNone(self.app.login_timer)
        self.app._keep_logins()
        self.app._save_logins.assert_called_once()

    def test_shutdown_cannot_dispose_views_during_a_scheduled_save(self):
        entered, release, finished = threading.Event(), threading.Event(), threading.Event()
        def save():
            entered.set()
            release.wait(2)
        self.app._save_logins = save
        worker = threading.Thread(target=self.app._keep_logins)
        worker.start()
        self.assertTrue(entered.wait(2))
        self.app.user_closed = True
        self.app._save_logins = finished.set
        final = threading.Thread(target=self.app._keep_logins, kwargs={"final": True})
        final.start()
        try:
            self.assertFalse(finished.wait(.05))
        finally:
            release.set()
            worker.join(2)
            final.join(2)
        self.assertTrue(finished.is_set())

    def test_closed_tab_can_only_repeat_the_read_on_a_surviving_view(self):
        self.first.CallDevToolsProtocolMethodAsync.return_value.side_effect = TimeoutError
        self.other.CallDevToolsProtocolMethodAsync.return_value.return_value = '{"cookies":[]}'
        self.app._keep_logins()
        for core in [self.first, self.other]:
            core.CallDevToolsProtocolMethodAsync.assert_called_once_with("Storage.getCookies", "{}")
        self.app.channel.send.assert_not_called()

    def test_same_or_missing_view_does_not_hide_a_failed_read(self):
        for replacement in [self.first, None]:
            with self.subTest(replacement=replacement):
                self.app._any_core = Mock(side_effect=[self.first, replacement])
                self.first.CallDevToolsProtocolMethodAsync.reset_mock()
                self.first.CallDevToolsProtocolMethodAsync.side_effect = RuntimeError
                self.app.channel.send.reset_mock()
                self.app._keep_logins()
                self.first.CallDevToolsProtocolMethodAsync.assert_called_once()
                self.app.channel.send.assert_called_once()

    def test_uncertain_write_is_never_repeated(self):
        cookies = '{"cookies":[{"name":"sid","value":"test","domain":".example.invalid","session":true}]}'
        self.first.CallDevToolsProtocolMethodAsync.side_effect = [lambda: cookies, TimeoutError]
        self.app._keep_logins()
        calls = self.first.CallDevToolsProtocolMethodAsync.call_args_list
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0], call("Storage.getCookies", "{}"))
        self.assertEqual(calls[1].args[0], "Storage.setCookies")
        self.app._any_core.assert_called_once()
        self.other.CallDevToolsProtocolMethodAsync.assert_not_called()
        self.app.channel.send.assert_called_once()


if __name__ == "__main__":
    unittest.main()
