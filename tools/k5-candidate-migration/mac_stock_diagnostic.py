"""Observe cleanup of the original isolated macOS smoke, without changing its verdict."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import time

if sys.platform != 'darwin' or os.environ.get('GITHUB_ACTIONS') != 'true':
    raise SystemExit('Only run on a disposable macOS GitHub Actions runner')
root = Path(os.environ['RUNNER_TEMP']).resolve(strict=True) / 'pinkie-mac-native-diagnostic'
root.mkdir(exist_ok=True)
spec = importlib.util.spec_from_file_location('pinkie_stock_smoke', Path(__file__).resolve().parents[2] / 'tools/macos-package/smoke_launch.py')
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)
original_launch, original_stop = smoke.launch, smoke.stop_owned
current = {}
report = {'phases': [], 'candidate_sha256': os.environ.get('PINKIE_NATIVE_CANDIDATE_SHA')}
receipt = root / 'stock-diagnostic-receipt.json'

def save():
    receipt.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')

def postconditions_healthy(phases):
    return bool(phases) and all(p['launcher_exit'] is None and p['gateway_ready'] and p['gateway_listening']
                                for p in phases)

def observed_gateway():
    # Same URL, timeout, response predicate and caught exceptions as the stock
    # gateway_up(); only bounded, non-sensitive state is added to the receipt.
    observation = {'phase': current.get('label', ''),
                   'seconds': round(time.monotonic() - current.get('started', time.monotonic()), 1)}
    try:
        with smoke.HTTP.open(smoke.GATEWAY + '/readyz', timeout=2) as response:
            body = json.load(response)
            ready = response.status == 200 and isinstance(body, dict) and body.get('ready') is True
            reason = 'response'
            observation.update(ready=ready, http_status=response.status,
                               body_is_object=isinstance(body, dict),
                               body_ready=body.get('ready') if isinstance(body, dict) and isinstance(body.get('ready'), bool) else None)
    except (OSError, ValueError) as error:
        ready = False
        wrapped = getattr(error, 'reason', None)
        reason = 'timeout' if isinstance(error, TimeoutError) or isinstance(wrapped, TimeoutError) else 'error'
        observation.update(ready=False, error_type=type(error).__name__, error_category=reason,
                           http_status=error.code if isinstance(getattr(error, 'code', None), int) else None,
                           errno=error.errno if isinstance(getattr(error, 'errno', None), int) else None)
        if observation['http_status'] == 503 and callable(getattr(error, 'read', None)):
            try:
                failure = json.loads(error.read(4096))
                if isinstance(failure, dict) and isinstance(failure.get('failing'), list):
                    allowed = {'gateway-draining', 'startup-sidecars', 'internal'}
                    observation['failure_reasons'] = sorted({value if value in allowed else 'other'
                                                             for value in failure['failing'][:16]
                                                             if isinstance(value, str)})
            except (OSError, ValueError, TypeError):
                observation['failure_reasons'] = ['unavailable']
    observation['duration'] = round(time.monotonic() - current['started'] - observation['seconds'], 2)
    samples = report.setdefault('gateway_observations', [])
    if len(samples) < 200:
        samples.append(observation)
    return ready, reason

def launch(package, profile, label, *, verify_features=False, timeout_allowance=None):
    current.update(label=label, profile=profile, started=time.monotonic(), allowance=timeout_allowance,
                   already_used=bool(timeout_allowance and timeout_allowance.used))
    try:
        value = original_launch(package, profile, label, verify_features=verify_features, timeout_allowance=timeout_allowance)
        current['passed'] = True
        return value
    except Exception as error:
        import traceback
        report['location'] = [(Path(f.filename).name, f.name, f.lineno) for f in traceback.extract_tb(error.__traceback__)[-6:]]
        reason = str(error)
        current['failure'] = next((name for name in ('native app did not stay up', 'native launcher exited',
                                  'bundled gateway/profile not ready', 'packaged features are missing',
                                  'native WebKit did not reach', 'fixture ports were already in use',
                                  'native launcher did not remain running') if name in reason), 'other')
        report['failure'] = {'phase': label, 'category': current['failure'], 'type': type(error).__name__}
        save()
        raise

def stop(process, owned):
    label, profile = current.get('label', ''), current.get('profile')
    data = {'phase': label, 'seconds': round(time.monotonic() - current.get('started', time.monotonic()), 1),
            'launcher_exit': process.poll(), 'gateway_ready': smoke.gateway_up(),
            'gateway_listening': smoke.gateway_listening(), 'log_categories': {}}
    allowance = current.get('allowance')
    data['authorized_timeout_used'] = bool(allowance and allowance.used and not current.get('already_used'))
    categories = {'traceback': 'traceback', 'bind_error': 'address already in use', 'eaddrinuse': 'eaddrinuse',
                  'permission': 'permission denied', 'killed': 'killed', 'exception': 'exception',
                  'fatal': 'fatal', 'error': 'error', 'restart': 'restart',
                  'dashboard_ready': 'pinkie-release-smoke: dashboard connected and model setup loaded'}
    if profile is not None:
        logs = [profile / f'{label}-launcher.log']
        for base in (profile / 'state/logs', profile / 'home/.openclaw/logs'):
            logs.extend(base / name for name in ('gateway.log', 'launcher.log', 'setup.log', 'guard.log'))
        for path in logs:
            if path.is_file() and path.stat().st_size <= 4_000_000:
                text = path.read_text(encoding='utf-8', errors='replace').lower()
                data['log_categories'][path.name] = sorted(name for name, needle in categories.items() if needle in text)
    report['phases'].append(data)
    save()
    if sys.exc_info()[0] is not None:
        for _ in range(4):
            time.sleep(1)
            data.setdefault('after_failure', []).append({'ready': smoke.gateway_up(), 'exit': process.poll()})
        save()
    return original_stop(process, owned)

smoke.launch = launch
smoke.stop_owned = stop
smoke.gateway_probe = observed_gateway
try:
    smoke.main()
    # Additional observation must never be ignored: if the app or endpoint is
    # no longer healthy immediately before cleanup, the acceptance is red.
    if not postconditions_healthy(report['phases']):
        raise RuntimeError('post-verification health observation failed')
    report['status'] = 'passed'
    save()
except Exception as error:
    report.setdefault('failure', {'phase': current.get('label', ''), 'category': 'other', 'type': type(error).__name__})
    report['status'] = 'failed'
    save()
    print('Original native smoke failed; see the bounded diagnostic receipt', flush=True)
    raise SystemExit(1)
