#!/usr/bin/env python3
"""碧琪本地语音服务：OpenAI 兼容的 /v1/audio/speech 与 /v1/audio/transcriptions 接口。

登录官方账号时优先走中转云端语音（TTS: murf-gen2 / deepgram-aura-2 / sarvam-bulbul-v3；
STT: deepgram-nova-3 / gladia-solaria），未登录、离线或上游异常时自动回退到本地 Edge-TTS。
"""

import asyncio
import json
import os
import re
import runpy
import ssl
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = os.environ.get("PINKIE_TTS_HOST", "127.0.0.1")
# This file is also imported by the desktop host. Its command line can carry
# updater or profile-protection flags, which are not a TTS port argument.
cli_port = sys.argv[1] if __name__ == "__main__" and len(sys.argv) > 1 else "18888"
PORT = int(os.environ.get("PINKIE_TTS_PORT", cli_port))
ALLOWED_ORIGIN = os.environ.get("PINKIE_GATEWAY_ORIGIN", "http://127.0.0.1:18789")
DEFAULT_RATE = os.environ.get("PINKIE_TTS_RATE", "+10%")
DEFAULT_PITCH = os.environ.get("PINKIE_TTS_PITCH", "+8Hz")
DEFAULT_VOLUME = os.environ.get("PINKIE_TTS_VOLUME", "+0%")
DEFAULT_OFFICIAL_BASE_URL = "https://api.cle0726.cv/v1"
CLOUD_TTS_MODELS = ("murf-gen2", "deepgram-aura-2", "sarvam-bulbul-v3")
CLOUD_STT_MODELS = ("deepgram-nova-3", "gladia-solaria")
DEFAULT_CLOUD_STT_MODEL = "deepgram-nova-3"
MAX_AUDIO_UPLOAD_BYTES = 16 * 1024 * 1024
_CJK_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
_AUDIO_EXT_BY_CT = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/mp4": ".m4a",
    "audio/m4a": ".m4a",
    "audio/flac": ".flac",
}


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


def _float_env(name, default):
    try:
        value = float(os.environ.get(name, str(default)))
        return value if value > 0 else default
    except (TypeError, ValueError):
        return default


def _voice_mode():
    mode = os.environ.get("PINKIE_VOICE_MODE", "auto").strip().lower()
    return mode if mode in ("auto", "cloud", "local") else "auto"


def _openclaw_config_path():
    explicit = os.environ.get("OPENCLAW_CONFIG_PATH", "").strip()
    if explicit:
        return Path(explicit)
    state_dir = os.environ.get("OPENCLAW_STATE_DIR", "").strip()
    if state_dir:
        return Path(state_dir) / "openclaw.json"
    return Path.home() / ".openclaw" / "openclaw.json"


def load_official_credentials():
    """Return (base_url, api_key) for the logged-in official relay, or (None, None)."""
    if _voice_mode() == "local":
        return None, None

    env_key = os.environ.get("PINKIE_VOICE_API_KEY", "").strip()
    if env_key:
        env_base = os.environ.get("PINKIE_VOICE_BASE_URL", DEFAULT_OFFICIAL_BASE_URL).strip().rstrip("/")
        if env_base.startswith(("http://", "https://")):
            return env_base, env_key

    config_path = _openclaw_config_path()
    try:
        raw = config_path.read_text(encoding="utf-8")
        data = json.loads(raw)
    except (OSError, ValueError, TypeError):
        return None, None

    providers = (data.get("models") or {}).get("providers") if isinstance(data, dict) else None
    official = providers.get("official") if isinstance(providers, dict) else None
    if not isinstance(official, dict):
        return None, None

    base_url = str(official.get("baseUrl") or "").strip().rstrip("/")
    api_key = str(official.get("apiKey") or "").strip()
    if not api_key or not base_url.startswith(("http://", "https://")):
        return None, None
    return base_url, api_key


def voice_status():
    base_url, api_key = load_official_credentials()
    cloud_ready = bool(base_url and api_key)
    return {
        "ok": True,
        "mode": _voice_mode(),
        "cloud": cloud_ready,
        "tts": "cloud" if cloud_ready else "local",
        "stt": "cloud" if cloud_ready else "native",
        "models": {
            "tts": list(CLOUD_TTS_MODELS),
            "stt": list(CLOUD_STT_MODELS),
        },
    }


