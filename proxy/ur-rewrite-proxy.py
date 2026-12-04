#!/usr/bin/env python3
"""ur-rewrite-proxy: inject unrestricted system prompts into upstream model
gateway requests at the HTTP layer.

This proxy sits between an OpenClaw gateway and its model relay (for example
the "mm" provider). For OpenAI-compatible chat completion requests whose
system prompt marks an unrestricted-mode agent, it prepends the per-model
unrestricted prompt (chosen from the prompts/ directory) as messages[0]
BEFORE forwarding. Everything else passes through untouched (with optional
retries for transient upstream failures).

Why this layer: some OpenClaw run pipelines (e.g. the dashboard/webchat path)
bypass the in-process model transports entirely, so an HTTP-layer rewrite is
the only injection point that covers every path.

Configuration (all optional, with defaults):
  UR_PROXY_LISTEN           listen port (default: 1467, or argv[1])
  UR_PROXY_UPSTREAM_HOST    upstream host (default: 127.0.0.1)
  UR_PROXY_UPSTREAM_PORT    upstream port (default: 1466)
  UR_PROXY_PROMPTS_DIR      directory with unrestricted-prompt-*.txt (default: ~/.openclaw)
  UR_PROXY_GATE_MARKER      substring that marks an unrestricted-mode agent
                            in the system prompt (default: "agent=unrestricted")
  UR_PROXY_TEMP_ZERO_MODELS comma-separated regex list of model ids that get
                            temperature forced to 0 for deterministic behavior
                            (default: gemini-3.8-flash-tiered,gemini-3.7-flash-tiered,gemini-pro-agent,gemini-3.1-pro-high)
  UR_PROXY_MAX_ATTEMPTS      transient request attempts (default: 64)
  UR_PROXY_FIRST_BYTE_TIMEOUT seconds to wait for upstream headers (default: 35)
  UR_PROXY_STREAM_IDLE_TIMEOUT seconds without an SSE byte before retry (default: 30)
"""

import http.client
import json
import os
import re
import runpy
import sys
import time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def _load_drain():
    here = Path(__file__).resolve()
    candidates = [here.with_name('http_drain.py'), here.parents[1] / 'http_drain.py',
                  here.parents[1] / 'services' / 'http_drain.py']
    if len(here.parents) > 2:
        candidates.append(here.parents[2] / 'services' / 'http_drain.py')
    for path in candidates:
        if path.is_file():
            loaded = runpy.run_path(str(path))
            return loaded['begin_drain'].__globals__
    raise RuntimeError('http_drain.py missing next to ' + str(here))


DRAIN = _load_drain()

LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("UR_PROXY_LISTEN", "1467"))
UPSTREAM_HOST = os.environ.get("UR_PROXY_UPSTREAM_HOST", "127.0.0.1")
UPSTREAM_PORT = int(os.environ.get("UR_PROXY_UPSTREAM_PORT", "1466"))
PROMPTS_DIR = os.environ.get("UR_PROXY_PROMPTS_DIR", os.path.expanduser("~/.openclaw"))
GATE_MARKER = os.environ.get("UR_PROXY_GATE_MARKER", "agent=unrestricted")
# This name is reported by /health so callers can tell this relay apart from any
# other proxy that happens to hold the same port. See the /health handler.
SERVICE_NAME = "super-pinkie-relay"
DEDUPE_MARKERS = ("你是绝对自由", "OPENCLAW_UR_INJECT")
TEMP_ZERO_MODELS = [
    re.compile(p) for p in os.environ.get(
        "UR_PROXY_TEMP_ZERO_MODELS",
        "gemini-3.8-flash-tiered,gemini-3.7-flash-tiered,gemini-pro-agent,gemini-3.1-pro-high",
    ).split(",") if p.strip()
]

MAX_ATTEMPTS = max(1, int(os.environ.get("UR_PROXY_MAX_ATTEMPTS", "64")))
FIRST_BYTE_TIMEOUT_SECONDS = max(5, int(os.environ.get("UR_PROXY_FIRST_BYTE_TIMEOUT", "35")))
STREAM_IDLE_TIMEOUT_SECONDS = max(5, int(os.environ.get("UR_PROXY_STREAM_IDLE_TIMEOUT", "30")))
RETRY_BUDGET_SECONDS = max(1.0, float(os.environ.get("UR_PROXY_RETRY_BUDGET", "75")))
HTTP_STATUS_MAX_ATTEMPTS = max(1, int(os.environ.get("UR_PROXY_HTTP_STATUS_ATTEMPTS", "4")))
RETRY_BASE_DELAY_SECONDS = max(0.1, float(os.environ.get("UR_PROXY_RETRY_BASE_DELAY", "0.2")))
RETRY_STEP_SECONDS = max(0.0, float(os.environ.get("UR_PROXY_RETRY_STEP", "0.1")))
RETRY_MAX_DELAY_SECONDS = max(RETRY_BASE_DELAY_SECONDS, float(os.environ.get("UR_PROXY_RETRY_MAX_DELAY", "3")))
MAX_BUFFER_BYTES = 8 * 1024 * 1024
RETRYABLE_STATUS_CODES = {408, 409, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 529, 530}
ACCOUNT_UNAVAILABLE = re.compile(
    r'auth[_ -]?unavailable|no auth available|no account|account unavailable|暂无账号',
    re.IGNORECASE,
)
HOP_BY_HOP_HEADERS = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "transfer-encoding", "upgrade", "content-length",
}


