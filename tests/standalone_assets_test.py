"""Static service routes work independently of any Control-UI injection tree."""
import http.client
import importlib.util
import mimetypes
from pathlib import Path
import shutil
import tempfile
import threading
import unittest
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
ASSETS = {
    'party': {
        '/party-motion.js': 'party-motion.js',
        '/usage-stats.js': 'usage-stats.js',
        '/usage-stats.css': 'usage-stats.css',
    },
    'roundtable': {
        '/dom-watch.js': 'dom-watch.js',
        '/whiteboard.js': 'whiteboard.js',
        '/whiteboard.css': 'whiteboard.css',
        '/laolao-rich-chart.js': 'laolao-rich-chart.js',
    },
}



def load(name):
    spec = importlib.util.spec_from_file_location('standalone_' + name, ROOT / 'services' / name / 'server.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class StandaloneAssetsTests(unittest.TestCase):
    def _requests(self, module, fixture, routes, expected):
        with patch.object(module, 'ROOT', fixture):
            server = module.ThreadingHTTPServer(('127.0.0.1', 0), module.Handler)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                for url, name in routes.items():
                    with self.subTest(url=url):
                        conn = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=5)
                        try:
                            conn.request('GET', url)
                            res = conn.getresponse()
                            self.assertEqual(200, res.status, url)
                            self.assertEqual(mimetypes.guess_type(name)[0], res.getheader('Content-Type'))
                            self.assertEqual(expected[name], res.read(), url)
                            self.assertEqual('nosniff', res.getheader('X-Content-Type-Options'))
                        finally:
                            conn.close()
                for url in ('/assets.zip', '/assets/../server.py', '/laolao-dom-watch.js'):
                    conn = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=5)
                    try:
                        conn.request('GET', url)
                        res = conn.getresponse()
                        self.assertEqual(404, res.status, url)
                        res.read()
                    finally:
                        conn.close()
            finally:
                server.shutdown()
                server.server_close()
                worker.join(timeout=5)

    def test_source_layout_without_injections(self):
        for service, routes in ASSETS.items():
            module = load(service)
            with tempfile.TemporaryDirectory() as tmp:
                fixture = Path(tmp)
                dest = fixture / 'ui' / service / 'assets'
                dest.mkdir(parents=True)
                expected = {}
                for name in routes.values():
                    expected[name] = (ROOT / 'ui' / service / 'assets' / name).read_bytes()
                    (dest / name).write_bytes(expected[name])
                self.assertFalse((fixture / 'ui/injections').exists())
                self._requests(module, fixture, routes, expected)

    def test_flat_hotfix_pack_matches_sources_and_wins_over_old_nested_copy(self):
        for service, routes in ASSETS.items():
            module = load(service)
            source_dir = ROOT / 'ui' / service
            expected = {name: (source_dir / 'assets' / name).read_bytes() for name in routes.values()}
            with ZipFile(source_dir / 'assets.zip') as pack:
                self.assertEqual(set(expected), set(pack.namelist()))
                self.assertEqual(expected, {name: pack.read(name) for name in pack.namelist()})
            with tempfile.TemporaryDirectory() as tmp:
                fixture = Path(tmp)
                dest = fixture / 'ui' / service
                dest.mkdir(parents=True)
                # The existing Mac hotfix copier copies only flat regular files.
                shutil.copyfile(source_dir / 'assets.zip', dest / 'assets.zip')
                self._requests(module, fixture, routes, expected)
                # A second hotfix must not be masked by stale nested files from
                # an older bundled source tree.
                (dest / 'assets').mkdir()
                for name in expected:
                    (dest / 'assets' / name).write_bytes(b'stale')
                self._requests(module, fixture, routes, expected)


if __name__ == '__main__':
    unittest.main()
