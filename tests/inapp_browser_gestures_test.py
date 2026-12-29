"""Cancellation and late WebView2 errors without global input or a running desktop."""
import json
from pathlib import Path
import sys
import time
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
from inapp_browser_gestures import drag, independent  # noqa: E402


class BoundedGesture(unittest.TestCase):
    def setUp(self):
        self.trace = []
        self.cancelled = set()
        self.core = SimpleNamespace(CallDevToolsProtocolMethodAsync=self.dispatch)
        self.tab = SimpleNamespace(core=self.core, nav_id=1, desk=None)
        self.identity = (self.core, 1, None)
        self.after = lambda event: None

    def dispatch(self, method, payload):
        self.assertEqual(method, 'Input.dispatchMouseEvent')
        event = json.loads(payload)
        self.trace.append(event)
        return event

    def _on_ui(self, fn):
        return fn()

    def _await(self, event, timeout):
        self.after(event)

    def _show_pointer(self, *args):
        pass

    def _run_control(self, tab, params, deadline):
        return {'stable': True}

    def perform(self, timeout=2, **fields):
        drag(self, self.tab, dict(action='drag', id='g', durationMs=100, **fields),
             dict(x=10, y=10, to=dict(x=70, y=40)), time.monotonic()+timeout, self.identity)

    def test_independent_input_releases_only_once_on_lost_receipt(self):
        self.tab.desk = SimpleNamespace(check=lambda: None, interrupted=False, dialog=False)
        up = dict(method='dispatchMouseEvent', params={'type': 'mouseReleased'})
        down = dict(method='dispatchMouseEvent', params={'type': 'mousePressed'}, release=up)
        self._retrying = lambda *args: {'events': [down, up]}
        for fail_at in ('mousePressed', 'mouseReleased'):
            self.trace.clear()

            def fail(event):
                if event['type'] == fail_at:
                    raise TimeoutError('lost receipt')
            self.after = fail
            with self.assertRaises(TimeoutError):
                independent(self, self.tab, {'action': 'drag'}, time.monotonic()+2)
            self.assertEqual([e['type'] for e in self.trace], ['mousePressed', 'mouseReleased'])

    def test_html_drag_cancels_after_interrupted_motion_but_never_repeats_drop(self):
        self.tab.desk = SimpleNamespace(check=lambda: None, interrupted=False, dialog=False)
        def drag_event(kind):
            return dict(method='dispatchDragEvent', params={'type': kind})
        enter = dict(drag_event('dragEnter'), release=drag_event('dragCancel'))
        self._retrying = lambda *args: {'events': [enter, drag_event('dragOver'), drag_event('drop')]}
        self.core.CallDevToolsProtocolMethodAsync = lambda method, payload: json.loads(payload)['type']
        for interrupted, expected in [('dragOver', 'dragCancel'), ('drop', 'drop')]:
            self.trace.clear()
            def fail(kind):
                self.trace.append(kind)
                if kind == interrupted:
                    raise TimeoutError('lost receipt')
            self.after = fail
            with self.assertRaises(TimeoutError):
                independent(self, self.tab, {'action': 'drag'}, time.monotonic()+2)
            self.assertEqual(self.trace, ['dragEnter', 'dragOver', expected])

    def test_independent_input_requires_verified_text(self):
        self.tab.desk = SimpleNamespace(check=lambda: None, interrupted=False, dialog=False)
        self._retrying = lambda *args: {'events': [{'method': 'insertText', 'params': {'text': 'abc'}}], 'ref': 'a'}
        self.core.CallDevToolsProtocolMethodAsync = lambda method, payload: self.trace.append(method)
        with self.assertRaisesRegex(RuntimeError, '预期文本'):
            independent(self, self.tab, {'action': 'type', 'text': 'abc'}, time.monotonic()+2)
        self.assertEqual(self.trace, ['Input.insertText'])

    def test_invalid_hold_never_moves(self):
        for value in (True, -1, 5001, 0.2, '600', None):
            with self.assertRaises(ValueError):
                self.perform(holdMs=value)
        self.assertFalse(self.trace)

    def test_insufficient_budget_never_presses(self):
        with self.assertRaises(TimeoutError):
            self.perform(holdMs=4000)
        self.assertEqual([e['buttons'] for e in self.trace], [0])

    def test_cancel_and_navigation_after_press_only_release(self):
        for fault in ('cancel', 'navigate', 'ack'):
            with self.subTest(fault=fault):
                self.tab.nav_id = 1
                self.trace.clear()
                self.cancelled.clear()

                def interrupt(event):
                    if event['type'] == 'mousePressed':
                        if fault == 'cancel':
                            self.cancelled.add('g')
                        elif fault == 'navigate':
                            self.tab.nav_id += 1
                        else:
                            raise TimeoutError('lost ack')

                self.after = interrupt
                with self.assertRaises((RuntimeError, TimeoutError)):
                    self.perform(holdMs=900)
                self.assertEqual([e['type'] for e in self.trace],
                                 ['mouseMoved', 'mousePressed', 'mouseReleased'])
                self.assertEqual([e['buttons'] for e in self.trace], [0, 1, 0])

    def test_mid_motion_failure_only_releases_at_last_move(self):
        def fail(event):
            if event['type'] == 'mouseMoved' and event['buttons'] == 1:
                raise RuntimeError('interrupted')
        self.after = fail
        with self.assertRaisesRegex(RuntimeError, 'interrupted'):
            self.perform()
        self.assertEqual(len(self.trace), 4)
        self.assertEqual(self.trace[-1]['type'], 'mouseReleased')
        self.assertEqual(self.trace[-1]['x'], self.trace[-2]['x'])
        self.assertLess(self.trace[-1]['x'], 70)

    def test_core_replaced_before_press_never_receives_input(self):
        self.tab.core = None
        with self.assertRaises(RuntimeError):
            self.perform()
        self.assertFalse(self.trace)

    def test_lost_release_receipt_not_replayed(self):
        def fail(event):
            if event['type'] == 'mouseReleased':
                raise TimeoutError('lost ack')
        self.after = fail
        with self.assertRaises(TimeoutError):
            self.perform()
        self.assertEqual(sum(e['type'] == 'mouseReleased' for e in self.trace), 1)
