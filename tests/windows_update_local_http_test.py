"""Release checks, signed staging and Range failover on a loopback-only HTTP server."""
import functools
import hashlib
import http.server
import json
import os
from pathlib import Path
import re
import shutil
import socket
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import urllib.request

from app import windows_desktop as desktop
try:
    from guard_update_signature_test import GUARD, NODE, keypair, signed_latest
except ImportError:
    from tests.guard_update_signature_test import GUARD, NODE, keypair, signed_latest

SAMPLE = desktop.update_routes.SAMPLE
CUT = 2 * SAMPLE
OFFICIAL, BUCKET, PROXY = "github.com", "bucket.example", "proxy.example"


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        case = self.server.case
        host, path = self.path[1:].split("/", 1)
        requested = self.headers.get("Range", "")
        case.requests.append((host, path, requested))
        if path.endswith("latest.json"):
            if host == BUCKET:
                time.sleep(case.manifest_delay)
            body = case.docs.get(host)
            if body is None:
                self.send_error(503)
                return
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        probe = requested == f"bytes=0-{SAMPLE - 1}"
        behavior = case.behavior.get(host, "ok")
        if behavior == "down" or (behavior == "blocked" and not probe):
            self.send_error(503)
            return
        if probe and host == OFFICIAL:
            time.sleep(.2)
        payload = case.payloads[path.split("/")[-1]]
        match = re.fullmatch(r"bytes=(\d+)-(\d*)", requested)
        start = int(match[1]) if match else 0
        end = int(match[2]) if match and match[2] else len(payload) - 1
        self.send_response(206 if match else 200)
        if match:
            self.send_header("Content-Range", f"bytes {start}-{end}/{len(payload)}")
        self.send_header("Content-Length", str(end + 1 - start))
        if behavior == "html":
            self.send_header("Content-Type", "text/html")
        self.end_headers()
        try:
            if match and match[2]:
                self.wfile.write(payload[start:end + 1])
            elif behavior == "cut":
                self.wfile.write(payload[start:start + CUT])
            elif behavior == "slow":
                for pos in range(start, end + 1, 4096):
                    self.wfile.write(payload[pos:pos + 4096])
                    time.sleep(.125)
            else:
                self.wfile.write(payload[start:end + 1])
        except OSError:
            pass  # Losing probes and rejected responses are intentionally closed.


