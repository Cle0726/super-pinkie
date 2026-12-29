"""Only run on the isolated Windows runner. All payloads and profiles are ephemeral."""
import hashlib
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from unittest.mock import patch
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "app"))
received = []
payload = """
<meta charset=utf-8>
<title>Pinkie File Window Fixture</title>
<input type=file id=plain aria-label="普通">
<input type=file hidden id=hidden>
<button id=choose onclick="document.querySelector('#popup').click()">添加附件</button>
<input type=file hidden id=popup>
<div id=zone style="width:250px;height:95px;background:#ddd" ondragover="event.preventDefault()">拖到这里</div>
<input type=file multiple id=multi>
<input type=file id=limited accept=".txt,image/*">
<input type=file id=large>
<input type=file id=folder webkitdirectory multiple>
<input type=file id=cover>
<input type=file id=gallery multiple>
<input type=email aria-label="收件人" value="student@example.org">
<button id=send onclick="this.textContent='已发送'">发送</button>
<input type=file id=stale><input type=file id=slow><progress hidden max="100" value="35"></progress>
<button onclick="document.querySelector('progress').hidden=true;document.querySelector('output').innerText='已取消'">取消上传</button>
<button id=expired onclick="document.querySelector('output').innerText='登录已过期'">模拟过期</button>
<button id=conflict onclick="document.querySelector('output').innerText='文件已存在'">模拟冲突</button>
<button id=offline onclick="document.querySelector('output').innerText='网络错误'">模拟断网</button>
<button id=extra onclick="const n=document.createElement('span');n.dataset.filename='previous.txt';n.textContent='previous.txt';document.body.append(n)">原附件</button>
<button id=resume onclick="document.querySelector('output').innerText='已上传'">恢复</button>
<iframe src="/frame"></iframe>
<output role=status></output>
<a id=direct href="/get" download>下载</a>
<a id=newpage href="/get" target="_blank">新标签下载</a>
<button id=bybutton onclick="document.querySelector('#direct').click()">下载附件</button>
<a id=blob download="blob.txt">blob</a>
<a id=inline download="receipt.txt" href="data:text/plain;base64,c2FtcGxl">inline receipt</a>
<a id=data download="sample.exe" href="data:text/plain;base64,c2FtcGxl">data</a>
<script>document.querySelector('#blob').href=URL.createObjectURL(new Blob(['sample']));</script>
"""
script = """
<script>
async function receive(e){
 e.preventDefault();
 if(e.target.id==='stale')return;
 const status=document.querySelector('output');
 status.innerText='正在上传';
 if(e.target.id==='slow'){document.querySelector('progress').hidden=false;return;}
 for(const file of e.dataTransfer?.files||e.target.files){
   const response=await fetch('/upload/'+encodeURIComponent(file.name),{method:'POST',body:file});
   if(!response.ok)throw Error('failed');
 }
 status.innerText='已上传';
}
document.addEventListener('change',receive);
document.addEventListener('drop',receive);
</script>
"""


class Site(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == "/get":
            self.send_response(200)
            self.send_header("Content-Disposition", 'attachment; filename="sample.txt"')
            self.send_header("Content-Type", "application/octet-stream")
            self.end_headers()
            self.wfile.write(b"sample")
            return
        if self.path == "/results":
            body = json.dumps(received)
        elif self.path == "/frame":
            body = '<input type=file id=framed><output></output>' + script
        else:
            body = payload + script
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(body.encode())

    def do_POST(self):
        length = int(self.headers["Content-Length"])
        digest = hashlib.sha256()
        left = length
        while left:
            block = self.rfile.read(min(1024*1024, left))
            if not block:
                raise IOError("incomplete")
            digest.update(block)
            left -= len(block)
        received.append([unquote(self.path.split("/")[-1]), length, digest.hexdigest()])
        self.send_response(200)
        self.end_headers()


def main():
    assert os.environ.get("GITHUB_ACTIONS") == "true" and sys.platform == "win32"
    from inapp_browser import BrowserManager
    profile = {k:os.environ.get(k) for k in ("USERPROFILE","HOME")}
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp, patch.dict(os.environ, {
            "USERPROFILE": tmp, "HOME": tmp, "OPENCLAW_STATE_DIR": tmp, "PINKIE_STATE_ROOT": tmp}):
        manager = BrowserManager(Path(tmp), log=lambda *_: None)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            manager.start()
            site = "http://127.0.0.1:" + str(server.server_port)
            engines = subprocess.run(["node", "tools/file-upload/engines.mjs", site, tmp], timeout=300)
            from desktop import desktop
            # Edge and Windows shell components require the runner's real known folders.
            # The browser profile, fixtures and every destination are still under tmp.
            for key, value in profile.items():
                if value is not None:
                    os.environ[key] = value
                else:
                    os.environ.pop(key,None)
            desktop(site,Path(tmp).resolve(),received)
            engines.check_returncode()
        finally:
            manager.shutdown()
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
