import importlib.util
import json
import os
from pathlib import Path
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[1]


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


PARTY = load('party_server_reject_drain', 'services/party/server.py')
TTS = load('tts_server_reject_drain', 'services/tts/edge_tts_server.py')
# 比服务端读请求头时顺手进缓冲区的 8 KiB 大得多，又不超过 DRAIN_LIMIT：
# 不读请求体就关连接时，服务端内核里一定还压着没读的字节，关的那一下就是 RST 而不是 FIN。
BODY_SIZE = 256 * 1024
LINUX = sys.platform.startswith('linux')
TCP_CLOSE = 7  # include/net/tcp_states.h：收到 RST 之后
TCP_CLOSE_WAIT = 8  # 只收到 FIN，正常收尾


def tcp_state(sock):
    return struct.unpack('B', sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_INFO, 1))[0]


class DrainHarness(unittest.TestCase):
    """拒掉的请求要先读掉请求体再关：否则服务端内核回 RST，Windows 上连 4xx 回复都收不到（WinError 10053/10054）。

    同 tests/roundtable_reject_drain_test.py（#204）：Linux 收到 RST 时已经读到的回复不会丢，光看回复抓不住。
    ≤1 MiB 读完再回，同一条连接还能再发一次。超过 1 MiB 先把带 Connection: close 的响应写出去，
    再丢掉剩下的字节，然后才关：正常收尾是 CLOSE_WAIT，被 RST 是 CLOSE。
    反例：把 services/http_drain.py 的 finish_drain 换成空函数，超过 1 MiB 的用例每次都红。
    """

    def start(self, server):
        self.server = server
        self.closed = threading.Event()
        close_request = server.shutdown_request

        def shutdown_request(request):
            close_request(request)
            self.closed.set()
        server.shutdown_request = shutdown_request
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.port = server.server_port
        self.host = '127.0.0.1:' + str(self.port)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def read_response(self, sock):
        """按 Content-Length 读完一条响应。返回 (响应字节, 服务端是否声明 Connection: close)。"""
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

    def raw(self, method, path, headers, body=b'', length=None):
        """发完一条请求。≤1 MiB 的拒绝保持连接；声明关闭时读到 EOF，并看是 FIN 还是 RST。"""
        head = [method + ' ' + path + ' HTTP/1.1', 'Host: ' + self.host,
                'Content-Length: ' + (str(len(body)) if length is None else length)]
        head += [name + ': ' + value for name, value in headers.items()]
        request = ('\r\n'.join(head) + '\r\n\r\n').encode() + body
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
                        # 回环上 RST 在服务端 close() 时就送到了；留一点余量给软中断。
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

    def head_only(self, path, headers, length):
        """只发请求头、声称很长的请求体；读到回复头为止，返回小写的回复头。"""
        head = ['POST ' + path + ' HTTP/1.1', 'Host: ' + self.host, 'Content-Length: ' + str(length)]
        head += [name + ': ' + value for name, value in headers.items()]
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        response = b''
        try:
            sock.sendall(('\r\n'.join(head) + '\r\n\r\n').encode())
            while b'\r\n\r\n' not in response:
                chunk = sock.recv(65536)
                if not chunk:
                    break
                response += chunk
        finally:
            sock.close()
        return response.split(b'\r\n\r\n', 1)[0].decode().lower()

    def assert_clean(self, response, reset, status, json_error=True):
        self.assertFalse(reset, '连接被 RST：服务端没读完请求体就关了')
        self.assertTrue(response.startswith(('HTTP/1.0 %d ' % status).encode()), response[:80])
        if json_error:
            self.assertIn('error', json.loads(response.split(b'\r\n\r\n', 1)[1]))


