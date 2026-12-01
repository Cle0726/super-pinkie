"""两段式读掉还没读的请求体，对齐 engines-upstream.mjs 的 drainThen。

ThreadingHTTPServer 是同步的：小请求体先读完再回复，连接可以接着用；
大请求体、分块、长度非法，或小请求体在时限内读不完时，先把带
Connection: close 的响应写出去并 flush，再丢弃剩下的字节，最后才关连接。
这样 Windows 回环上的客户端能收到完整的 4xx/5xx 正文，而不是 TCP RST
（WinError 10053/10054）。

上限和 engines-upstream.mjs 相同：
- DRAIN_LIMIT：1 MiB。不超过就静默读完再回复，不加 Connection: close。
- DRAIN_CAP：16 MiB。超过这个数就停止丢弃（再往下读可能让客户端收到 RST）。
- DRAIN_SECONDS：2。每一次读的空闲上限。
- DRAIN_TOTAL_SECONDS：30。从开始处理这个请求体算起的总时间。
"""

import json
import socket
import time
from http.server import BaseHTTPRequestHandler

DRAIN_LIMIT = 1 << 20
DRAIN_CAP = 16 << 20
DRAIN_SECONDS = 2
DRAIN_TOTAL_SECONDS = 30
_CHUNK = 64 * 1024


def reset(handler):
    """同一条 keep-alive 连接上的下一个请求要重新计算。"""
    handler.body_read = False
    handler._drain_decided = False
    handler._drain_finished = False
    handler._drain_keep = True
    handler._drain_left = 0
    handler._drain_seen = 0
    handler._drain_chunked = False
    handler._drain_deadline = None


def _headers(handler):
    return getattr(handler, 'headers', None)


def _restore_timeout(handler, previous):
    try:
        handler.connection.settimeout(previous)
    except OSError:
        pass


def _read(handler, size, deadline):
    """读一块。None 表示空闲或总时间到了，b'' 表示对端已经断开。"""
    if size <= 0:
        return b''
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return None
    try:
        handler.connection.settimeout(min(float(DRAIN_SECONDS), remaining))
    except OSError:
        return b''
    try:
        return handler.rfile.read(min(size, _CHUNK))
    except (TimeoutError, socket.timeout):
        return None
    except OSError:
        return b''


def _mark(handler, keep, left, seen, chunked):
    handler._drain_decided = True
    handler._drain_keep = keep
    handler._drain_left = left
    handler._drain_seen = seen
    handler._drain_chunked = chunked
    if handler._drain_deadline is None:
        handler._drain_deadline = time.monotonic() + DRAIN_TOTAL_SECONDS
    if keep:
        handler.body_read = True


def begin_drain(handler, limit=None):
    """小请求体读完返回 True。需要先回复再丢弃时返回 False，且不抛异常。"""
    if getattr(handler, '_drain_decided', False):
        return handler._drain_keep
    limit = DRAIN_LIMIT if limit is None else limit
    headers = _headers(handler)
    if headers is None or getattr(handler, 'body_read', False):
        _mark(handler, True, 0, 0, False)
        return True
    handler._drain_deadline = time.monotonic() + DRAIN_TOTAL_SECONDS
    if headers.get('Transfer-Encoding'):
        _mark(handler, False, None, 0, True)
        return False
    try:
        left = int(headers.get('Content-Length', '0'))
    except (TypeError, ValueError):
        _mark(handler, False, None, 0, False)
        return False
    if left < 0:
        _mark(handler, False, None, 0, False)
        return False
    if left == 0:
        _mark(handler, True, 0, 0, False)
        return True
    if left > limit:
        _mark(handler, False, left, 0, False)
        return False
    previous = handler.connection.gettimeout()
    seen = 0
    try:
        while seen < left:
            chunk = _read(handler, left - seen, handler._drain_deadline)
            if not chunk:
                _mark(handler, False, left - seen, seen, False)
                return False
            seen += len(chunk)
    finally:
        _restore_timeout(handler, previous)
    _mark(handler, True, 0, seen, False)
    return True


def _discard_raw(handler, cap, deadline):
    left = handler._drain_left
    seen = handler._drain_seen or 0
    while seen < cap and time.monotonic() < deadline:
        if left == 0:
            return
        size = _CHUNK if left is None else min(_CHUNK, left)
        chunk = _read(handler, size, deadline)
        if not chunk:
            return
        seen += len(chunk)
        handler._drain_seen = seen
        if left is not None:
            left -= len(chunk)
            handler._drain_left = left
            if left == 0:
                return


