import importlib.util
from pathlib import Path
import unittest
from unittest import mock
from urllib.error import URLError


SCRIPT = Path(__file__).resolve().parents[1] / 'tools/macos-package/smoke_launch.py'
spec = importlib.util.spec_from_file_location('macos_candidate_launch_smoke', SCRIPT)
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


class MacCandidateSmokeTests(unittest.TestCase):
    def test_follows_exact_descendants_without_claiming_reused_pids(self):
        owned = {50: 'launcher start'}
        self.assertEqual(smoke.owned_processes(owned, {
            50: (10, 'launcher start'), 70: (50, 'gateway start'),
            72: (70, 'helper start'), 80: (20, 'unrelated start'),
        }), {50, 70, 72})
        self.assertEqual(smoke.owned_processes(owned, {
            50: (15, 'reused launcher pid'), 70: (1, 'gateway start'),
            72: (70, 'helper start'), 90: (70, 'new descendant'),
            80: (20, 'unrelated start'), 100: (50, 'unrelated child'),
        }), {70, 72, 90})

    def test_one_explicit_timeout_requires_four_healthy_checks_and_is_shared(self):
        process = mock.Mock()
        process.poll.return_value = None
        allowance = smoke.OneTimeoutAllowance()
        samples = [(False, 'timeout')] + [(True, 'response')] * 4
        with mock.patch.object(smoke, 'gateway_probe', side_effect=samples), \
             mock.patch.object(smoke.time, 'sleep') as sleep:
            self.assertTrue(smoke.confirm_gateway_still_running(process, allowance))
            self.assertTrue(allowance.used)
            self.assertEqual(sleep.call_count, 4)
        # The same allowance cannot forgive another timeout in the upgrade phase.
        with mock.patch.object(smoke, 'gateway_probe', return_value=(False, 'timeout')):
            self.assertFalse(smoke.confirm_gateway_still_running(process, allowance))

    def test_recovery_is_opt_in_and_never_forgives_other_failures_or_exit(self):
        process = mock.Mock()
        process.poll.return_value = None
        with mock.patch.object(smoke, 'gateway_probe', return_value=(False, 'timeout')):
            self.assertFalse(smoke.confirm_gateway_still_running(process))
        allowance = smoke.OneTimeoutAllowance()
        with mock.patch.object(smoke, 'gateway_probe', return_value=(False, 'error')):
            self.assertFalse(smoke.confirm_gateway_still_running(process, allowance))
            self.assertFalse(allowance.used)
        with mock.patch.object(smoke, 'gateway_probe', side_effect=[(False, 'timeout'), (True, 'response'), (False, 'error')]), \
             mock.patch.object(smoke.time, 'sleep'):
            self.assertFalse(smoke.confirm_gateway_still_running(process, allowance))
        process.poll.return_value = 1
        with mock.patch.object(smoke, 'gateway_probe') as probe:
            self.assertFalse(smoke.confirm_gateway_still_running(process, smoke.OneTimeoutAllowance()))
            probe.assert_not_called()

    def test_probe_distinguishes_only_real_timeouts(self):
        with mock.patch.object(smoke.HTTP, 'open', side_effect=TimeoutError('fixture')):
            self.assertEqual(smoke.gateway_probe(), (False, 'timeout'))
        with mock.patch.object(smoke.HTTP, 'open', side_effect=URLError(TimeoutError('fixture'))):
            self.assertEqual(smoke.gateway_probe(), (False, 'timeout'))
        with mock.patch.object(smoke.HTTP, 'open', side_effect=URLError('not a timeout')):
            self.assertEqual(smoke.gateway_probe(), (False, 'error'))
