"""Guard verification in migration evidence must import, not run the CLI."""
import ast
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

class SignedMigrationProbeTests(unittest.TestCase):
    def test_guard_module_is_not_mistaken_for_node_entrypoint(self):
        node = shutil.which('node')
        if not node:
            self.skipTest('Node is unavailable')
        source = (Path(__file__).resolve().parents[1] / 'tools/k5-candidate-migration/windows_migration.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        method = next(m for n in tree.body if isinstance(n, ast.ClassDef) and n.name == 'Probe'
                      for m in n.body if isinstance(m, ast.FunctionDef) and m.name == 'read_phase')
        script = next(ast.literal_eval(n.value) for n in method.body if isinstance(n, ast.Assign)
                      and any(isinstance(t, ast.Name) and t.id == 'script' for t in n.targets))
        with tempfile.TemporaryDirectory() as d:
            guard = Path(d) / 'guard.mjs'
            guard.write_text("import {fileURLToPath} from 'node:url';\n"
                             "if(process.argv[1]===fileURLToPath(import.meta.url))process.exit(2);\n"
                             "export function bundleTrust(dir){return {ok:dir==='fixture',how:'manifest'}}\n", encoding='utf-8')
            result = subprocess.run([node, '--input-type=module', '-e', script, str(guard), 'fixture'],
                                    capture_output=True, text=True, timeout=10)
            self.assertEqual(result.returncode, 0, result.stderr)

if __name__ == '__main__':
    unittest.main()