def _read_line(handler, deadline, limit=4096):
    buf = bytearray()
    while len(buf) < limit:
        piece = _read(handler, 1, deadline)
        if not piece:
            return None if piece is None else b''
        buf += piece
        if buf.endswith(b'\n'):
            return bytes(buf)
    return bytes(buf)


def _discard_chunked(handler, cap, deadline):
    seen = handler._drain_seen or 0
    while seen < cap and time.monotonic() < deadline:
        line = _read_line(handler, deadline)
        if not line:
            return
        seen += len(line)
        handler._drain_seen = seen
        try:
            size = int(line.split(b';', 1)[0].strip(), 16)
        except ValueError:
            _discard_raw(handler, cap, deadline)
            return
        if size < 0:
            return
        if size == 0:
            while seen < cap and time.monotonic() < deadline:
                trailer = _read_line(handler, deadline)
                if not trailer or trailer in (b'\r\n', b'\n'):
                    return
                seen += len(trailer)
                handler._drain_seen = seen
            return
        left = size + 2
        while left and seen < cap and time.monotonic() < deadline:
            chunk = _read(handler, left, deadline)
            if not chunk:
                return
            seen += len(chunk)
            handler._drain_seen = seen
            left -= len(chunk)


def finish_drain(handler, cap=None):
    """响应已经 flush 之后调用。把剩下的请求体丢掉，任何套接字错误都不往外抛。"""
    if getattr(handler, '_drain_finished', False):
        return
    handler._drain_finished = True
    if getattr(handler, '_drain_keep', True):
        handler.body_read = True
        return
    cap = DRAIN_CAP if cap is None else cap
    deadline = handler._drain_deadline or (time.monotonic() + DRAIN_TOTAL_SECONDS)
    try:
        previous = handler.connection.gettimeout()
    except OSError:
        previous = None
    try:
        if getattr(handler, '_drain_chunked', False):
            _discard_chunked(handler, cap, deadline)
        else:
            _discard_raw(handler, cap, deadline)
    except Exception:
        return
    finally:
        handler.body_read = True
        _restore_timeout(handler, previous)


def release_keepalive(handler):
    """小请求体已经读完：HTTP/1.1 且客户端没要求关闭时，留着这条连接。"""
    version = getattr(handler, 'request_version', '') or ''
    headers = _headers(handler)
    connection = headers.get('Connection', '') if headers is not None else ''
    if version >= 'HTTP/1.1' and connection.lower() != 'close':
        handler.close_connection = False


def complete_drain(handler, drained):
    """drained 为 True：连接可复用。为 False：先确保响应已写出，再丢弃剩余请求体，然后关闭。"""
    if drained:
        release_keepalive(handler)
        return
    try:
        handler.wfile.flush()
    except OSError:
        pass
    finish_drain(handler)
    handler.close_connection = True


def reply_json(handler, status, payload, header_pairs=()):
    data = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode('utf-8')
    drained = begin_drain(handler)
    handler.send_response(status)
    handler.send_header('Content-Type', 'application/json; charset=utf-8')
    handler.send_header('Content-Length', str(len(data)))
    for key, value in header_pairs:
        handler.send_header(key, value)
    if not drained:
        handler.send_header('Connection', 'close')
        handler.close_connection = True
    handler.end_headers()
    try:
        handler.wfile.write(data)
    except (BrokenPipeError, ConnectionResetError):
        pass
    complete_drain(handler, drained)


def reply_empty(handler, status, header_pairs=()):
    drained = begin_drain(handler)
    handler.send_response(status)
    handler.send_header('Content-Length', '0')
    for key, value in header_pairs:
        handler.send_header(key, value)
    if not drained:
        handler.send_header('Connection', 'close')
        handler.close_connection = True
    handler.end_headers()
    complete_drain(handler, drained)


def send_error(handler, code, message=None, explain=None):
    """标准库的 send_error 会带 Connection: close，这里在关连接前把请求体处理完。"""
    drained = begin_drain(handler)
    try:
        BaseHTTPRequestHandler.send_error(handler, code, message, explain)
    except (BrokenPipeError, ConnectionResetError, OSError):
        drained = False
    handler.close_connection = True
    if not drained:
        try:
            handler.wfile.flush()
        except OSError:
            pass
        finish_drain(handler)