class PartyRejectDrainsBodyTests(DrainHarness):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='pinkie-party-drain-')
        # 同 party_service_test：状态根目录放进临时目录，绝不碰真实用户数据。
        self.state = mock.patch.dict(os.environ, {'PINKIE_STATE_ROOT': str(Path(self.temp.name) / 'state')})
        self.state.start()
        self.store = PARTY.Store(self.temp.name)
        self.manager = PARTY.Manager(self.store)
        server = PARTY.ThreadingHTTPServer(('127.0.0.1', 0), PARTY.Handler)
        server.token, server.store, server.manager = 'page-token', self.store, self.manager
        self.start(server)

    def tearDown(self):
        self.stop()
        self.manager.close()
        self.manager.pool.shutdown(wait=True)
        self.store.db.close()
        self.state.stop()
        self.temp.cleanup()

    def headers(self, token):
        return {'Content-Type': 'application/json', 'Origin': 'http://' + self.host, 'X-Party-Token': token}

    def big_body(self):
        return json.dumps({'name': '收尾', 'pad': 'x' * BODY_SIZE}).encode()

    def test_wrong_token_403_closes_cleanly(self):
        self.assert_clean(*self.raw('POST', '/api/rooms', self.headers('wrong'), self.big_body()), 403)

    def test_oversized_body_400_closes_cleanly(self):
        # 令牌对但超过 64000 字节：校验在读请求体之前就抛了，同样要先读掉。
        self.assert_clean(*self.raw('POST', '/api/rooms', self.headers('page-token'), self.big_body()), 400)

    def test_too_large_to_drain_says_connection_close(self):
        head = self.head_only('/api/rooms', self.headers('wrong'), PARTY.DRAIN_LIMIT + 1)
        self.assertTrue(head.startswith('http/1.0 403 '), head)
        self.assertIn('connection: close', head)

    def test_small_reject_reuses_the_connection(self):
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(5)
        try:
            body = self.big_body()
            head = ['POST /api/rooms HTTP/1.1', 'Host: ' + self.host, 'Content-Length: ' + str(len(body))]
            for name, value in self.headers('wrong').items():
                head.append(name + ': ' + value)
            sock.sendall(('\r\n'.join(head) + '\r\n\r\n').encode() + body)
            first, closing = self.read_response(sock)
            self.assertFalse(closing, first[:120])
            self.assertTrue(first.startswith(b'HTTP/1.0 403 '), first[:80])
            self.assertIn('error', json.loads(first.split(b'\r\n\r\n', 1)[1]))
            sock.sendall(('GET /api/health HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Length: 0\r\n\r\n').encode())
            second, _closing = self.read_response(sock)
            self.assertTrue(second.startswith(b'HTTP/1.0 200 '), second[:80])
            self.assertEqual('super-pinkie-party', json.loads(second.split(b'\r\n\r\n', 1)[1])['service'])
        finally:
            sock.close()

    def test_body_over_1mib_arrives_then_connection_closes(self):
        body = b'{"pad":"' + (b'x' * (2 * 1024 * 1024)) + b'"}'
        response, reset = self.raw('POST', '/api/rooms', self.headers('wrong'), body)
        self.assert_clean(response, reset, 403)
        self.assertIn(b'connection: close', response.split(b'\r\n\r\n', 1)[0].lower())

    def test_over_limit_response_is_flushed_before_the_idle_timeout(self):
        declared = PARTY.DRAIN_LIMIT + (8 * 1024 * 1024)
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(8)
        self.closed.clear()
        try:
            head = ('POST /api/rooms HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Length: ' + str(declared) +
                    '\r\nContent-Type: application/json\r\nOrigin: http://' + self.host +
                    '\r\nX-Party-Token: wrong\r\n\r\n').encode() + (b'x' * 1024)
            started = time.monotonic()
            sock.sendall(head)
            response, closing = self.read_response(sock)
            self.assertLess(time.monotonic() - started, 1.0, '响应不该等到空闲超时才发出去')
            self.assertTrue(closing)
            self.assertTrue(response.startswith(b'HTTP/1.0 403 '), response[:80])
            self.assertIn('error', json.loads(response.split(b'\r\n\r\n', 1)[1]))
            self.assertTrue(self.closed.wait(PARTY.DRAIN_SECONDS + 3), '空闲超时后服务端还没结束')
            self.assertLess(time.monotonic() - started, PARTY.DRAIN_TOTAL_SECONDS)
        finally:
            sock.close()

    def test_discard_stops_at_the_hard_cap(self):
        original = PARTY.DRAIN['DRAIN_CAP']
        PARTY.DRAIN['DRAIN_CAP'] = 64 * 1024
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(8)
        self.closed.clear()
        try:
            payload = b'x' * (256 * 1024)
            head = ('POST /api/rooms HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Length: ' +
                    str(2 * 1024 * 1024) + '\r\nContent-Type: application/json\r\nOrigin: http://' + self.host +
                    '\r\nX-Party-Token: wrong\r\n\r\n').encode()
            started = time.monotonic()
            sender = threading.Thread(target=lambda: sock.sendall(head + payload), daemon=True)
            sender.start()
            response, closing = self.read_response(sock)
            self.assertTrue(closing)
            self.assertIn('error', json.loads(response.split(b'\r\n\r\n', 1)[1]))
            self.assertTrue(self.closed.wait(1.5), '到了硬上限还在等空闲超时')
            self.assertLess(time.monotonic() - started, PARTY.DRAIN_SECONDS)
            sender.join(2)
        finally:
            PARTY.DRAIN['DRAIN_CAP'] = original
            sock.close()

    def test_total_timeout_ends_a_stalled_drain(self):
        original_total = PARTY.DRAIN['DRAIN_TOTAL_SECONDS']
        original_idle = PARTY.DRAIN['DRAIN_SECONDS']
        PARTY.DRAIN['DRAIN_TOTAL_SECONDS'] = 0.4
        PARTY.DRAIN['DRAIN_SECONDS'] = 30
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(5)
        self.closed.clear()
        try:
            head = ('POST /api/rooms HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Length: ' +
                    str(PARTY.DRAIN_LIMIT + 1024) + '\r\nX-Party-Token: wrong\r\n\r\n').encode() + b'x'
            started = time.monotonic()
            sock.sendall(head)
            response, _closing = self.read_response(sock)
            self.assertTrue(response.startswith(b'HTTP/1.0 403 '), response[:80])
            self.assertTrue(self.closed.wait(2), '总时间到了服务端还没结束')
            self.assertLess(time.monotonic() - started, 2)
        finally:
            PARTY.DRAIN['DRAIN_TOTAL_SECONDS'] = original_total
            PARTY.DRAIN['DRAIN_SECONDS'] = original_idle
            sock.close()

    def test_client_disconnect_mid_body_does_not_hang_or_crash(self):
        import io
        from contextlib import redirect_stderr
        errors = io.StringIO()
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        self.closed.clear()
        with redirect_stderr(errors):
            sock.sendall(('POST /api/rooms HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Length: ' +
                          str(4 * 1024 * 1024) + '\r\nX-Party-Token: wrong\r\n\r\n').encode() + (b'x' * 2048))
            sock.close()
            self.assertTrue(self.closed.wait(2), '客户端中途断开后处理线程还在')
        self.assertNotIn('Traceback', errors.getvalue())
        response, reset = self.raw('POST', '/api/rooms', self.headers('wrong'), self.big_body())
        self.assert_clean(response, reset, 403)

    def test_chunked_reject_closes_without_waiting_out_the_idle_timeout(self):
        chunk = b'x' * 65536
        body = format(len(chunk), 'x').encode() + b'\r\n' + chunk + b'\r\n0\r\n\r\n'
        head = ('POST /api/rooms HTTP/1.1\r\nHost: ' + self.host + '\r\nTransfer-Encoding: chunked\r\n' +
                'Content-Type: application/json\r\nOrigin: http://' + self.host +
                '\r\nX-Party-Token: wrong\r\n\r\n').encode()
        self.closed.clear()
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(5)
        try:
            started = time.monotonic()
            sock.sendall(head + body)
            response, closing = self.read_response(sock)
            self.assertTrue(closing)
            self.assertTrue(response.startswith(b'HTTP/1.0 403 '), response[:80])
            self.assertIn('error', json.loads(response.split(b'\r\n\r\n', 1)[1]))
            self.assertTrue(self.closed.wait(1.5), '分块正文读完后还在空等')
            self.assertLess(time.monotonic() - started, PARTY.DRAIN_SECONDS)
        finally:
            sock.close()

    @unittest.skipUnless(LINUX, 'RST 和 FIN 的差别靠 Linux TCP_INFO 才能稳定看出来')
    def test_large_body_without_the_trailing_drain_is_reset(self):
        original = PARTY.DRAIN['finish_drain']
        PARTY.DRAIN['finish_drain'] = lambda *_args, **_kwargs: None
        try:
            _response, reset = self.raw('POST', '/api/rooms', self.headers('wrong'), b'x' * (2 * 1024 * 1024))
            self.assertTrue(reset, '大请求体只回 Connection: close、不再读剩余字节时，应该 RST')
        finally:
            PARTY.DRAIN['finish_drain'] = original

    def test_accepted_post_still_works(self):
        response, reset = self.raw('POST', '/api/rooms', self.headers('page-token'), json.dumps({'name': '收尾'}).encode())
        self.assertFalse(reset)
        self.assertTrue(response.startswith(b'HTTP/1.0 200 '), response[:80])
        self.assertEqual('收尾', json.loads(response.split(b'\r\n\r\n', 1)[1])['name'])


