import copy
import importlib.util
import tempfile
import unittest
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1] / "services/mode-architecture/phone_lite.py"
SPEC = importlib.util.spec_from_file_location("phone_lite", SOURCE)
lite = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(lite)


class PhoneLiteInstallTest(unittest.TestCase):
    def test_opt_in_idempotent_and_no_main_or_user_workspace_changes(self):
        for shape in ("list", "entries"):
            with self.subTest(shape=shape), tempfile.TemporaryDirectory() as tmp:
                state = Path(tmp)
                main = {"id": "main", "default": True, "skills": ["heavy"]}
                config = {"agents": {shape: [main] if shape == "list" else {"main": main}}}
                baseline = copy.deepcopy(config)
                self.assertFalse(lite.stage_phone_lite(config, state))
                self.assertEqual(config, baseline)
                self.assertFalse((state / "workspace-phone").exists())
                self.assertTrue(lite.stage_phone_lite(config, state, enabled=True))
                self.assertFalse(lite.stage_phone_lite(config, state, enabled=True))
                items = config["agents"][shape]
                self.assertEqual(items[0] if shape == "list" else items["main"], main)
                phone = items[1] if shape == "list" else items["phone"]
                self.assertNotIn("default", phone)
                self.assertEqual(phone["contextTokens"], 65536)
                self.assertEqual(phone["skills"], [])
                self.assertFalse(phone["memorySearch"]["enabled"])
                self.assertEqual(phone["heartbeat"]["every"], "0m")
                self.assertEqual(phone["contextInjection"], "never")
                self.assertTrue(Path(phone["workspace"]).is_dir())
                self.assertEqual(len(set(phone["tools"]["allow"])), 12)
                self.assertTrue({"computer", "exec", "read", "write", "browser"}.isdisjoint(phone["tools"]["allow"]))

    def test_no_collision_or_accidental_phone_default(self):
        with tempfile.TemporaryDirectory() as tmp:
            for agents in ({"list": []}, {"entries": {"main": {}, "phone": {}}},
                           {"list": [{"id": "main"}, {"id": "phone", "workspace": "owned"}]}):
                config = {"agents": agents}
                original = copy.deepcopy(config)
                with self.assertRaises(ValueError):
                    lite.stage_phone_lite(config, Path(tmp), enabled=True)
                self.assertEqual(config, original)
                self.assertFalse((Path(tmp) / "workspace-phone").exists())
