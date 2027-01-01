"""Tests for the unified cloud/local voice bridge and Windows cloud dictation."""

import importlib.util
import io
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parents[1]
TTS_PATH = REPO / "services/tts/edge_tts_server.py"
BRIDGE_PATH = REPO / "app/windows_bridge.py"
APP_DIR = str(REPO / "app")
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)


def _load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


TTS = _load_module("pinkie_voice_bridge_test_tts", TTS_PATH)
BRIDGE = _load_module("pinkie_voice_bridge_test_win", BRIDGE_PATH)
LOOPBACK = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _make_wav(duration_ms=250, sample_rate=16000):
    frames = b"\x01\x00\xff\x7f" * max(1, int(sample_rate * duration_ms / 1000 / 2))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(sample_rate)
        handle.writeframes(frames)
    return buf.getvalue()


class _FakeRelayState:
    def __init__(self):
        self.requests = []
        self.tts_status = 200
        self.tts_body = b"ID3" + (b"\x11" * 256)
        self.tts_ct = "audio/mpeg"
        self.stt_status = 200
        self.stt_body = json.dumps({"text": "今天天气真好。"}, ensure_ascii=False).encode("utf-8")


def _start_fake_relay():
    state = _FakeRelayState()

    class RelayHandler(BaseHTTPRequestHandler):
        def do_POST(self):
            size = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(size)
            state.requests.append({
                "path": self.path,
                "auth": self.headers.get("Authorization", ""),
                "content_type": self.headers.get("Content-Type", ""),
                "body": body,
            })
            if self.path == "/v1/audio/speech":
                self.send_response(state.tts_status)
                self.send_header("Content-Type", state.tts_ct)
                self.send_header("Content-Length", str(len(state.tts_body)))
                self.end_headers()
                self.wfile.write(state.tts_body)
                return
            if self.path == "/v1/audio/transcriptions":
                self.send_response(state.stt_status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(state.stt_body)))
                self.end_headers()
                self.wfile.write(state.stt_body)
                return
            self.send_response(404)
            self.end_headers()

        def log_message(self, *_args):
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), RelayHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread, state


class CloudVoiceBridgeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.config_path = Path(self.temp.name) / "openclaw.json"
        self.relay_server, self.relay_thread, self.relay = _start_fake_relay()
        self.relay_base = f"http://127.0.0.1:{self.relay_server.server_port}/v1"
        self.api_key = "sk-test-secret-token-987654"
        self._write_config(self.relay_base, self.api_key)

        self.tts_server = TTS.ThreadingHTTPServer(("127.0.0.1", 0), TTS.Handler)
        self.tts_thread = threading.Thread(target=self.tts_server.serve_forever, daemon=True)
        self.tts_thread.start()
        self.tts_base = f"http://127.0.0.1:{self.tts_server.server_port}"

        env_patch = {
            "OPENCLAW_CONFIG_PATH": str(self.config_path),
            "PINKIE_VOICE_MODE": "auto",
            "PINKIE_VOICE_API_KEY": "",
            "PINKIE_VOICE_BASE_URL": "",
        }
        self.env = mock.patch.dict(os.environ, env_patch, clear=False)
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tts_server.shutdown()
        self.tts_server.server_close()
        self.tts_thread.join(timeout=3)
        self.relay_server.shutdown()
        self.relay_server.server_close()
        self.relay_thread.join(timeout=3)
        self.temp.cleanup()

    def _write_config(self, base_url, api_key):
        payload = {"models": {"providers": {}}}
        if base_url or api_key:
            payload["models"]["providers"]["official"] = {
                "baseUrl": base_url,
                "apiKey": api_key,
            }
        self.config_path.write_text(json.dumps(payload), encoding="utf-8")

    def _request(self, method, path, body=None, headers=None):
        req = urllib.request.Request(
            f"{self.tts_base}{path}",
            data=body,
            method=method,
            headers=headers or {},
        )
        try:
            with LOOPBACK.open(req, timeout=5) as resp:
                return resp.status, dict(resp.headers.items()), resp.read()
        except urllib.error.HTTPError as err:
            return err.code, dict(err.headers.items()), err.read()

    def test_health_stays_minimal_and_status_reports_cloud(self):
        code, _headers, body = self._request("GET", "/health")
        self.assertEqual(code, 200)
        self.assertEqual(body, b'{"ok":true}')

        code, _headers, body = self._request("GET", "/v1/audio/status")
        self.assertEqual(code, 200)
        status = json.loads(body.decode("utf-8"))
        self.assertTrue(status["cloud"])
        self.assertEqual(status["tts"], "cloud")
        self.assertEqual(status["stt"], "cloud")

    def test_status_reports_local_when_logged_out_or_local_mode(self):
        self._write_config("", "")
        code, _headers, body = self._request("GET", "/v1/audio/status")
        self.assertEqual(code, 200)
        status = json.loads(body.decode("utf-8"))
        self.assertFalse(status["cloud"])
        self.assertEqual(status["tts"], "local")
        self.assertEqual(status["stt"], "native")

        self._write_config(self.relay_base, self.api_key)
        with mock.patch.dict(os.environ, {"PINKIE_VOICE_MODE": "local"}, clear=False):
            code, _headers, body = self._request("GET", "/v1/audio/status")
        status = json.loads(body.decode("utf-8"))
        self.assertFalse(status["cloud"])
        self.assertEqual(status["tts"], "local")
        self.assertEqual(status["stt"], "native")

    def test_speech_routes_chinese_to_murf_and_english_to_deepgram(self):
        code, headers, body = self._request(
            "POST",
            "/v1/audio/speech",
            json.dumps({"model": "auto", "voice": "zh-CN-XiaoyiNeural", "input": "你好，超级碧琪"}).encode("utf-8"),
            {"Content-Type": "application/json"},
        )
        self.assertEqual(code, 200)
        self.assertEqual(body, self.relay.tts_body)
        self.assertEqual(headers.get("X-Pinkie-Voice-Source"), "cloud")
        self.assertEqual(headers.get("X-Pinkie-Voice-Model"), "murf-gen2")
        sent = json.loads(self.relay.requests[-1]["body"].decode("utf-8"))
        self.assertEqual(sent["model"], "murf-gen2")
        self.assertNotIn("voice", sent)
        self.assertEqual(self.relay.requests[-1]["auth"], f"Bearer {self.api_key}")

        code, headers, _body = self._request(
            "POST",
            "/v1/audio/speech",
            json.dumps({"model": "auto", "voice": "zh-CN-XiaoyiNeural", "input": "Hello Super Pinkie"}).encode("utf-8"),
            {"Content-Type": "application/json"},
        )
        self.assertEqual(code, 200)
        self.assertEqual(headers.get("X-Pinkie-Voice-Model"), "deepgram-aura-2")
        sent_en = json.loads(self.relay.requests[-1]["body"].decode("utf-8"))
        self.assertEqual(sent_en["model"], "deepgram-aura-2")

    def test_speech_falls_back_to_edge_tts_when_cloud_fails(self):
        self.relay.tts_status = 503
        self.relay.tts_body = b'{"error":"upstream overloaded"}'
        self.relay.tts_ct = "application/json"

        with mock.patch.object(TTS, "synthesize_local", return_value=b"ID3-local-fallback") as local_mock:
            code, headers, body = self._request(
                "POST",
                "/v1/audio/speech",
                json.dumps({"input": "你好，自动回退测试"}).encode("utf-8"),
                {"Content-Type": "application/json"},
            )
        self.assertEqual(code, 200)
        self.assertEqual(body, b"ID3-local-fallback")
        self.assertEqual(headers.get("X-Pinkie-Voice-Source"), "edge-tts")
        local_mock.assert_called_once()

    def test_speech_local_override_skips_cloud(self):
        with mock.patch.object(TTS, "synthesize_local", return_value=b"ID3-forced-local") as local_mock:
            code, headers, body = self._request(
                "POST",
                "/v1/audio/speech",
                json.dumps({"model": "local", "input": "强制本地"}).encode("utf-8"),
                {"Content-Type": "application/json"},
            )
        self.assertEqual(code, 200)
        self.assertEqual(body, b"ID3-forced-local")
        self.assertEqual(headers.get("X-Pinkie-Voice-Source"), "edge-tts")
        self.assertEqual(len(self.relay.requests), 0)
        local_mock.assert_called_once()

    def test_transcriptions_wraps_raw_wav_and_returns_text(self):
        wav = _make_wav()
        code, headers, body = self._request(
            "POST",
            "/v1/audio/transcriptions",
            wav,
            {"Content-Type": "audio/wav"},
        )
        self.assertEqual(code, 200)
        self.assertEqual(headers.get("X-Pinkie-Voice-Source"), "cloud")
        result = json.loads(body.decode("utf-8"))
        self.assertEqual(result["text"], "今天天气真好。")
        self.assertEqual(result["model"], "deepgram-nova-3")

        upstream = self.relay.requests[-1]
        self.assertEqual(upstream["path"], "/v1/audio/transcriptions")
        self.assertEqual(upstream["auth"], f"Bearer {self.api_key}")
        self.assertIn("multipart/form-data; boundary=", upstream["content_type"])
        self.assertIn(b'name="model"\r\n\r\ndeepgram-nova-3', upstream["body"])
        self.assertIn(wav, upstream["body"])

    def test_transcriptions_multipart_preserves_binary_and_injects_default_model(self):
        binary_audio = b"RIFF\x00\xff\xfe\r\nDATA"
        boundary = "----TestBound123"
        multipart = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="clip.wav"\r\n'
            f"Content-Type: audio/wav\r\n\r\n".encode("utf-8")
            + binary_audio
            + f"\r\n--{boundary}--\r\n".encode("utf-8")
        )
        code, _headers, body = self._request(
            "POST",
            "/v1/audio/transcriptions",
            multipart,
            {"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body.decode("utf-8"))["text"], "今天天气真好。")
        upstream = self.relay.requests[-1]
        self.assertIn(binary_audio, upstream["body"])
        self.assertIn(b'name="model"\r\n\r\ndeepgram-nova-3', upstream["body"])

    def test_transcriptions_returns_503_when_logged_out(self):
        self._write_config("", "")
        code, _headers, body = self._request(
            "POST",
            "/v1/audio/transcriptions",
            _make_wav(),
            {"Content-Type": "audio/wav"},
        )
        self.assertEqual(code, 503)
        payload = json.loads(body.decode("utf-8"))
        self.assertEqual(payload.get("code"), "cloud_unavailable")

    def test_transcriptions_redacts_api_key_from_upstream_errors(self):
        self.relay.stt_status = 502
        self.relay.stt_body = f'{{"error":"bad key {self.api_key}"}}'.encode("utf-8")
        code, _headers, body = self._request(
            "POST",
            "/v1/audio/transcriptions",
            _make_wav(),
            {"Content-Type": "audio/wav"},
        )
        self.assertEqual(code, 502)
        text = body.decode("utf-8")
        self.assertNotIn(self.api_key, text)
        self.assertIn("[redacted]", text)

    def test_transcriptions_rejects_oversized_body_cleanly(self):
        code, headers, body = self._request(
            "POST",
            "/v1/audio/transcriptions",
            b"x" * 16,
            {"Content-Type": "audio/wav", "Content-Length": str(TTS.MAX_AUDIO_UPLOAD_BYTES + 1024)},
        )
        self.assertEqual(code, 413)
        self.assertEqual(headers.get("Connection", "").lower(), "close")
        self.assertIn("limit", body.decode("utf-8").lower())

    def test_windows_bridge_dictation_uses_cloud_stt(self):
        events = []

        class FakeWindow:
            def evaluate_js(self, code):
                prefix = "window.__laolaoNativeDictationUpdate?.("
                self.last = code
                if code.startswith(prefix) and code.endswith(")"):
                    events.append(json.loads(code[len(prefix):-1]))

        bridge = BRIDGE.NativeBridge(updater=None)
        bridge.attach(FakeWindow())
        wav = _make_wav()

        def fake_record(_stop_event, on_ready=None, max_seconds=90):
            if on_ready:
                on_ready()
            return wav

        with mock.patch.dict(os.environ, {"PINKIE_VOICE_LOCAL_URL": self.tts_base}, clear=False), \
             mock.patch.object(bridge, "_record_wav_winmm", side_effect=fake_record), \
             mock.patch.object(bridge, "_listen_sapi") as sapi_mock:
            bridge.start_dictation()
            bridge.dictation_thread.join(timeout=5)

        sapi_mock.assert_not_called()
        states = [item["state"] for item in events]
        self.assertEqual(states, ["recording", "transcribing", "idle"])
        self.assertEqual(events[-1]["transcript"], "今天天气真好。")

    def test_windows_bridge_dictation_falls_back_to_sapi_when_cloud_off(self):
        self._write_config("", "")
        bridge = BRIDGE.NativeBridge(updater=None)
        with mock.patch.dict(os.environ, {"PINKIE_VOICE_LOCAL_URL": self.tts_base}, clear=False), \
             mock.patch.object(bridge, "_record_wav_winmm") as winmm_mock, \
             mock.patch.object(bridge, "_listen_sapi") as sapi_mock:
            bridge.start_dictation()
            bridge.dictation_thread.join(timeout=5)

        winmm_mock.assert_not_called()
        sapi_mock.assert_called_once()

    def test_windows_bridge_dictation_falls_back_to_sapi_on_mic_open_error(self):
        bridge = BRIDGE.NativeBridge(updater=None)
        with mock.patch.dict(os.environ, {"PINKIE_VOICE_LOCAL_URL": self.tts_base}, clear=False), \
             mock.patch.object(bridge, "_record_wav_winmm", side_effect=OSError("no mic")), \
             mock.patch.object(bridge, "_listen_sapi") as sapi_mock, \
             mock.patch.object(BRIDGE, "append_log"):
            bridge.start_dictation()
            bridge.dictation_thread.join(timeout=5)

        sapi_mock.assert_called_once()

    def test_pcm_to_wav_header_is_valid_16khz_mono_16bit(self):
        pcm = b"\x00\x00\x10\x00" * 100
        wav_bytes = BRIDGE.NativeBridge._pcm_to_wav(pcm, sample_rate=16000)
        with wave.open(io.BytesIO(wav_bytes), "rb") as reader:
            self.assertEqual(reader.getnchannels(), 1)
            self.assertEqual(reader.getsampwidth(), 2)
            self.assertEqual(reader.getframerate(), 16000)
            self.assertEqual(reader.readframes(reader.getnframes()), pcm)


if __name__ == "__main__":
    unittest.main()
