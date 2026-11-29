"""边界场景补测：installer/macos/agent-setup-plan.py 里 macos_bundled_setup_test.py 尚未覆盖的路径——
损坏/非法 JSON、非 list 的 agents.list、写入期间被并发改动、$include 配置下的网关令牌豁免、
.env 编码异常、allowTailscale / env.vars 凭据豁免、已有空字符串 workspace 的回填、
main 已存在但不在第 0 位时的纯重排、非 dict 条目与重复 id 条目的保留、以及显式 state_dir 的使用。

全部用 tempfile.TemporaryDirectory() 隔离，不触碰真实 /Applications/超級碧琪.app、
用户家目录或 18789 端口；不依赖 bash/Playwright，纯 Python 标准库，跨平台 CI 可跑。
"""

import importlib.util
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock


REPO = Path(__file__).resolve().parents[1]
INSTALLER = REPO / "installer/macos"
SPEC = importlib.util.spec_from_file_location("agent_setup_plan_boundary", INSTALLER / "agent-setup-plan.py")
PLAN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PLAN)


def stray_files(directory):
    """临时 mkstemp 文件用的前缀；写失败/异常路径上不该有残留。"""
    return sorted(p.name for p in directory.glob(".pinkie-mode-agents-*"))


class AgentSetupPlanBoundaryTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="pinkie-mac-setup-boundary-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.home = self.root / "home"
        self.config = self.home / ".openclaw/openclaw.json"
        self.config.parent.mkdir(parents=True)

    def write_raw(self, text):
        self.config.write_text(text, encoding="utf-8")

    # ---------- 损坏/非法输入：必须报错且不留下任何改动或残留临时文件 ----------

    def test_corrupted_json_raises_and_leaves_config_and_directory_untouched(self):
        self.write_raw("{not-valid-json")
        before = self.config.read_bytes()
        with self.assertRaises(json.JSONDecodeError), \
                mock.patch.dict(os.environ, {}, clear=True):
            PLAN.stage_bundled_agents(self.config)
        self.assertEqual(self.config.read_bytes(), before)
        self.assertEqual(stray_files(self.config.parent), [])

    def test_agents_list_wrong_type_raises_value_error_and_leaves_config_untouched(self):
        self.write_raw(json.dumps({"agents": {"list": {"not": "a-list"}}}))
        before = self.config.read_bytes()
        with self.assertRaisesRegex(ValueError, "agents.list is not a list"), \
                mock.patch.dict(os.environ, {}, clear=True):
            PLAN.stage_bundled_agents(self.config)
        self.assertEqual(self.config.read_bytes(), before)
        self.assertEqual(stray_files(self.config.parent), [])

    # ---------- 写入期间被并发改动：必须整体放弃、保留对方的版本、不留残留临时文件 ----------

    def test_concurrent_external_write_during_staging_raises_and_keeps_the_racing_content(self):
        self.write_raw(json.dumps({"agents": {"list": []}}))
        racing_bytes = json.dumps({"agents": {"list": []}, "race": True}).encode("utf-8")
        real_dump = json.dump

        def racing_dump(obj, file, **kwargs):
            # 模拟：我们读完 raw 之后，在落盘前，外部（比如用户手动编辑或另一进程）已经改写了同一份配置。
            self.config.write_bytes(racing_bytes)
            real_dump(obj, file, **kwargs)

        with mock.patch("json.dump", side_effect=racing_dump), \
                self.assertRaisesRegex(RuntimeError, "changed during agent setup"), \
                mock.patch.dict(os.environ, {}, clear=True):
            PLAN.stage_bundled_agents(self.config)
        self.assertEqual(self.config.read_bytes(), racing_bytes)
        self.assertEqual(stray_files(self.config.parent), [])

    # ---------- $include / 凭据来源豁免：网关令牌该让路时必须让路 ----------

    def test_include_marker_blocks_gateway_token_even_when_otherwise_eligible(self):
        self.write_raw('{"$include": "other.json"}')
        with mock.patch.dict(os.environ, {}, clear=True):
            PLAN.stage_bundled_agents(self.config)
        updated = json.loads(self.config.read_text(encoding="utf-8"))
        self.assertNotIn("gateway", updated)

    def test_allow_tailscale_flag_blocks_gateway_token(self):
        gateway = {"auth": {"allowTailscale": True}}
        self.write_raw(json.dumps({"gateway": gateway}))
        with mock.patch.dict(os.environ, {}, clear=True):
            PLAN.stage_bundled_agents(self.config)
        self.assertEqual(json.loads(self.config.read_text(encoding="utf-8"))["gateway"], gateway)

    def test_nested_env_vars_credential_blocks_gateway_token(self):
        self.write_raw(json.dumps({"env": {"vars": {"OPENCLAW_GATEWAY_TOKEN": "existing"}}}))
        with mock.patch.dict(os.environ, {}, clear=True):
            PLAN.stage_bundled_agents(self.config)
        self.assertNotIn("gateway", json.loads(self.config.read_text(encoding="utf-8")))

    def test_unreadable_dotenv_encoding_blocks_gateway_token(self):
        self.write_raw("{}")
        # 乱码 .env：读它要触发 UnicodeError 分支，而不是让异常冒出去或误判成"没有凭据"从而发令牌。
        (self.config.parent / ".env").write_bytes(b"\xff\xfe\x00\x01bad")
        with mock.patch.dict(os.environ, {}, clear=True):
            PLAN.stage_bundled_agents(self.config)
        self.assertNotIn("gateway", json.loads(self.config.read_text(encoding="utf-8")))

    # ---------- 已有自定义配置的保留/幂等性：空字符串 workspace、纯重排、非 dict/重复条目 ----------

    def test_existing_blank_workspace_is_filled_in_like_a_missing_one(self):
        self.write_raw(json.dumps({"agents": {"list": [{"id": "main", "workspace": ""}]}}))
        self.assertTrue(PLAN.stage_bundled_agents(self.config))
        rows = {row["id"]: row for row in json.loads(self.config.read_text(encoding="utf-8"))["agents"]["list"]}
        self.assertEqual(rows["main"]["workspace"], str(self.config.parent / PLAN.BUNDLED_MODES["main"]))

    def test_main_present_but_not_first_is_reordered_even_with_no_other_changes(self):
        rows = [{"id": agent, "workspace": str(self.config.parent / folder)}
                for agent, folder in PLAN.BUNDLED_MODES.items() if agent != "main"]
        rows.append({"id": "main", "workspace": str(self.config.parent / PLAN.BUNDLED_MODES["main"])})
        self.write_raw(json.dumps({"agents": {"list": rows}}))
        self.assertTrue(PLAN.stage_bundled_agents(self.config))
        updated = json.loads(self.config.read_text(encoding="utf-8"))["agents"]["list"]
        self.assertEqual(updated[0]["id"], "main")
        self.assertEqual({row["id"] for row in updated}, set(PLAN.BUNDLED_MODES))
        # 纯重排不该丢字段或改别的条目的内容。
        self.assertEqual(sorted(updated, key=lambda r: r["id"]), sorted(rows, key=lambda r: r["id"]))

    def test_non_dict_and_id_less_entries_survive_untouched(self):
        odd = [None, "plain-string-entry", {"workspace": "/no/id/here"}, 42]
        self.write_raw(json.dumps({"agents": {"list": list(odd)}}))
        self.assertTrue(PLAN.stage_bundled_agents(self.config))
        updated = json.loads(self.config.read_text(encoding="utf-8"))["agents"]["list"]
        for item in odd:
            self.assertIn(item, updated)
        self.assertEqual({row["id"] for row in updated if isinstance(row, dict) and isinstance(row.get("id"), str)},
                         set(PLAN.BUNDLED_MODES))

    def test_duplicate_role_entries_are_retained_without_raising(self):
        rows = [{"id": "project", "workspace": "/first"}, {"id": "project", "workspace": "/second"}]
        self.write_raw(json.dumps({"agents": {"list": rows}}))
        PLAN.stage_bundled_agents(self.config)
        updated = json.loads(self.config.read_text(encoding="utf-8"))["agents"]["list"]
        project_rows = [row for row in updated if row.get("id") == "project"]
        self.assertEqual(project_rows, rows)

    # ---------- 显式 state_dir：新条目的 workspace 必须以它为根，而不是配置文件所在目录 ----------

    def test_explicit_state_dir_overrides_workspace_root_for_new_entries(self):
        state_dir = self.root / "state"
        self.write_raw(json.dumps({"agents": {"list": []}}))
        PLAN.stage_bundled_agents(self.config, state_dir)
        rows = json.loads(self.config.read_text(encoding="utf-8"))["agents"]["list"]
        for row in rows:
            self.assertEqual(row["workspace"], str(state_dir / PLAN.BUNDLED_MODES[row["id"]]))


if __name__ == "__main__":
    unittest.main()
