#!/usr/bin/env python3
"""碧琪本地语音服务：OpenAI 兼容的 /v1/audio/speech 接口。"""

import json
import os
import asyncio
import runpy
import sys
import tempfile
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = os.environ.get("PINKIE_TTS_HOST", "127.0.0.1")
# This file is also imported by the desktop host. Its command line can carry
# updater or profile-protection flags, which are not a TTS port argument.
cli_port = sys.argv[1] if __name__ == "__main__" and len(sys.argv) > 1 else "18888"
PORT = int(os.environ.get("PINKIE_TTS_PORT", cli_port))
ALLOWED_ORIGIN = os.environ.get("PINKIE_GATEWAY_ORIGIN", "http://127.0.0.1:18789")
DEFAULT_RATE = os.environ.get("PINKIE_TTS_RATE", "+10%")
DEFAULT_PITCH = os.environ.get("PINKIE_TTS_PITCH", "+8Hz")
DEFAULT_VOLUME = os.environ.get("PINKIE_TTS_VOLUME", "+0%")
# 拒掉的请求先读掉请求体再关连接（两段式见 services/http_drain.py）。
def _load_drain():
    here = Path(__file__).resolve()
    for path in (here.with_name('http_drain.py'), here.parents[1] / 'http_drain.py',
                 here.parents[1] / 'services' / 'http_drain.py', here.parents[2] / 'services' / 'http_drain.py'):
        if path.is_file():
            # runpy returns a copy; the functions keep looking names up in the original dict.
            loaded = runpy.run_path(str(path))
            return loaded['begin_drain'].__globals__
    raise RuntimeError('http_drain.py missing next to ' + str(here))


DRAIN = _load_drain()
DRAIN_LIMIT = DRAIN['DRAIN_LIMIT']
DRAIN_CAP = DRAIN['DRAIN_CAP']
DRAIN_SECONDS = DRAIN['DRAIN_SECONDS']
DRAIN_TOTAL_SECONDS = DRAIN['DRAIN_TOTAL_SECONDS']


def synthesize(voice, text, rate=DEFAULT_RATE, pitch=DEFAULT_PITCH, volume=DEFAULT_VOLUME):
    import edge_tts

    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as output:
        output_path = output.name
    try:
        asyncio.run(edge_tts.Communicate(text, voice, rate=rate, volume=volume, pitch=pitch).save(output_path))
        with open(output_path, "rb") as media:
            return media.read()
    finally:
        try:
            os.unlink(output_path)
        except OSError:
            pass


class Handler(BaseHTTPRequestHandler):
    def handle_one_request(self):
        DRAIN['reset'](self)
        try:
            super().handle_one_request()
        except ConnectionError:
            self.close_connection = True

    def send_error(self, code, message=None, explain=None):
        DRAIN['send_error'](self, code, message, explain)

    def discard_body(self):
        # ≤ 1 MiB：读完再回，连接可复用。更大、分块或长度非法：返回 False，
        # 响应写完后 finish_reply 再丢掉剩下的字节。
        return DRAIN['begin_drain'](self)

    def start_reply(self, code):
        self._drained = self.discard_body()
        self.send_response(code)
        if not self._drained:
            self.send_header("Connection", "close")
            self.close_connection = True

    def finish_reply(self):
        DRAIN['complete_drain'](self, getattr(self, '_drained', True))

    def cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_GET(self):
        if self.path != "/health":
            self.start_reply(404)
            self.end_headers()
            self.finish_reply()
            return
        payload = b'{"ok":true}'
        self.start_reply(200)
        self.cors_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
        self.finish_reply()

    def do_OPTIONS(self):
        self.start_reply(204)
        self.cors_headers()
        self.end_headers()
        self.finish_reply()

    def do_POST(self):
        if self.path != "/v1/audio/speech":
            self.start_reply(404)
            self.end_headers()
            self.finish_reply()
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 0:
                raise ValueError("Content-Length is invalid")
            self.body_read = True
            request = json.loads(self.rfile.read(size))
            text = str(request.get("input", "")).strip()
            if not text:
                raise ValueError("input is empty")
            audio = synthesize(
                str(request.get("voice", "zh-CN-XiaoyiNeural")),
                text,
                str(request.get("rate", DEFAULT_RATE)),
                str(request.get("pitch", DEFAULT_PITCH)),
                str(request.get("volume", DEFAULT_VOLUME)),
            )
            self.start_reply(200)
            self.cors_headers()
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(audio)))
            self.end_headers()
            self.wfile.write(audio)
            self.finish_reply()
        except Exception as error:
            payload = json.dumps({"error": str(error)}, ensure_ascii=False).encode("utf-8")
            self.start_reply(500)
            self.cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            self.finish_reply()

    def log_message(self, *_args):
        return


def serve(port=PORT, on_ready=None):
    server = ThreadingHTTPServer((HOST, int(port)), Handler)
    if on_ready:
        on_ready(server)
    print(f"pinkie edge-tts server listening on {HOST}:{server.server_port}", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    serve()