class TtsRejectDrainsBodyTests(DrainHarness):
    def setUp(self):
        self.start(TTS.ThreadingHTTPServer(('127.0.0.1', 0), TTS.Handler))

    def tearDown(self):
        self.stop()

    def test_wrong_path_404_closes_cleanly(self):
        body = json.dumps({'input': 'x' * BODY_SIZE}).encode()
        self.assert_clean(*self.raw('POST', '/v1/audio/nope', {'Content-Type': 'application/json'}, body), 404, json_error=False)

    def test_unreadable_length_500_says_connection_close(self):
        response, reset = self.raw('POST', '/v1/audio/speech', {'Content-Type': 'application/json'}, length='abc')
        self.assertFalse(reset)
        head = response.split(b'\r\n\r\n', 1)[0].decode().lower()
        self.assertTrue(head.startswith('http/1.0 500 '), head)
        self.assertIn('connection: close', head)

    def test_empty_input_500_closes_cleanly(self):
        body = json.dumps({'input': ' ', 'pad': 'x' * BODY_SIZE}).encode()
        self.assert_clean(*self.raw('POST', '/v1/audio/speech', {'Content-Type': 'application/json'}, body), 500)

    def test_small_reject_reuses_the_connection(self):
        body = json.dumps({'input': 'x' * BODY_SIZE}).encode()
        sock = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        sock.settimeout(5)
        try:
            sock.sendall(('POST /v1/audio/nope HTTP/1.1\r\nHost: ' + self.host + '\r\nContent-Type: application/json\r\n'
                          'Content-Length: ' + str(len(body)) + '\r\n\r\n').encode() + body)
            first, closing = self.read_response(sock)
            self.assertFalse(closing, first[:160])
            self.assertTrue(first.startswith(b'HTTP/1.0 404 '), first[:80])
            sock.sendall(('GET /health HTTP/1.1\r\nHost: ' + self.host + '\r\n\r\n').encode())
            second, _closing = self.read_response(sock)
            self.assertTrue(second.startswith(b'HTTP/1.0 200 '), second[:80])
            self.assertEqual(b'{"ok":true}', second.split(b'\r\n\r\n', 1)[1])
        finally:
            sock.close()

    def test_body_over_1mib_arrives_then_connection_closes(self):
        body = json.dumps({'input': 'x' * (2 * 1024 * 1024)}).encode()
        response, reset = self.raw('POST', '/v1/audio/nope', {'Content-Type': 'application/json'}, body)
        self.assert_clean(response, reset, 404, json_error=False)
        self.assertIn(b'connection: close', response.split(b'\r\n\r\n', 1)[0].lower())

    def test_accepted_post_still_works(self):
        with mock.patch.object(TTS, 'synthesize', return_value=b'ID3-fake-audio'):
            response, reset = self.raw('POST', '/v1/audio/speech', {'Content-Type': 'application/json'},
                                       json.dumps({'input': '你好'}).encode())
        self.assertFalse(reset)
        self.assertTrue(response.startswith(b'HTTP/1.0 200 '), response[:80])
        self.assertEqual(b'ID3-fake-audio', response.split(b'\r\n\r\n', 1)[1])


if __name__ == '__main__':
    unittest.main()
