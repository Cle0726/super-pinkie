"""Synthetic mirrors only; no installed data, downloads, or desktop required."""
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from urllib.parse import urlparse

from app import windows_desktop as desktop

SAMPLE = desktop.update_routes.SAMPLE
PAYLOAD = b'MZ' + bytes(range(256)) * 5000
DIGEST = hashlib.sha256(PAYLOAD).hexdigest()
CUT = 2 * SAMPLE


def manifest(version='9.0.0', digest=DIGEST):
    return {'version': version, 'assets': {f'super-pinkie-windows-{version}.exe':
                                         {'size': len(PAYLOAD), 'sha256': digest}}}


class Body(io.BytesIO):
    def __init__(self, data, start=None, total=len(PAYLOAD), length=None):
        super().__init__(data)
        self.status = 200 if start is None else 206
        self.headers = {'Content-Length': str(length if length else len(data))}
        if start is not None:
            self.headers['Content-Range'] = f'bytes {start}-{start + len(data) - 1}/{total}'


class MirrorRace(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.enterContext(patch.dict(os.environ, PINKIE_STATE_ROOT=str(self.root / 'state')))
        (self.root / 'VERSION').write_text('2.5.55')
        (self.root / 'update-mirrors.json').write_text(json.dumps(
            {'proxies': ['https://slow.example/', 'https://fast.example/']}))
        (self.root / 'build-info.json').write_text('{"guard":true}')
        self.downloads = []
        self.docs = {'slow.example': manifest(), 'fast.example': manifest()}
        self.verify = self.enterContext(patch.object(desktop, 'verify_signed_latest',
            side_effect=lambda root, doc, name, sha: sha == DIGEST))
        self.answer = lambda host, offset: Body(PAYLOAD)
        self.updater = desktop.WindowsUpdater(self.root, opener=self.open, executable=self.root / 'app.exe')

    def open(self, req, timeout):
        host = urlparse(req.full_url).hostname
        if req.full_url.endswith('latest.json'):
            return Body(json.dumps(self.docs[host]).encode())
        offset = req.get_header('Range')
        if offset == f'bytes=0-{SAMPLE - 1}':
            if host == 'slow.example':
                time.sleep(.12)
            return Body(PAYLOAD[:SAMPLE], 0)
        self.downloads.append((host, offset))
        return self.answer(host, offset)

    def test_fastest_package_host_then_resume_same_signed_file_on_another_host(self):
        def answer(host, offset):
            if host == 'fast.example':
                return Body(PAYLOAD[:CUT], length=len(PAYLOAD))
            return Body(PAYLOAD[CUT:], CUT)
        self.answer = answer
        self.assertTrue(self.updater.prepare(route='mirror')['ready'])
        self.assertEqual(self.downloads, [('fast.example', None), ('slow.example', f'bytes={CUT}-')])
        self.assertEqual(self.updater.prepared['payload'].read_bytes(), PAYLOAD)

    def test_corrupt_package_restarts_on_next_host_without_installing_it(self):
        self.answer = lambda host, offset: Body(b'!' * len(PAYLOAD) if host == 'fast.example' else PAYLOAD)
        self.assertTrue(self.updater.prepare(route='mirror')['ready'])
        self.assertEqual(self.downloads, [('fast.example', None), ('slow.example', None)])
        self.assertEqual(self.updater.prepared['sha256'], DIGEST)

    def test_bad_prefix_cannot_poison_a_clean_retry(self):
        self.answer = lambda host, offset: (Body(b'!' * CUT, length=len(PAYLOAD)) if host == 'fast.example'
                                              else Body(PAYLOAD[CUT:], CUT) if offset else Body(PAYLOAD))
        self.assertTrue(self.updater.prepare(route='mirror')['ready'])
        self.assertEqual(self.downloads[-1], ('slow.example', None))

    def test_bogus_newer_manifest_cannot_override_signed_version(self):
        self.docs['fast.example'] = manifest('99.0', '0' * 64)
        self.assertEqual(self.updater.check(True, 'mirror')['version'], '9.0.0')
        self.docs['slow.example'] = manifest('8.0', '0' * 64)
        self.assertFalse(self.updater.prepare(route='mirror')['ready'])
        self.assertFalse(self.downloads)

    def test_stale_first_reply_and_hung_route_do_not_block_parallel_check(self):
        original = self.open
        first = threading.Event()
        release = threading.Event()
        def opener(req, timeout):
            if 'slow.example' in req.full_url:
                first.set()
                return Body(json.dumps(manifest('2.5.55')).encode())
            if 'stuck.example' in req.full_url:
                release.wait(5)
                raise TimeoutError
            first.wait(1)
            return original(req, timeout)
        self.updater.mirrors.append({'manifest':'https://stuck.example/latest.json'})
        self.updater.trusted_hosts.add('stuck.example')
        self.updater.opener = opener
        started = time.monotonic()
        try:
            self.assertTrue(self.updater.check(True, 'mirror')['available'])
            self.assertLess(time.monotonic() - started, 4)
        finally:
            release.set()

    def test_first_network_round_can_fail_without_a_second_click(self):
        original = self.open
        attempts = {}
        def opener(req, timeout):
            if req.full_url not in attempts:
                attempts[req.full_url] = True
                raise TimeoutError
            return original(req, timeout)
        self.updater.opener = opener
        self.assertEqual(self.updater.check(True, 'mirror')['version'], '9.0.0')

    def test_bridge_does_not_treat_the_inferred_route_as_an_explicit_choice(self):
        bridge = desktop.NativeBridge(self.updater)
        for route, saved, expected in [('official', None, None), ('mirror', None, None),
                                       ('official', 'official', 'official'), ('mirror', 'mirror', 'mirror'),
                                       ('mirror', 'official', None)]:
            with self.subTest(route=route, saved=saved), patch.object(self.updater, 'prepare') as prepare:
                bridge._window = unittest.mock.Mock()
                bridge._window.evaluate_js.return_value = saved
                prepare.return_value = {'ready': False}
                bridge.prepare_update(route)
                self.assertEqual(prepare.call_args.kwargs['route'], expected)

    def test_wrong_sized_or_misnamed_offers_cannot_reach_the_package(self):
        for size in [0, True, '1200000', desktop.update_routes.MAX_PACKAGE + 1]:
            doc = manifest()
            doc['assets'][next(iter(doc['assets']))]['size'] = size
            self.docs = {'slow.example': doc, 'fast.example': {**manifest(), 'version': '10.0.0'}}
            self.assertFalse(self.updater.prepare()['ready'])
            self.assertFalse(self.downloads)

    def test_unusable_resume_probe_does_not_interrupt_a_slow_source(self):
        # The default answer returns 200 with the whole file, even for Range requests.
        with patch.object(desktop.update_routes, 'SLOW_WINDOW', 0), \
                patch.object(desktop.update_routes, 'SLOW_RATE', 10**15):
            self.assertTrue(self.updater.prepare(route='mirror')['ready'])
        self.assertEqual([(host, offset) for host, offset in self.downloads if not offset], [('fast.example', None)])
        self.assertTrue(any(offset for _, offset in self.downloads))

    def test_shipped_routes_are_unique_and_https_and_preserve_old_package_formats(self):
        routes = desktop.update_mirrors(Path(__file__).resolve().parents[1])
        self.assertGreaterEqual(len(routes), 6)
        self.assertEqual(len({route['manifest'] for route in routes}), len(routes))
        for route in routes:
            self.assertTrue(route['manifest'].startswith('https://'))
            for suffix in ('.exe', '-portable.zip'):
                name = 'super-pinkie-windows-2.5.56' + suffix
                self.assertTrue(route['asset']('2.5.56', name).endswith('/v2.5.56/' + name))
