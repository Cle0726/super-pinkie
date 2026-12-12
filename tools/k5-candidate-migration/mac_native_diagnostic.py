"""Retry the exact failed signed Mac candidate with bounded synthetic diagnostics."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

if sys.platform != 'darwin' or os.environ.get('GITHUB_ACTIONS') != 'true':
    raise SystemExit('Only run on a disposable macOS GitHub Actions runner')
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import importlib.util
spec = importlib.util.spec_from_file_location('pinkie_native_smoke', Path(__file__).resolve().parents[2] / 'tools/macos-package/smoke_launch.py')
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)

root = Path(os.environ['RUNNER_TEMP']).resolve(strict=True) / 'pinkie-mac-native-diagnostic'
candidate = (root / 'candidate').resolve(strict=True)
if not candidate.is_relative_to(Path(os.environ['RUNNER_TEMP']).resolve(strict=True)):
    raise SystemExit('Candidate is outside the disposable runner directory')
events = []
clock = [time.monotonic()]
current = ['']
def event(kind, **data):
    if len(events) < 160:
        events.append({'phase': current[0], 'seconds': round(time.monotonic() - clock[0], 1), 'kind': kind, **data})

original_popen = subprocess.Popen
original_gateway = smoke.gateway_up
original_stop = smoke.stop_owned
last_gateway = [None]

def popen(*args, **kwargs):
    process = original_popen(*args, **kwargs)
    command = args[0] if args else kwargs.get('args', [])
    if isinstance(command, (list, tuple)) and command and str(command[0]).endswith('/Contents/MacOS/Launcher'):
        original_poll = process.poll
        last = [object()]
        def poll():
            result = original_poll()
            if result != last[0]:
                last[0] = result
                event('launcher_poll', alive=result is None, exit_code=result)
            return result
        process.poll = poll
    return process

def gateway():
    result = original_gateway()
    if result != last_gateway[0]:
        last_gateway[0] = result
        event('gateway_ready', ready=result)
    return result

def stop(process, owned):
    event('cleanup_start', launcher_alive=process.poll() is None, gateway_ready=original_gateway())
    return original_stop(process, owned)

smoke.subprocess.Popen = popen
smoke.gateway_up = gateway
smoke.stop_owned = stop

categories = {'traceback': 'traceback', 'bind_error': 'address already in use',
              'permission': 'permission denied', 'killed': 'killed',
              'exception': 'exception', 'fatal': 'fatal', 'error': 'error',
              'dashboard_ready': 'pinkie-release-smoke: dashboard connected and model setup loaded'}
report = {'attempts': [], 'events': events}
for index in range(2):
    current[0] = f'fresh-{index + 1}'
    clock[0] = time.monotonic()
    last_gateway[0] = None
    profile = root / current[0]
    try:
        smoke.launch(candidate, profile, current[0], verify_features=True)
        result = {'phase': current[0], 'ok': True}
    except Exception as error:
        reason = str(error)
        known = next((name for name in ('native app did not stay up', 'native launcher exited',
                     'bundled gateway/profile not ready', 'packaged features are missing',
                     'native WebKit did not reach', 'fixture ports were already in use',
                     'native launcher did not remain running') if name in reason), 'other')
        result = {'phase': current[0], 'ok': False, 'error_type': type(error).__name__, 'error_category': known}
    logs = [profile / f"{current[0]}-launcher.log"]
    for base in (profile / 'state/logs', profile / 'home/.openclaw/logs'):
        logs.extend(base / name for name in ('gateway.log', 'launcher.log', 'setup.log', 'guard.log'))
    result['log_categories'] = {}
    for path in logs:
        if path.is_file() and path.stat().st_size <= 4_000_000:
            text = path.read_text(encoding='utf-8', errors='replace').lower()
            result['log_categories'][path.name] = sorted(name for name, needle in categories.items() if needle in text)
    report['attempts'].append(result)
    (root / 'receipt.json').write_text(json.dumps(report, indent=2) + "\n", encoding='utf-8')
    print(json.dumps(result), flush=True)
if not all(a['ok'] for a in report['attempts']):
    raise SystemExit('At least one original strict native launch failed')
