"""Sites that sign people in with a browser-lifetime cookie keep them signed in (12-23)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
from inapp_browser_host import LOGIN_KEEP_SECONDS, lasting_cookies  # noqa: E402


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


if __name__ == "__main__":
    unittest.main()