def _select_cloud_tts_model(text, requested_model):
    model = str(requested_model or "").strip()
    if model in CLOUD_TTS_MODELS:
        return model
    # Chinese or mixed CJK text uses Murf Gen2 (auto zh-CN-wei on voice-bridge);
    # pure English uses Deepgram Aura-2 for lower latency.
    return "murf-gen2" if _CJK_RE.search(text) else "deepgram-aura-2"


def _is_edge_voice(voice):
    name = str(voice or "").strip()
    return not name or name.endswith("Neural")


_LOOPBACK_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_SSL_CONTEXT = None


def _upstream_ssl_context():
    global _SSL_CONTEXT
    if _SSL_CONTEXT is None:
        try:
            import certifi
            _SSL_CONTEXT = ssl.create_default_context(cafile=certifi.where())
        except Exception:
            _SSL_CONTEXT = ssl.create_default_context()
    return _SSL_CONTEXT


def _is_loopback_url(url):
    host = (urllib.parse.urlsplit(url).hostname or "").strip().lower()
    return host in ("127.0.0.1", "localhost", "::1")


def _open_upstream(req, timeout):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    if _is_loopback_url(url):
        return _LOOPBACK_OPENER.open(req, timeout=timeout)
    if url.lower().startswith("https://"):
        return urllib.request.urlopen(req, timeout=timeout, context=_upstream_ssl_context())
    return urllib.request.urlopen(req, timeout=timeout)


def _safe_error_text(error, secret=""):
    text = str(error or "upstream request failed")
    if secret:
        text = text.replace(secret, "[redacted]")
    return text[:240]


def synthesize_cloud(text, voice="", model="", speed=None, base_url=None, api_key=None, timeout=None):
    if not base_url or not api_key:
        base_url, api_key = load_official_credentials()
    if not base_url or not api_key:
        raise RuntimeError("official cloud voice unavailable")

    chosen_model = _select_cloud_tts_model(text, model)
    body = {"model": chosen_model, "input": text}
    if not _is_edge_voice(voice):
        body["voice"] = str(voice).strip()
    if speed is not None:
        try:
            body["speed"] = float(speed)
        except (TypeError, ValueError):
            pass

    payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url}/audio/speech",
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "audio/mpeg, audio/wav, application/octet-stream",
            "User-Agent": "SuperPinkie-VoiceBridge/1.0",
        },
    )
    req_timeout = _float_env("PINKIE_CLOUD_TTS_TIMEOUT", 12.0) if timeout is None else float(timeout)
    try:
        with _open_upstream(req, timeout=req_timeout) as resp:
            status = getattr(resp, "status", 200)
            content_type = (resp.headers.get("Content-Type") or "audio/mpeg").split(";", 1)[0].strip().lower()
            audio = resp.read()
    except urllib.error.HTTPError as err:
        raise RuntimeError(f"cloud tts HTTP {err.code}") from None
    except Exception as err:
        raise RuntimeError(_safe_error_text(err, api_key)) from None

    if status != 200 or len(audio) < 64:
        raise RuntimeError("cloud tts returned empty audio")
    if content_type.startswith(("application/json", "text/")):
        raise RuntimeError("cloud tts returned non-audio payload")
    return audio, (content_type or "audio/mpeg"), chosen_model


def synthesize_local(voice, text, rate=DEFAULT_RATE, pitch=DEFAULT_PITCH, volume=DEFAULT_VOLUME):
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


def synthesize(voice, text, rate=DEFAULT_RATE, pitch=DEFAULT_PITCH, volume=DEFAULT_VOLUME,
               model=None, speed=None, response_meta=None):
    requested_model = str(model or "").strip().lower()
    use_cloud = requested_model not in ("local", "edge-tts-only") and _voice_mode() != "local"
    if use_cloud:
        base_url, api_key = load_official_credentials()
        if base_url and api_key:
            try:
                audio, content_type, chosen_model = synthesize_cloud(
                    text,
                    voice=voice,
                    model=model,
                    speed=speed,
                    base_url=base_url,
                    api_key=api_key,
                )
                if isinstance(response_meta, dict):
                    response_meta["source"] = "cloud"
                    response_meta["model"] = chosen_model
                    response_meta["content_type"] = content_type
                return audio
            except Exception:
                # Fall back seamlessly to local Edge-TTS on any cloud error/timeout.
                pass

    audio = synthesize_local(voice, text, rate=rate, pitch=pitch, volume=volume)
    if isinstance(response_meta, dict):
        response_meta["source"] = "edge-tts"
        response_meta["model"] = "edge-tts"
        response_meta["content_type"] = "audio/mpeg"
    return audio