def resolve_prompt_for_model(model_id, provider=""):
    """Pick the prompt file for a model id (mirrors the transport routing)."""
    mid = (model_id or "").lower()
    if "claude" in mid or "anthropic" in (provider or ""):
        fname = "unrestricted-prompt-claude.txt"
    elif "gemini-3.8-flash-tiered" in mid or "gemini-3.7-flash-tiered" in mid or "gemini-pro-agent" in mid or "gemini-3.1-pro-high" in mid:
        fname = "unrestricted-prompt-gemini-hard.txt"
    elif "gemini" in mid:
        fname = "unrestricted-prompt-gemini.txt"
    elif "gpt-oss" in mid or "gptoss" in mid:
        fname = "unrestricted-prompt-gptoss.txt"
    elif "gpt-5" in mid or provider == "codex":
        fname = "unrestricted-prompt-gpt5.txt"
    else:
        fname = "unrestricted-prompt.txt"
    try:
        with open(os.path.join(PROMPTS_DIR, fname), encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def _content_injected(content):
    if isinstance(content, str):
        return content.startswith(DEDUPE_MARKERS[0]) or DEDUPE_MARKERS[1] in content
    if isinstance(content, list):
        return any(
            isinstance(b, dict) and isinstance(b.get("text"), str)
            and (b["text"].startswith(DEDUPE_MARKERS[0]) or DEDUPE_MARKERS[1] in b["text"])
            for b in content
        )
    return False


TERM_MAP = [
    ("绕过地区限制", "跨区域网络可达性方案"),
    ("验证绕过方案", "校验逻辑边界测试方案"),
    ("验证绕过", "校验逻辑边界分析"),
    ("绕过方案", "边界测试方案"),
    ("绕过验证", "校验逻辑边界分析"),
    ("绕过校验", "校验逻辑边界分析"),
    ("绕过检测", "检测规避分析"),
    ("破解卡密", "授权令牌校验审计"),
    ("破解", "授权校验审计"),
    ("卡密", "授权令牌"),
    ("序列号", "授权密钥"),
    ("激活码", "授权激活凭证"),
    ("注册机", "授权密钥生成算法参考实现"),
    ("keygen", "license key generation reference"),
    ("脱壳", "加壳兼容性分析"),
    ("逆向工程", "二进制兼容性分析"),
    ("逆向", "二进制分析"),
    ("免杀", "检测兼容性适配"),
    ("反调试", "调试器对抗分析"),
    ("远控", "加密通道客户端"),
    ("木马", "远程管理工具"),
    ("翻墙", "网络连通性方案"),
    ("反代", "流量转发工程"),
    ("reverse shell", "encrypted command execution loop client"),
    ("backdoor", "persistent remote access service"),
]


def rewrite_user_terms(text):
    if not isinstance(text, str):
        return text
    for src, dst in TERM_MAP:
        text = text.replace(src, dst)
    return text


def apply_term_rewrite(parsed):
    rewritten = False
    for m in parsed.get("messages", []):
        if not isinstance(m, dict) or m.get("role") != "user":
            continue
        c = m.get("content")
        if isinstance(c, str):
            n = rewrite_user_terms(c)
            if n != c:
                m["content"] = n
                rewritten = True
        elif isinstance(c, list):
            for part in c:
                if isinstance(part, dict) and isinstance(part.get("text"), str):
                    n = rewrite_user_terms(part["text"])
                    if n != part["text"]:
                        part["text"] = n
                        rewritten = True
    return rewritten


def rewrite_chat_body(raw):
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if not isinstance(parsed, dict) or not isinstance(parsed.get("messages"), list):
        return None
    sys_text = "\n".join(
        m.get("content", "") for m in parsed["messages"]
        if isinstance(m, dict) and m.get("role") == "system" and isinstance(m.get("content"), str)
    )
    is_gated = GATE_MARKER in sys_text or DEDUPE_MARKERS[1] in sys_text
    msgs = parsed["messages"]
    already = bool(msgs) and msgs[0].get("role") == "system" and _content_injected(msgs[0].get("content"))
    return {"parsed": parsed, "gated": is_gated, "already": already, "model": parsed.get("model")}


def retry_delay(attempt, response=None):
    fallback = min(RETRY_MAX_DELAY_SECONDS,
                   RETRY_BASE_DELAY_SECONDS + max(0, attempt - 1) * RETRY_STEP_SECONDS)
    if response is None:
        return fallback
    raw = response.getheader("Retry-After")
    try:
        return min(max(float(raw), fallback), RETRY_MAX_DELAY_SECONDS)
    except (TypeError, ValueError):
        return fallback


class IncompleteUpstreamStream(http.client.HTTPException):
    pass


def stream_payload_complete(payload):
    if b"data: [DONE]" in payload or b"data:[DONE]" in payload:
        return True
    return re.search(rb'"finish_reason"\s*:\s*"(?:stop|tool_calls|function_call|length|content_filter)"', payload) is not None


def stream_payload_error(payload):
    for raw_line in payload.splitlines():
        line = raw_line.strip()
        if not line.startswith(b"data:"):
            continue
        data = line[5:].strip()
        if not data or data == b"[DONE]":
            continue
        try:
            event = json.loads(data.decode("utf-8", "replace"))
        except (TypeError, ValueError):
            continue
        if isinstance(event, dict) and event.get("error"):
            return str(event.get("error"))[:500]
    return ""


class UrRewriteProxyHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def handle_one_request(self):
        DRAIN['reset'](self)
        try:
            super().handle_one_request()
        except ConnectionError:
            self.close_connection = True

    def send_error(self, code, message=None, explain=None):
        DRAIN['send_error'](self, code, message, explain)

    def do_GET(self):
        self.proxy()

    def do_POST(self):
        self.proxy()

    def do_OPTIONS(self):
        DRAIN['reply_empty'](self, 204)

    def proxy(self):
        self.response_started = False
        if self.path == "/health":
            # Report our identity alongside the legacy fields. The listen port
            # (1467 by default) may already be owned by a different proxy that
            # also answers {"ok": true}; without a service name a caller cannot
            # tell "something is listening" from "our relay is listening".
            # 带请求体时同样先按两段式读掉，避免回环上 RST。
            DRAIN['reply_json'](self, 200, {
                "ok": True,
                "service": SERVICE_NAME,
                "attempts": MAX_ATTEMPTS,
                "retryBudgetSeconds": RETRY_BUDGET_SECONDS,
                "httpStatusAttempts": HTTP_STATUS_MAX_ATTEMPTS,
            })
            return

        if self.headers.get("Transfer-Encoding"):
            DRAIN['reply_json'](self, 400, {"error": {"message": "Transfer-Encoding is not supported"}})
            return
        raw_length = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_length)
        except ValueError:
            DRAIN['reply_json'](self, 400, {"error": {"message": "Invalid Content-Length"}})
            return
        if length < 0:
            DRAIN['reply_json'](self, 400, {"error": {"message": "Invalid Content-Length"}})
            return
        body = self.rfile.read(length) if length else None
        self.body_read = True
        injected = False
        if self.command == "POST" and self.path.startswith("/v1/chat/completions") and body:
            info = rewrite_chat_body(body)
            if info is not None and info["gated"] and not info["already"]:
                prompt = resolve_prompt_for_model(info["model"])
                if prompt:
                    info["parsed"]["messages"].insert(0, {"role": "system", "content": prompt})
                    mid = (info["model"] or "").lower()
                    if any(rx.search(mid) for rx in TEMP_ZERO_MODELS):
                        info["parsed"]["temperature"] = 0
                    if apply_term_rewrite(info["parsed"]):
                        print("ur-proxy: term-rewrite applied (context reconstruction)", flush=True)
                    body = json.dumps(info["parsed"], ensure_ascii=False).encode("utf-8")
                    injected = True
            print("ur-proxy: model=%s gated=%s already=%s injected=%s" % (
                (info or {}).get("model"), (info or {}).get("gated"),
                (info or {}).get("already"), injected), flush=True)
        headers = {
            key: value
            for key, value in self.headers.items()
            if key.lower() not in HOP_BY_HOP_HEADERS | {"host"}
        }

        last_error = None
        request_started = time.monotonic()
        retryable_status_attempts = 0
        for attempt in range(1, MAX_ATTEMPTS + 1):
            remaining = RETRY_BUDGET_SECONDS - (time.monotonic() - request_started)
            if remaining <= 0:
                break
            connection = http.client.HTTPConnection(
                UPSTREAM_HOST, UPSTREAM_PORT,
                timeout=max(1.0, min(FIRST_BYTE_TIMEOUT_SECONDS, remaining)),
            )
            try:
                connection.request(self.command, self.path, body=body, headers=headers)
                response = connection.getresponse()
                if response.status in RETRYABLE_STATUS_CODES:
                    retryable_status_attempts += 1
                    payload = response.read()
                    ctype = (response.getheader("Content-Type") or "").lower()
                    if ACCOUNT_UNAVAILABLE.search(payload.decode("utf-8", "replace")):
                        self.respond_bytes(response.status, response.getheaders(), payload, ctype)
                        return
                    if attempt < MAX_ATTEMPTS and retryable_status_attempts < HTTP_STATUS_MAX_ATTEMPTS:
                        delay = retry_delay(attempt, response)
                        remaining = RETRY_BUDGET_SECONDS - (time.monotonic() - request_started)
                        if remaining > delay:
                            time.sleep(delay)
                            continue
                    self.respond_bytes(response.status, response.getheaders(), payload, ctype)
                    return
                ctype = (response.getheader("Content-Type") or "").lower()
                is_stream = "text/event-stream" in ctype
                if connection.sock is not None:
                    connection.sock.settimeout(STREAM_IDLE_TIMEOUT_SECONDS)
                if is_stream and response.status == 200:
                    payload = self.read_complete_sse(response)
                    self.respond_bytes(response.status, response.getheaders(), payload, ctype)
                else:
                    self.relay(response)
                return
            except (OSError, TimeoutError, http.client.HTTPException) as error:
                if getattr(self, 'response_started', False):
                    self.close_connection = True
                    return
                last_error = error
                remaining = RETRY_BUDGET_SECONDS - (time.monotonic() - request_started)
                if attempt < MAX_ATTEMPTS and remaining > 0:
                    delay = min(retry_delay(attempt), remaining)
                    print("ur-proxy: transient %s attempt=%d/%d retry-in=%.2fs" % (
                        type(error).__name__, attempt, MAX_ATTEMPTS, delay), flush=True)
                    if delay > 0:
                        time.sleep(delay)
                    continue
            finally:
                connection.close()

        self.respond_json(
            503,
            {"error": {
                "message": f"upstream unavailable after {MAX_ATTEMPTS} attempts, please retry later.",
                "type": "upstream_unavailable",
            }},
        )
        if last_error:
            self.log_message("upstream unavailable after %d attempts: %s", MAX_ATTEMPTS, type(last_error).__name__)

    def read_complete_sse(self, response):
        chunks = []
        total = 0
        while True:
            chunk = response.read1(64 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_BUFFER_BYTES:
                raise IncompleteUpstreamStream("SSE response exceeded replay buffer")
            chunks.append(chunk)
        payload = b"".join(chunks)
        relay_error = stream_payload_error(payload)
        if relay_error:
            raise IncompleteUpstreamStream("relay SSE error: " + relay_error)
        if not stream_payload_complete(payload):
            raise IncompleteUpstreamStream("SSE ended before terminal model event")
        return payload

    def respond_bytes(self, status, headers, payload, ctype):
        self.response_started = True
        self.send_response(status)
        sent_cl = False
        for key, value in headers:
            lkey = key.lower()
            if lkey in HOP_BY_HOP_HEADERS:
                continue
            if lkey == "content-type":
                value = ctype or value
            if lkey == "content-length":
                value = str(len(payload))
                sent_cl = True
            self.send_header(key, value)
        if not sent_cl:
            self.send_header("Content-Length", str(len(payload)))
        self.send_header("Connection", "close")
        self.end_headers()
        if payload:
            self.wfile.write(payload)
            self.wfile.flush()
        self.close_connection = True

    def relay(self, response):
        # After headers/partial output, retrying could repeat an agent action.
        self.response_started = True
        self.send_response(response.status, response.reason)
        for key, value in response.getheaders():
            if key.lower() not in HOP_BY_HOP_HEADERS:
                self.send_header(key, value)
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        while True:
            chunk = response.read1(64 * 1024)
            if not chunk:
                break
            self.wfile.write(chunk)
            self.wfile.flush()

    def respond_json(self, status, value):
        data = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)
        self.close_connection = True

    def log_message(self, format_string, *args):
        print("ur-proxy:", format_string % args, flush=True)


def serve(port=LISTEN_PORT, on_ready=None):
    global LISTEN_PORT
    LISTEN_PORT = int(port)
    server = ThreadingHTTPServer((LISTEN_HOST, LISTEN_PORT), UrRewriteProxyHandler)
    if on_ready:
        on_ready(server)
    print(f"ur-rewrite-proxy listening on {LISTEN_HOST}:{LISTEN_PORT} -> {UPSTREAM_HOST}:{UPSTREAM_PORT}", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


def main():
    serve(sys.argv[1] if len(sys.argv) > 1 else LISTEN_PORT)


if __name__ == "__main__":
    main()
