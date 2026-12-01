"""本地代理在提前回 4xx/5xx（以及带请求体的 /health、OPTIONS）时也要先把请求体处理完。

≤1 MiB：读完再回，连接可复用。超过 1 MiB、分块或 Content-Length 非法：先把带
Connection: close 的响应写出去并 flush，再丢掉剩下的字节。不读就关，Windows
回环上是 WinError 10053/10054；Linux 上用 TCP 状态区分 FIN（CLOSE_WAIT）和 RST（CLOSE）。
"""
import importlib.util
import json
import os
from pathlib import Path
import socket
import struct
import sys
import threading
import time
import unittest


ROOT = Path(__file__).resolve().parents[1]
LINUX = sys.platform.startswith('linux')
TCP_CLOSE = 7
TCP_CLOSE_WAIT = 8
BODY = b'x' * (256 * 1024)
BIG = b'x' * (2 * 1024 * 1024)


def load_proxy(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    module = importlib.util.module_from_spec(spec)
    saved_argv = sys.argv
    saved = {name: os.environ.get(name) for name in ('UR_MODEL_RESCUE', 'PINKIE_RELAY_NO_LISTEN')}
    sys.argv = [rel]
    os.environ['UR_MODEL_RESCUE'] = '0'
    # Importing mm-retry-proxy.py listens on its port. Tests only need the class.
    os.environ['PINKIE_RELAY_NO_LISTEN'] = '1'
    try:
        spec.loader.exec_module(module)
    finally:
        sys.argv = saved_argv
        for name, value in saved.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value
    return module


def tcp_state(sock):
    return struct.unpack('B', sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_INFO, 1))[0]


class ProxyDrainHarness(unittest.TestCase):
    module = None
    handler_name = ''

    def setUp(self):
        handler = getattr(self.module, self.handler_name)
        self.server = self.module.ThreadingHTTPServer(('127.0.0.1', 0), handler)
        self.closed = threading.Event()
        close_request = self.server.shutdown_request

        def shutdown_request(request):
            close_request(request)
            self.closed.set()

        self.server.shutdown_request = shutdown_request
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_port
        self.host = '127.0.0.1:' + str(self.port)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def read_response(self, sock):
        buf = b''
        while b'\r\n\r\n' not in buf:
            chunk = sock.recv(65536)
            if not chunk:
                break
            buf += chunk
        head, _, rest = buf.partition(b'\r\n\r\n')
        length = 0
        for line in head.split(b'\r\n')[1:]:
            if line.lower().startswith(b'content-length:'):
                length = int(line.split(b':', 1)[1].strip())
                break
        while len(rest) < length:
            chunk = sock.recv(65536)
            if not chunk:
                break
            rest += chunk
        closing = b'connection: close' in head.lower()
        return head + b'\r\n\r\n' + rest[:length], closing

    def exchange(self, method, path, body=b'', length=None, extra=''):
        declared = str(len(body)) if length is None else length
        request = (method + ' ' + path + ' HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Length: ' +
                   declared + extra + '\r\n\r\n').encode() + body
        self.closed.clear()
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(8)
        received, reset = b'', False
        try:
            sock.sendall(request)
            received, closing = self.read_response(sock)
            if closing:
                try:
                    while sock.recv(65536):
                        pass
                except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
                    reset = True
                else:
                    self.assertTrue(self.closed.wait(8), '服务端没有关连接')
                    if LINUX:
                        deadline = time.monotonic() + .3
                        while tcp_state(sock) != TCP_CLOSE and time.monotonic() < deadline:
                            time.sleep(.01)
                        state = tcp_state(sock)
                        self.assertIn(state, (TCP_CLOSE, TCP_CLOSE_WAIT))
                        reset = state == TCP_CLOSE
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            reset = True
        finally:
            sock.close()
        return received, reset


