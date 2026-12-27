"""Opt in with PINKIE_TEST_WIN_DESK=1. Uses a fresh host, no app or real gateway."""
import ctypes
import http.server
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch


class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html;charset=utf-8")
        self.end_headers()
        if self.path.startswith("/draft"):
            self.wfile.write("""<!doctype html><title>演示草稿</title>
              <input aria-label="标题"><input aria-label="地点"><output></output>
              <style>body{background:#1c6893}</style><script>
              let focusCount=0, edits=0;
              document.addEventListener('focusin',()=>focusCount++);
              document.addEventListener('input',()=>{
                const fields=document.querySelectorAll('input');
                if(!edits)fields[1].replaceWith(fields[1].cloneNode());
                document.querySelector('output').textContent='edits='+(++edits)+' focus='+focusCount;
              });</script>""".encode())
            return
        self.wfile.write(("""<!doctype html><title>示例</title><input aria-label="关键词">
        <button onclick="document.querySelector('output').textContent='找到'+document.querySelector('input').value">查找</button>
        <output></output><style>body{background:#1c6893}</style>""" +
            ("" if self.path.startswith("/search") else "<button>支付</button>")).encode())

    def log_message(self, *args):
        pass


@unittest.skipUnless(os.name == "nt" and os.getenv("PINKIE_TEST_WIN_DESK"), "requires WebView2 desktop")
class Live(unittest.TestCase):
    def test_single_floating_entry(self):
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
                self.assertEqual(manager.open_url()["result"], {"open": True, "count": 0})
                original = manager.host_process
                self.assertEqual(manager.request({"action": "status"})["result"]["tabs"], 0)
                self.assertFalse(manager.request({"action": "status"})["result"]["open"])
                self.assertFalse(manager.request({"action": "deskHide"})["result"]["open"])
                url = f"http://127.0.0.1:{server.server_port}/search"
                self.assertTrue(manager.request({"action": "tab", "op": "new", "deskOwner": "session", "url": url})["ok"])
                self.assertEqual(manager.open_url()["result"]["count"], 1)
                self.assertEqual(manager.open_url(url)["result"]["count"], 2)
                self.assertFalse(manager.request({"action": "deskHide"})["result"]["open"])
                self.assertEqual(manager.open_url()["result"], {"open": True, "count": 2})
                self.assertIs(manager.host_process, original)
                self.assertFalse(manager.request({"action": "status"})["result"]["open"])
                tabs = manager.request({"action": "tab", "op": "list", "deskOwner": "session"})["result"]["tabs"]
                self.assertEqual(len(tabs), 1)
            finally:
                manager.shutdown()
                server.shutdown()
                server.server_close()

    def test_background(self):
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
        from inapp_browser import BrowserManager
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, patch.dict(os.environ, {
            "USERPROFILE": tmp, "HOME": tmp, "OPENCLAW_STATE_DIR": tmp, "PINKIE_STATE_ROOT": tmp,
        }):
            manager = BrowserManager(Path(tmp), log=print)
            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Page)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            start = time.monotonic()
            stop = threading.Event()
            activated = []
            def monitor():
                # Never read window titles or user keystrokes. Detect even a transient
                # activation of our host while it types, clicks or renders screenshots.
                user = ctypes.windll.user32
                user.GetForegroundWindow.restype = ctypes.c_void_p
                while not stop.wait(.005):
                    pid = ctypes.c_ulong()
                    handle = ctypes.c_void_p(user.GetForegroundWindow())
                    user.GetWindowThreadProcessId(handle, ctypes.byref(pid))
                    if manager.host_process and pid.value == manager.host_process.pid:
                        activated.append((pid.value, round(time.monotonic() - start, 3)))
                        return
            try:
                manager.start()
                threading.Thread(target=monitor, daemon=True).start()
                result = subprocess.run(["node", "--input-type=module", "-e", r"""
import assert from 'node:assert/strict';
import {AppBrowserServers, createAppBrowserTool} from './services/mode-architecture/app-browser.mjs';
const servers = new AppBrowserServers({memoryFile:''});
const tool = key => createAppBrowserTool({sessionKey:'agent:main:'+key}, {servers});
const a = tool('first'), b = tool('other');
const act = async (params, t=a) => (await t.execute('test',params)).details;
const url = 'http://127.0.0.1:'+process.argv[1]+'/';
const pages = [{url}];
const {createBrowserShot}=await import('./services/mode-architecture/official-service.mjs');
const draftUrl=url+'draft';
const tab=await act({action:'fast',template:'links',url:draftUrl});
const tabId=tab.pages[0].tabId;
const spec={action:'fast',template:'draft',url:draftUrl,tabId,
  fields:[{name:'标题',value:'会议'},{name:'地点',value:'西湖'}]};
const draft=await act(spec);
assert.ok(draft.ok && draft.pages[0].written===2,JSON.stringify(draft));
assert.equal((await act(spec)).pages[0].written,0);
assert.match((await act({action:'snapshot',tabId})).text,/edits=2 focus=0/);
const shotPage=createBrowserShot();
assert.equal(await shotPage({session:'agent:main:other',tabId}),null);
const raw=await shotPage({session:'agent:main:first',tabId});
assert.equal(Buffer.from(raw,'base64').subarray(1,4).toString(),'PNG');
assert.equal((await act({action:'close',tabId})).ok,true);
console.log('verified WebView2 guarded draft, two fields, repeat skipped, zero focus events and exact session screenshot');
if(process.env.PINKIE_OPENCLAW_ENTRY) pages.push({url,engine:'chromium'});
const searches = await Promise.all([0,1].map(i=>act({action:'fast',template:'search',url:url+'search'+i,
  query:'中文'+i,expect:'找到中文'+i})));
for(const [i,s] of searches.entries()){
  assert.ok(s.ok && s.pages[0].page.text.includes('找到中文'+i), JSON.stringify(s));
}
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
  if(page.engine==='webview2'){
    const mouse=await act({action:'batch',tabId,steps:[{action:'type',name:'关键词',text:'第二次'},
      {action:'click',input:'native',name:'查找'},{action:'wait',text:'找到第二次'}]});
    assert.ok(mouse.ok,JSON.stringify(mouse));
  }
  const pay = await act({action:'click',name:'支付',tabId});
  assert.equal(pay.nextAction,'wait-for-handoff',JSON.stringify(pay));
  const shot = await act({action:'screenshot',tabId});
  assert.ok(shot.ok && shot.width>100,JSON.stringify(shot));
  assert.equal((await act({action:'close',tabId})).ok,true);
}
await servers.dispose();
""", str(server.server_port)], timeout=85)
                self.assertEqual(result.returncode, 0)
                self.assertEqual(activated, [], "background browser stole focus")
                from PIL import Image
                screenshots = list((manager.folder / "desk-snapshots").glob("*.png"))
                self.assertGreaterEqual(len(screenshots), 1)
                for path in screenshots:
                    with Image.open(path) as png:
                        self.assertEqual(png.convert("RGB").getpixel((30, png.height-30)), (28,104,147))
                self.assertFalse(manager.request({"action": "status"})["result"]["open"])
            finally:
                stop.set()
                manager.shutdown()
                server.shutdown()
                server.server_close()
                log = manager.folder / "host.log"
                if log.is_file():
                    print(log.read_text(encoding="utf8", errors="replace")[-2000:])


if __name__ == "__main__":
    unittest.main()