@unittest.skipUnless(NODE, "node required for signed release fixtures")
class LocalUpdate(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.enterContext(patch.dict(os.environ, PINKIE_STATE_ROOT=str(root / "state")))
        (root / "VERSION").write_text("2.5.58")
        (root / "build-info.json").write_text('{"guard":true}')
        (root / "installer/guard").mkdir(parents=True)
        shutil.copy(GUARD, root / "installer/guard/guard.mjs")
        (root / "update-mirrors.json").write_text(json.dumps({
            "bucket": "https://bucket.example/releases",
            "proxies": ["https://offline.invalid/", "https://proxy.example/"],
        }))
        pem, public = keypair(root)
        self.enterContext(patch.object(desktop, "verify_signed_latest",
            functools.partial(desktop.verify_signed_latest, public_key=public)))
        self.payloads, self.manifests = {}, {}
        for version in ("2.5.59", "2.5.60"):
            name = f"super-pinkie-windows-{version}.exe"
            data = b"MZ" + version.encode() * 200000
            self.payloads[name] = data
            entry = {"sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}
            doc = signed_latest(root, pem, {"version": version, "commit": "a" * 40, "assets": {name: entry}})
            self.manifests[version] = json.dumps(doc).encode()
        self.docs = {OFFICIAL: self.manifests["2.5.59"], PROXY: b"<html>login</html>",
                     BUCKET: self.manifests["2.5.60"]}
        self.behavior = {PROXY: "down"}
        self.manifest_delay = .04
        self.requests, self.dns = [], []
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.case = self
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, args=(.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

        def local(req, timeout):
            if req.host == "offline.invalid":
                self.dns.append(req.selector)
                raise urllib.error.URLError(socket.gaierror(socket.EAI_NONAME, "no such domain"))
            url = f"http://127.0.0.1:{server.server_port}/{req.host}{req.selector}"
            return opener.open(urllib.request.Request(url, headers=dict(req.header_items())), timeout=timeout)

        self.updater = desktop.WindowsUpdater(root, opener=local, executable=root / "test.exe")

    def transfers(self):
        return [(host, value) for host, path, value in self.requests
                if path.endswith(".exe") and (not value or value.endswith("-"))]

    def test_default_picks_newest_signed_manifest_and_fastest_package(self):
        self.manifest_delay = 1.05  # an older update arrives first
        self.assertEqual(self.updater.check()["version"], "2.5.60")
        self.assertTrue(self.dns)
        self.assertIn((BUCKET, "releases/latest.json", ""), self.requests)
        self.assertTrue(self.updater.prepare()["ready"])
        name = "super-pinkie-windows-2.5.60.exe"
        self.assertIn((BUCKET, f"releases/v2.5.60/{name}", ""), self.requests)
        self.assertEqual(self.transfers(), [(BUCKET, "")])
        self.assertEqual(self.updater.prepared["payload"].read_bytes(), self.payloads[name])

    def test_explicit_official_probe_works_but_full_transfer_fails(self):
        self.behavior[OFFICIAL] = "blocked"
        self.assertTrue(self.updater.prepare(route="official")["ready"])
        self.assertEqual(self.transfers(), [(OFFICIAL, ""), (BUCKET, "")])

    def test_official_manifest_available_but_no_package_even_for_a_probe(self):
        self.docs[OFFICIAL] = self.manifests["2.5.60"]
        self.behavior[OFFICIAL] = "down"
        self.assertTrue(self.updater.prepare()["ready"])
        self.assertEqual(self.transfers(), [(BUCKET, "")])
        self.assertTrue(any(host == OFFICIAL and path.endswith(".exe") and value
                            for host, path, value in self.requests))

    def test_interrupted_default_download_resumes_on_another_host(self):
        self.behavior[BUCKET] = "cut"
        self.assertTrue(self.updater.prepare()["ready"])
        self.assertEqual(self.transfers(), [(BUCKET, ""), (OFFICIAL, f"bytes={CUT}-")])

    def test_a_proxy_that_keeps_cutting_is_resumed_until_done(self):
        self.behavior.update({BUCKET: "cut", OFFICIAL: "down"})
        with patch.object(desktop.update_routes, "REQUEUE", CUT):
            self.assertTrue(self.updater.prepare()["ready"])
        resumed = [value for host, value in self.transfers() if host == BUCKET]
        self.assertEqual(resumed, [""] + [f"bytes={CUT * n}-" for n in range(1, len(resumed))])
        self.assertGreater(len(resumed), 2)

    def test_sustained_slowdown_uses_fresh_range_then_switches_only_once(self):
        self.behavior[BUCKET] = "slow"
        self.assertEqual(desktop.update_routes.SLOW_WINDOW, 30)
        with patch.object(desktop.update_routes, "SLOW_WINDOW", .25):
            self.assertTrue(self.updater.prepare()["ready"])
        first, second = self.transfers()
        self.assertEqual(first, (BUCKET, ""))
        self.assertEqual(second[0], OFFICIAL)
        self.assertRegex(second[1], r"^bytes=[1-9]\d*-$")
        self.assertTrue(any(host == OFFICIAL and value.startswith(second[1]) and value != second[1]
                            for host, _, value in self.requests))

    def test_two_releases_never_splice_a_different_package(self):
        self.docs[BUCKET] = self.manifests["2.5.59"]
        self.behavior.update({BUCKET: "cut", OFFICIAL: "down"})
        with self.assertRaises(ValueError):
            self.updater.prepare()
        self.assertIsNone(self.updater.prepared)
        self.docs[BUCKET] = self.manifests["2.5.60"]
        self.behavior[BUCKET] = "ok"
        self.assertEqual(self.updater.prepare()["version"], "2.5.60")
        self.assertEqual(self.transfers()[-1], (BUCKET, ""))
        self.docs[BUCKET] = self.manifests["2.5.59"]
        self.assertEqual(self.updater.check(force=True)["version"], "2.5.60")

    def test_all_failed_and_html_are_retryable_never_ready(self):
        self.behavior.update({BUCKET: "html", OFFICIAL: "down"})
        bridge = desktop.NativeBridge(self.updater)
        self.assertTrue(bridge.prepare_update()["temporaryError"])
        self.assertIsNone(self.updater.prepared)
        self.docs.clear()
        self.assertTrue(self.updater.check(force=True)["temporaryError"])
        self.assertFalse(self.updater.prepare()["ready"])
        self.assertIsNone(self.updater.prepared)
