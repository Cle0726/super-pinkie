"""The Mac readiness observer must preserve the stock readiness predicate."""
import ast
import io
import json
from pathlib import Path
import time
from types import SimpleNamespace
import unittest
from urllib.error import HTTPError

class MacStockDiagnosticTests(unittest.TestCase):
    def test_postcondition_cannot_ignore_a_late_failure(self):
        path = Path(__file__).resolve().parents[1] / 'tools/k5-candidate-migration/mac_stock_diagnostic.py'
        tree = ast.parse(path.read_text(encoding='utf-8'))
        node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'postconditions_healthy')
        ns = {}
        exec(compile(ast.Module(body=[node], type_ignores=[]), '<postcondition>', 'exec'), ns)
        check = ns['postconditions_healthy']
        good = {'launcher_exit': None, 'gateway_ready': True, 'gateway_listening': True}
        self.assertFalse(check([]))
        self.assertTrue(check([good, good]))
        self.assertFalse(check([good, {**good, 'gateway_ready': False}]))
        self.assertFalse(check([good, {**good, 'launcher_exit': 0}]))

    def test_observer_matches_stock_ready_and_keeps_only_numeric_error_details(self):
        path = Path(__file__).resolve().parents[1] / 'tools/k5-candidate-migration/mac_stock_diagnostic.py'
        tree = ast.parse(path.read_text(encoding='utf-8'))
        node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'observed_gateway')
        class Response(io.BytesIO):
            def __init__(self, body, status=200):
                super().__init__(body)
                self.status = status
        outcomes = iter([Response(b'{"ready":true}'), Response(b'{"ready":false}'),
                         HTTPError('http://secret.invalid', 503, 'private text', {},
                                   io.BytesIO(b'{"ready":false,"failing":["gateway-draining","synthetic-secret"]}'))])
        def open_response(url, timeout):
            self.assertEqual(url, 'http://127.0.0.1:18789/readyz')
            self.assertEqual(timeout, 2)
            item = next(outcomes)
            if isinstance(item, Exception):
                raise item
            return item
        report = {}
        ns = {'smoke': SimpleNamespace(HTTP=SimpleNamespace(open=open_response), GATEWAY='http://127.0.0.1:18789'),
              'time': time, 'current': {'label': 'fresh', 'started': time.monotonic()}, 'report': report, 'json': json}
        exec(compile(ast.Module(body=[node], type_ignores=[]), '<observer>', 'exec'), ns)
        self.assertEqual([ns['observed_gateway']() for _ in range(3)],
                         [(True, 'response'), (False, 'response'), (False, 'error')])
        observations = report['gateway_observations']
        self.assertEqual(observations[-1]['http_status'], 503)
        self.assertEqual(observations[-1]['error_type'], 'HTTPError')
        self.assertEqual(observations[-1]['failure_reasons'], ['gateway-draining', 'other'])
        self.assertNotIn('secret', json.dumps(observations))

if __name__ == '__main__':
    unittest.main()
