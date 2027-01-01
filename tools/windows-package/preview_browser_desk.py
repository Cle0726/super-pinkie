"""Run just the Windows browser preview with disposable data and two offline tabs."""
import http.server
import os
from pathlib import Path
import sys
import tempfile
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'app'))
from inapp_browser import BrowserManager


PAGE = """<!doctype html><html lang="zh"><meta charset="utf-8"><title>城市图书馆 · 开放时间</title>
<style>
body{font:18px/1.6 'Microsoft YaHei UI',sans-serif;color:#214044;background:#f7f8f5;margin:0}
nav,main{max-width:940px;width:87%;margin:auto}
nav{display:flex;align-items:center;height:82px;gap:36px;font-size:16px}
nav strong{margin-right:auto;font-size:21px}
header{background:#164849;color:white;overflow:hidden;padding:48px 0 40px}
header main{position:relative}h1{font-size:46px;margin:9px 0 16px}
small{color:#abdad2;letter-spacing:3px;font:600 14px system-ui}
p{margin:0;color:#cee6df}
svg{position:absolute;right:0;top:-27px;width:38%;height:220px}
section{background:white;padding:4px 32px 24px;border-radius:18px;margin-top:32px;border:1px solid #e1e6e3}
div{display:flex;justify-content:space-between;border-top:1px solid #dde6e1;padding:15px 0}
button{background:#e5f4eb;color:#16594e;border:0;border-radius:30px;font:600 16px 'Microsoft YaHei UI';padding:10px 23px;float:right;cursor:pointer}
</style>
<nav><strong>城市图书馆</strong> 馆藏检索　 到馆指南　 读者服务</nav>
<header><main><small>VISITOR GUIDE</small><h1>开放时间</h1><p>中心馆 · 读者服务</p>
<svg viewBox="0 0 340 220"><circle cx="238" cy="98" r="91" fill="#e6be80"/>
<path d="M0 210V95L128 35L256 95V210Z" fill="#edf2df"/><path d="M16 99H240M0 200H254" stroke="#719a8e" stroke-width="9"/>
<path stroke="#30605d" stroke-width="20" stroke-dasharray="18 12" d="M23 120H233M23 149H233M23 178H233"/>
<path fill="#71ac92" d="M200 220Q286 90 333 130L346 220Z"/></svg></main></header>
<main><section><h2><button onclick="this.textContent='已收藏 ✓'">收藏时间表</button>本周安排</h2>
<div>周二至周五 <b>09:00 – 20:00</b></div>
<div>周六、周日 <b>09:00 – 18:00</b></div>
<div>周一 <b>闭馆整理</b></div></section>
<p style="color:#748688;margin-top:20px;font-size:15px">仅供本地预览 · 示例内容不代表真实场馆信息</p></main></html>"""


class Sample(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html;charset=utf-8")
        self.end_headers()
        html = PAGE
        if self.path.startswith("/art"):
            html = html.replace("城市图书馆", "城市美术馆").replace("馆藏检索", "展览预约").replace(
                "#164849", "#633c57").replace("20:00", "17:30").replace("18:00", "17:00")
        self.wfile.write(html.encode())

    def log_message(self, *args):
        pass


def preview():
    with tempfile.TemporaryDirectory(prefix="pinkie-desk-", ignore_cleanup_errors=True) as tmp:
        os.environ.update(HOME=tmp, USERPROFILE=tmp, OPENCLAW_STATE_DIR=tmp, PINKIE_STATE_ROOT=tmp)
        manager = BrowserManager(Path(tmp))
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Sample)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            manager.start()
            for name in ("library", "art"):
                reply = manager.request(dict(action="tab", op="new", deskOwner="preview",
                                             url=f"http://127.0.0.1:{server.server_port}/{name}"))
                if not reply.get("ok"):
                    raise RuntimeError(reply)
            print(manager.request(dict(action="deskShow")), flush=True)
            print("Host:", manager.host_process.pid, flush=True)
            # The preview has no main chat, so hiding it also ends the temporary process.
            import ctypes
            visible = ctypes.windll.user32.IsWindowVisible
            visible.argtypes = (ctypes.c_void_p,)
            title = "Pinkie Browser · http://127.0.0.1:" + str(server.server_port)
            for _ in range(3600):
                if not manager.host_running():
                    break
                if not any(visible(ctypes.windll.user32.FindWindowW(None, title+"/"+name)) for name in ("art","library")):
                    break
                time.sleep(.5)
        finally:
            manager.shutdown()
            server.shutdown()
            server.server_close()
            log = manager.folder / "host.log"
            if log.is_file():
                print(log.read_text(encoding="utf8", errors="replace")[-2000:])


if __name__ == "__main__":
    preview()