def cases(module, handler_name):
    class _Cases(ProxyDrainHarness):
        pass

    _Cases.module = module
    _Cases.handler_name = handler_name
    _Cases.__name__ = handler_name + 'DrainTests'

    def test_small_health_post_reuses_the_connection(self):
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(5)
        try:
            sock.sendall(('POST /health HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Length: ' +
                          str(len(BODY)) + '\r\n\r\n').encode() + BODY)
            first, closing = self.read_response(sock)
            self.assertFalse(closing, first[:160])
            self.assertTrue(first.startswith(b'HTTP/1.1 200 '), first[:80])
            self.assertTrue(json.loads(first.split(b'\r\n\r\n', 1)[1])['ok'])
            sock.sendall(('GET /health HTTP/1.1\r\nHost: ' + self.host + '\r\n\r\n').encode())
            second, _closing = self.read_response(sock)
            self.assertTrue(second.startswith(b'HTTP/1.1 200 '), second[:80])
            self.assertTrue(json.loads(second.split(b'\r\n\r\n', 1)[1])['ok'])
        finally:
            sock.close()

    def test_large_health_post_arrives_then_closes(self):
        response, reset = self.exchange('POST', '/health', BIG)
        self.assertFalse(reset, '连接被 RST')
        head, _, payload = response.partition(b'\r\n\r\n')
        self.assertTrue(head.startswith(b'HTTP/1.1 200 '), head[:80])
        self.assertIn(b'connection: close', head.lower())
        self.assertTrue(json.loads(payload)['ok'])

    def test_illegal_length_400_arrives_with_a_following_body(self):
        response, reset = self.exchange('POST', '/v1/chat/completions', BIG, length='nope')
        self.assertFalse(reset, '连接被 RST')
        head, _, payload = response.partition(b'\r\n\r\n')
        self.assertTrue(head.startswith(b'HTTP/1.1 400 '), head[:80])
        self.assertIn(b'connection: close', head.lower())
        self.assertIn('Content-Length', json.loads(payload)['error']['message'])

    def test_options_with_a_small_body_stays_open(self):
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(5)
        try:
            sock.sendall(('OPTIONS /v1/chat/completions HTTP/1.1\r\nHost: ' + self.host +
                          '\r\nContent-Length: ' + str(len(BODY)) + '\r\n\r\n').encode() + BODY)
            first, closing = self.read_response(sock)
            self.assertFalse(closing, first[:160])
            self.assertTrue(first.startswith(b'HTTP/1.1 204 '), first[:80])
            sock.sendall(('GET /health HTTP/1.1\r\nHost: ' + self.host + '\r\n\r\n').encode())
            second, _closing = self.read_response(sock)
            self.assertTrue(json.loads(second.split(b'\r\n\r\n', 1)[1])['ok'])
        finally:
            sock.close()

    def test_stalled_over_limit_health_returns_before_the_idle_timeout(self):
        declared = (1 << 20) + (4 * 1024 * 1024)
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(8)
        self.closed.clear()
        try:
            started = time.monotonic()
            sock.sendall(('POST /health HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Length: ' +
                          str(declared) + '\r\n\r\n').encode() + (b'x' * 1024))
            response, closing = self.read_response(sock)
            self.assertLess(time.monotonic() - started, 1.0)
            self.assertTrue(closing)
            self.assertTrue(json.loads(response.split(b'\r\n\r\n', 1)[1])['ok'])
            self.assertTrue(self.closed.wait(5), '空闲超时后代理还没结束')
            self.assertLess(time.monotonic() - started, 30)
        finally:
            sock.close()

    for name, func in list(locals().items()):
        if name.startswith('test_'):
            setattr(_Cases, name, func)
    return _Cases


MM = load_proxy('mm_retry_proxy_drain', 'proxy/mm-retry-proxy.py')
UR = load_proxy('ur_rewrite_proxy_drain', 'proxy/ur-rewrite-proxy.py')
RetryProxyDrainTests = cases(MM, 'RetryProxyHandler')
UrRewriteProxyDrainTests = cases(UR, 'UrRewriteProxyHandler')


if __name__ == '__main__':
    unittest.main()