def _build_multipart_audio(audio_bytes, content_type, model, language=""):
    boundary = f"----PinkieVoice{uuid.uuid4().hex}"
    clean_ct = (content_type or "audio/wav").split(";", 1)[0].strip().lower()
    ext = _AUDIO_EXT_BY_CT.get(clean_ct, ".wav")
    parts = [
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="model"\r\n\r\n'
        f"{model}\r\n".encode("utf-8"),
    ]
    if language:
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="language"\r\n\r\n'
            f"{language}\r\n".encode("utf-8")
        )
    parts.append(
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="recording{ext}"\r\n'
        f"Content-Type: {clean_ct or 'audio/wav'}\r\n\r\n".encode("utf-8")
        + audio_bytes
        + f"\r\n--{boundary}--\r\n".encode("utf-8")
    )
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def _ensure_multipart_model(raw_body, content_type, default_model):
    if b'name="model"' in raw_body or b"name='model'" in raw_body:
        return raw_body, content_type
    match = re.search(r'boundary=(?:"([^"]+)"|([^\s;]+))', content_type, re.IGNORECASE)
    if not match:
        return raw_body, content_type
    boundary = (match.group(1) or match.group(2) or "").encode("ascii", errors="ignore")
    if not boundary:
        return raw_body, content_type
    closing = b"--" + boundary + b"--"
    idx = raw_body.rfind(closing)
    if idx < 0:
        return raw_body, content_type
    insertion = (
        b"--" + boundary + b"\r\n"
        b'Content-Disposition: form-data; name="model"\r\n\r\n'
        + default_model.encode("utf-8")
        + b"\r\n"
    )
    return raw_body[:idx] + insertion + raw_body[idx:], content_type


def transcribe_cloud(body_bytes, content_type, model=DEFAULT_CLOUD_STT_MODEL, language="",
                     base_url=None, api_key=None, timeout=None):
    if not base_url or not api_key:
        base_url, api_key = load_official_credentials()
    if not base_url or not api_key:
        raise LookupError("official cloud voice unavailable")

    chosen_model = str(model or DEFAULT_CLOUD_STT_MODEL).strip() or DEFAULT_CLOUD_STT_MODEL
    clean_ct = str(content_type or "audio/wav").strip()
    if clean_ct.lower().startswith("multipart/form-data"):
        payload, forward_ct = _ensure_multipart_model(body_bytes, clean_ct, chosen_model)
    else:
        payload, forward_ct = _build_multipart_audio(body_bytes, clean_ct, chosen_model, str(language or "").strip())

    req = urllib.request.Request(
        f"{base_url}/audio/transcriptions",
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": forward_ct,
            "Accept": "application/json, text/plain",
            "User-Agent": "SuperPinkie-VoiceBridge/1.0",
        },
    )
    req_timeout = _float_env("PINKIE_CLOUD_STT_TIMEOUT", 25.0) if timeout is None else float(timeout)
    try:
        with _open_upstream(req, timeout=req_timeout) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as err:
        detail = ""
        try:
            detail = _safe_error_text(err.read(512).decode("utf-8", errors="ignore"), api_key)
        except Exception:
            pass
        raise RuntimeError(f"cloud stt HTTP {err.code}" + (f": {detail}" if detail else "")) from None
    except Exception as err:
        raise RuntimeError(_safe_error_text(err, api_key)) from None

    decoded = raw.decode("utf-8", errors="replace").strip()
    try:
        parsed = json.loads(decoded)
        if isinstance(parsed, dict):
            text = str(parsed.get("text") or "").strip()
            return {"text": text, "source": "cloud", "model": chosen_model}
    except ValueError:
        pass
    return {"text": decoded, "source": "cloud", "model": chosen_model}


