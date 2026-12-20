"""Opt in with PINKIE_TEST_WIN_DESK=1. Uses a fresh host, no app or real gateway."""
import http.server
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch


class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html;charset=utf-8")
        self.end_headers()
        self.wfile.write("""<!doctype html><title>示例</title><input aria-label="关键词">
        <button onclick="document.querySelector('output').textContent='找到'+document.querySelector('input').value">查找</button>
        <button onclick="document.title='oops'">支付</button><output></output>""".encode())

    def log_message(self, *args):
        pass


@unittest.skipUnless(os.name == "nt" and os.getenv("PINKIE_TEST_WIN_DESK"), "requires WebView2 desktop")
class Live(unittest.TestCase):
    def test_background(self):
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
        from inapp_browser import BrowserManager
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, patch.dict(os.environ, {
            "USERPROFILE": tmp, "HOME": tmp, "OPENCLAW_STATE_DIR": tmp, "PINKIE_STATE_ROOT": tmp,
        }):
            manager = BrowserManager(Path(tmp), log=print)
            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Page)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                manager.start()
                result = subprocess.run(["node", "--input-type=module", "-e", r"""
import assert from 'node:assert/strict';
import {AppBrowserServers, createAppBrowserTool} from './services/mode-architecture/app-browser.mjs';
const servers = new AppBrowserServers({memoryFile:''});
const tool = key => createAppBrowserTool({sessionKey:'agent:main:'+key}, {servers});
const a = tool('first'), b = tool('other');
const act = async (params, t=a) => (await t.execute('test',params)).details;
const url = 'http://127.0.0.1:'+process.argv[1]+'/';
const pages = [{url}];
if(process.env.PINKIE_OPENCLAW_ENTRY) pages.push({url,engine:'chromium'});
const first = await act({action:'fast',pages});
console.log(JSON.stringify(first));
for(const page of first.pages) {
  const tabId = page.tabId;
  assert.ok(tabId && page.ok);
  assert.equal((await act({action:'read',tabId},b)).ok,false);
  const step = await act({action:'batch',tabId,steps:[
    {action:'type',name:'关键词',text:'中文'},
    {action:'click',name:'查找'},{action:'wait',text:'找到中文'}
  ]});
  assert.ok(step.ok,JSON.stringify(step));
  const pay = await act({action:'click',name:'支付',tabId});
  assert.equal(pay.nextAction,'wait-for-handoff',JSON.stringify(pay));
  const shot = await act({action:'screenshot',tabId});
  assert.ok(shot.ok && shot.width>100,JSON.stringify(shot));
  assert.equal((await act({action:'close',tabId})).ok,true);
}
await servers.dispose();
""", str(server.server_port)], timeout=85)
                self.assertEqual(result.returncode, 0)
                self.assertFalse(manager.request({"action": "status"})["result"]["open"])
            finally:
                manager.shutdown()
                server.shutdown()
                server.server_close()
                log = manager.folder / "host.log"
                if log.is_file():
                    print(log.read_text(encoding="utf8", errors="replace")[-2000:])


if __name__ == "__main__":
    unittest.main()
