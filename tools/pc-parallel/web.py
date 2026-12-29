from user import Person, os, subprocess, json, Path
import sys
import tempfile

sys.path.insert(0, str(Path("app").resolve()))
from inapp_browser import BrowserManager

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    os.environ.update(USERPROFILE=tmp, HOME=tmp, OPENCLAW_STATE_DIR=tmp, PINKIE_STATE_ROOT=tmp)
    manager = BrowserManager(Path(tmp))
    try:
        manager.start()
        child = subprocess.Popen(["node","tools/pc-parallel/web.mjs",sys.argv[1]],
                                 stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        person = Person()
        def work(i, rows):
            child.stdin.write(f"{i}\n".encode())
            child.stdin.flush()
            rows.extend(json.loads(child.stdout.readline()))
            for row in rows:
                if not row["ok"]:
                    print(row,flush=True)
        passed = [person.round(i, lambda rows: work(i, rows)) for i in range(5)]
        child.stdin.close()
        child.wait(12)
        assert all(passed), passed
    finally:
        manager.shutdown()