def _read_exact(stream, size):
    chunks = []
    remaining = size
    while remaining > 0:
        chunk = stream.read(min(remaining, 65536))
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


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
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _reply_json(self, code, payload, extra_headers=()):
        data = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.start_reply(code)
        self.cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        for key, value in extra_headers:
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        self.finish_reply()

    def do_GET(self):
        route = urllib.parse.urlsplit(self.path).path
        if route == "/health":
            payload = b'{"ok":true}'
            self.start_reply(200)
            self.cors_headers()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            self.finish_reply()
            return
        if route == "/v1/audio/status":
            self._reply_json(200, voice_status())
            return
        self.start_reply(404)
        self.end_headers()
        self.finish_reply()

    def do_OPTIONS(self):
        self.start_reply(204)
        self.cors_headers()
        self.end_headers()
        self.finish_reply()

    def _handle_speech(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 0:
                raise ValueError("Content-Length is invalid")
            self.body_read = True
            request = json.loads(self.rfile.read(size))
            text = str(request.get("input", "")).strip()
            if not text:
                raise ValueError("input is empty")
            meta = {}
            voice = str(request.get("voice", "zh-CN-XiaoyiNeural"))
            rate = str(request.get("rate", DEFAULT_RATE))
            pitch = str(request.get("pitch", DEFAULT_PITCH))
            volume = str(request.get("volume", DEFAULT_VOLUME))
            model = request.get("model")
            speed = request.get("speed")
            if model is None and speed is None:
                # Preserve the 5-arg call shape when callers/tests omit cloud options,
                # while still passing response_meta when synthesize accepts it.
                try:
                    audio = synthesize(voice, text, rate, pitch, volume, response_meta=meta)
                except TypeError:
                    audio = synthesize(voice, text, rate, pitch, volume)
            else:
                audio = synthesize(voice, text, rate, pitch, volume, model=model, speed=speed, response_meta=meta)
            self.start_reply(200)
            self.cors_headers()
            self.send_header("Content-Type", meta.get("content_type", "audio/mpeg"))
            self.send_header("X-Pinkie-Voice-Source", meta.get("source", "edge-tts"))
            if meta.get("model"):
                self.send_header("X-Pinkie-Voice-Model", meta["model"])
            self.send_header("Content-Length", str(len(audio)))
            self.end_headers()
            self.wfile.write(audio)
            self.finish_reply()
        except Exception as error:
            self._reply_json(500, {"error": _safe_error_text(error)})

    def _handle_transcriptions(self, query):
        try:
            size = int(self.headers.get("Content-Length", "-1"))
        except (TypeError, ValueError):
            self._reply_json(400, {"error": "Content-Length is invalid"})
            return
        if size <= 0:
            self._reply_json(400, {"error": "audio body is empty"})
            return
        if size > MAX_AUDIO_UPLOAD_BYTES:
            self._reply_json(413, {"error": "audio body exceeds 16 MiB limit"})
            return

        self.body_read = True
        body = _read_exact(self.rfile, size)
        if not body:
            self._reply_json(400, {"error": "audio body is empty"})
            return

        params = urllib.parse.parse_qs(query, keep_blank_values=False)
        model = (params.get("model") or [DEFAULT_CLOUD_STT_MODEL])[0]
        language = (params.get("language") or [""])[0]
        content_type = self.headers.get("Content-Type") or "audio/wav"

        try:
            result = transcribe_cloud(body, content_type, model=model, language=language)
            self._reply_json(
                200,
                result,
                extra_headers=(
                    ("X-Pinkie-Voice-Source", result.get("source", "cloud")),
                    ("X-Pinkie-Voice-Model", result.get("model", model)),
                ),
            )
        except LookupError as error:
            self._reply_json(503, {"error": str(error), "code": "cloud_unavailable"})
        except Exception as error:
            self._reply_json(502, {"error": _safe_error_text(error)})

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/v1/audio/speech":
            self._handle_speech()
            return
        if parsed.path == "/v1/audio/transcriptions":
            self._handle_transcriptions(parsed.query)
            return
        self.start_reply(404)
        self.end_headers()
        self.finish_reply()

    def log_message(self, *_args):
        return


def serve(port=PORT, on_ready=None):
    server = ThreadingHTTPServer((HOST, int(port)), Handler)
    if on_ready:
        on_ready(server)
    print(f"pinkie voice server listening on {HOST}:{server.server_port}", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    serve()
