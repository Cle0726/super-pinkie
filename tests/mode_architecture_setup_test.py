import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('mode_setup', ROOT / 'services/mode-architecture/setup.py')
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)


KEEP = {'pruneAfter': '36500d', 'maxEntries': 100_000}


class ModeArchitectureSetupTests(unittest.TestCase):
    def test_mm_prompt_cache_migration_only_adds_missing_field(self):
        data = {'models': {'providers': {'mm': {'baseUrl': 'http://127.0.0.1:1466/v1', 'models': [
            {'id': 'one'}, {'id': 'two', 'compat': {'supportsStore': False}},
            {'id': 'three', 'compat': {'supportsPromptCacheKey': False, 'supportsStore': True}},
        ]}, 'other': {'models': [{'id': 'other'}]}}}, 'custom': {'keep': 1}}
        expected = json.loads(json.dumps(data))
        expected['models']['providers']['mm']['models'][0]['compat'] = {'supportsPromptCacheKey': True}
        expected['models']['providers']['mm']['models'][1]['compat']['supportsPromptCacheKey'] = True
        setup._enable_mm_prompt_cache_key(data)
        self.assertEqual(data, expected)
        setup._enable_mm_prompt_cache_key(data)
        self.assertEqual(data, expected)

    def test_three_platform_install_paths_use_shared_migration(self):
        for filename in ('install.sh', 'install.ps1', 'installer/macos/apply-theme.sh', 'installer/macos/apply-bundled.sh'):
            source = (ROOT / filename).read_text(encoding='utf-8').replace('\\', '/')
            self.assertIn('services/mode-architecture/setup.py', source, filename)
        self.assertIn('_enable_mm_prompt_cache_key(data)', Path(setup.__file__).read_text(encoding='utf-8'))

    def test_scaffolds_four_isolated_modes_without_overwriting_context_or_agent_ids(self):
        with tempfile.TemporaryDirectory(prefix='pinkie-mode-setup-') as temp:
            home = Path(temp)
            config = home / '.openclaw/openclaw.json'
            config.parent.mkdir()
            original_agents = {'defaults': {'compaction': {'keepRecentTokens': 800000}}, 'list': [
                {'id': 'main'}, {'id': 'project'}, {'id': 'thinking'}, {'id': 'unrestricted'}]}
            config.write_text(json.dumps({'agents': original_agents, 'plugins': {'allow': []}, 'models': {'providers': {
                'mm': {'baseUrl': 'http://127.0.0.1:1466/v1', 'models': [
                    {'id': 'model-a', 'input': ['text', 'image'], 'compat': {'supportsStore': False}},
                    {'id': 'model-b', 'input': ['text', 'image'], 'compat': {'supportsPromptCacheKey': False}},
                ]}}}}))
            for relative in setup.MODE_WORKSPACES.values():
                ws = home / relative
                ws.mkdir(parents=True)
                (ws / 'SOUL.md').write_text('USER CUSTOM CONTEXT\n')
                (ws / 'IDENTITY.md').write_text('CUSTOM IDENTITY\n')
            self.assertTrue(setup.install(home))
            installed = json.loads(config.read_text())
            self.assertEqual(installed['models']['providers']['mm']['models'], [
                {'id': 'model-a', 'input': ['text', 'image'], 'compat': {'supportsStore': False, 'supportsPromptCacheKey': True}},
                {'id': 'model-b', 'input': ['text', 'image'], 'compat': {'supportsPromptCacheKey': False}},
            ])
            self.assertEqual([x['id'] for x in installed['agents']['list']], ['main','project','thinking','unrestricted','roles'])
            self.assertEqual(installed['agents']['defaults']['compaction']['keepRecentTokens'], 800000)
            self.assertEqual(installed['agents']['defaults']['subagents']['maxSpawnDepth'], 2)
            self.assertEqual(installed['agents']['defaults']['timeoutSeconds'], 43200)
            self.assertEqual(installed['agents']['defaults']['subagents']['runTimeoutSeconds'], 43200)
            self.assertEqual(installed['agents']['list'][3]['contextInjection'], 'never')
            self.assertFalse(installed['update']['checkOnStart'])
            plugin = installed['plugins']['entries']['pinkie-mode-architecture']
            self.assertTrue(plugin['hooks']['allowPromptInjection'])
            self.assertTrue(plugin['hooks']['allowConversationAccess'])
            chat_core = (home / '.openclaw/workspace/persona/core.md').read_text(encoding='utf-8')
            self.assertIn('碧琪', chat_core)
            self.assertNotIn('公猫', chat_core)
            self.assertNotIn('雅叙', chat_core)
            collab_wrapper = (Path(setup.state_root(home)) / 'web-gpt-collab/pinkie-collab').read_text()
            self.assertIn('C2C_TUNNEL_PROTOCOL', collab_wrapper)
            self.assertIn('http2', collab_wrapper)
            manifest = json.loads((home / '.openclaw/extensions/pinkie-mode-architecture/openclaw.plugin.json').read_text())
            # The installed manifest is the shipped one; the core tools stay declared.
            shipped = json.loads((Path(setup.__file__).resolve().parent / 'openclaw.plugin.json').read_text())
            self.assertEqual(manifest['contracts']['tools'], shipped['contracts']['tools'])
            for tool in ('ask_user', 'clekk_memory', 'computer', 'delivery_guard', 'learning_activity', 'web_gpt_activity'):
                self.assertIn(tool, manifest['contracts']['tools'])
            for mode, relative in setup.MODE_WORKSPACES.items():
                ws = home / relative
                self.assertEqual((ws / 'SOUL.md').read_text(), 'USER CUSTOM CONTEXT\n')
                self.assertTrue((ws / 'memory/INDEX.md').is_file())
                self.assertTrue((ws / 'memory/context/active.md').is_file())
                self.assertTrue((ws / 'skills/deep-think/SKILL.md').is_file())
                self.assertTrue((ws / 'skills/web-gpt-collab/SKILL.md').is_file())
                self.assertEqual((ws / 'persona').exists(), mode != 'none')
            none_identity = (home / setup.MODE_WORKSPACES['none'] / 'IDENTITY.md').read_text()
            self.assertEqual(none_identity, 'CUSTOM IDENTITY\n')
            self.assertFalse(setup.install(home))

    def test_all_chat_models_count_as_seeing_images_unless_disabled(self):
        data = {"models": {"providers": {
            "mm": {"baseUrl": "http://127.0.0.1:1467/v1", "models": [
                {"id": "workbuddy/hy4flash", "input": ["text"]},
                {"id": "grok-4.6", "input": ["text", "image"]},
                {"id": "plain"},
                {"id": "grok-imagine-image", "input": ["text"]},
            ]},
            "official": {"baseUrl": "https://api.cle0726.cv/v1", "models": [
                {"id": "spark-x2.6", "input": ["text"]},
                {"id": "qwen3-32b", "input": ["text"]},
            ]},
            "deepseek": {"baseUrl": "https://api.deepseek.com/v1", "models": [{"id": "deepseek-chat", "input": ["text"]}]},
        }}}
        self.assertEqual(setup._mark_models_multimodal(data, disabled_vision={"official/qwen3-32b"}), 4)
        inputs = {m["id"]: m.get("input") for m in data["models"]["providers"]["mm"]["models"]}
        self.assertEqual(inputs, {"workbuddy/hy4flash": ["text", "image"], "grok-4.6": ["text", "image"],
                                  "plain": ["text", "image"], "grok-imagine-image": ["text"]})
        official_inputs = {m["id"]: m.get("input") for m in data["models"]["providers"]["official"]["models"]}
        self.assertEqual(official_inputs, {"spark-x2.6": ["text", "image"], "qwen3-32b": ["text"]})
        self.assertEqual(data["models"]["providers"]["deepseek"]["models"][0]["input"], ["text", "image"])
        self.assertEqual(setup._mark_models_multimodal(data, disabled_vision={"official/qwen3-32b"}), 0)

    def test_metre_stock_templates_become_empty_placeholders(self):
        # briefs/metre-mode-1113 A0-3：agents add 写进的英文模板挪进备份、换成空文件；用户写的不动；不加 persona/ 和 memory/。
        with tempfile.TemporaryDirectory(prefix='pinkie-metre-setup-') as temp:
            home = Path(temp)
            ws = home / setup.METRE_WORKSPACE
            ws.mkdir(parents=True)
            (ws / 'AGENTS.md').write_text('metre manual', encoding='utf-8')
            (ws / 'TOOLS.md').write_text('# TOOLS.md - Local Notes\n\nSkills define...', encoding='utf-8')
            (ws / 'HEARTBEAT.md').write_text('<!-- Heartbeat template; comments-only -->\n', encoding='utf-8')
            (ws / 'USER.md').write_text('我是 C.le.', encoding='utf-8')
            backup = home / 'backup'
            self.assertTrue(setup._tidy_metre_workspace(home, backup))
            self.assertEqual((ws / 'TOOLS.md').read_text(encoding='utf-8'), '')
            self.assertEqual((ws / 'HEARTBEAT.md').read_text(encoding='utf-8'), '')
            self.assertEqual((ws / 'USER.md').read_text(encoding='utf-8'), '我是 C.le.')
            self.assertTrue((backup / 'metre-templates/TOOLS.md').read_text(encoding='utf-8').startswith('# TOOLS.md'))
            self.assertEqual(sorted(p.name for p in ws.iterdir()), ['AGENTS.md', 'HEARTBEAT.md', 'TOOLS.md', 'USER.md'])
            self.assertFalse(setup._tidy_metre_workspace(home, backup))
            self.assertNotIn('metre', setup.MODE_WORKSPACES)

    def test_metre_agent_tools_match_unrestricted(self):
        # A0-9：工具放行照无限制模式，不加 deny；但不像无限制那样关掉工作区注入。
        data = {'agents': {'list': [{'id': 'project'}, {'id': 'unrestricted'}, {'id': 'metre'}]}, 'plugins': {}}
        setup._configure_plugin(data, Path('/x'))
        agents = {a['id']: a for a in data['agents']['list']}
        self.assertEqual(agents['metre'].get('tools'), agents['unrestricted'].get('tools'))
        self.assertIsNone(agents['metre'].get('tools'))
        self.assertIn('deny', agents['project']['tools'])
        self.assertNotIn('contextInjection', agents['metre'])
        self.assertNotIn('skipBootstrap', agents['metre'])

    def test_existing_none_marker_and_custom_limits_are_preserved(self):
        with tempfile.TemporaryDirectory(prefix='pinkie-mode-marker-') as temp:
            home=Path(temp);config=home/'.openclaw/openclaw.json';config.parent.mkdir()
            config.write_text(json.dumps({'agents':{'defaults':{'subagents':{'maxSpawnDepth':4,'maxConcurrent':12}}}}))
            none=home/setup.MODE_WORKSPACES['none'];none.mkdir(parents=True)
            (none/'IDENTITY.md').write_text('OPENCLAW_UR_INJECT CUSTOM\n')
            setup.install(home);data=json.loads(config.read_text())
            self.assertEqual(data['agents']['defaults']['subagents']['maxSpawnDepth'],4)
            self.assertEqual(data['agents']['defaults']['subagents']['maxConcurrent'],12)
            self.assertEqual((none/'IDENTITY.md').read_text(),'OPENCLAW_UR_INJECT CUSTOM\n')

    def test_older_app_bundle_cannot_downgrade_a_newer_live_runtime(self):
        with tempfile.TemporaryDirectory(prefix='pinkie-mode-no-downgrade-') as temp:
            home=Path(temp);config=home/'.openclaw/openclaw.json';config.parent.mkdir()
            config.write_text('{}\n')
            extension=home/'.openclaw/extensions/pinkie-mode-architecture';extension.mkdir(parents=True)
            (extension/'package.json').write_text(json.dumps({'version':'99.0.0'}))
            (extension/'index.mjs').write_text('NEWER LIVE RUNTIME\n')
            (extension/'openclaw.plugin.json').write_text('{}\n')
            setup.install(home)
            self.assertEqual((extension/'index.mjs').read_text(),'NEWER LIVE RUNTIME\n')
            self.assertEqual(json.loads((extension/'package.json').read_text())['version'],'99.0.0')

    def test_pinned_2026_7_repairs_only_newer_schema_fields(self):
        with tempfile.TemporaryDirectory(prefix='pinkie-mode-compat-') as temp:
            home=Path(temp);config=home/'.openclaw/openclaw.json';config.parent.mkdir()
            original={
                'models': {'catalogRefresh': {'enabled': False}, 'providers': {'mm': {'baseUrl': 'local'}}},
                'agents': {'defaults': {
                    'systemAgent': {'agentId': 'main'},
                    'heartbeat': {'agentId': 'main', 'every': '30m'},
                    'thinkingDefault': 'high',
                }},
                'talk': {'agentId': 'main', 'silenceTimeoutMs': 800},
            }
            config.write_text(json.dumps(original))
            with patch.dict(os.environ, {'PINKIE_RUNTIME_CONFIG_SCHEMA': '2026.7'}):
                self.assertTrue(setup.install(home))
            installed=json.loads(config.read_text())
            self.assertNotIn('catalogRefresh',installed['models'])
            self.assertEqual(installed['models']['providers'],original['models']['providers'])
            self.assertNotIn('systemAgent',installed['agents']['defaults'])
            self.assertEqual(installed['agents']['defaults']['heartbeat'],{'every':'30m'})
            self.assertEqual(installed['agents']['defaults']['thinkingDefault'],'high')
            self.assertNotIn('agentId',installed['talk'])
            self.assertEqual(installed['talk']['silenceTimeoutMs'],800)

    def test_newer_runtime_keeps_newer_schema_fields(self):
        data={'models':{'catalogRefresh':{'enabled':False}},'agents':{'defaults':{
            'systemAgent':{'agentId':'main'},'heartbeat':{'agentId':'main'}}},'talk':{'agentId':'main'}}
        with patch.dict(os.environ, {}, clear=True):
            setup._configure_plugin(data,Path('/tmp/pinkie-mode-test'))
        self.assertIn('catalogRefresh',data['models'])
        self.assertIn('systemAgent',data['agents']['defaults'])
        self.assertEqual(data['agents']['defaults']['heartbeat']['agentId'],'main')
        self.assertEqual(data['talk']['agentId'],'main')

    def test_manual_size_limit_is_raised_and_never_lowered(self):
        data = {'agents': {'list': [{'id': 'project'}]}}
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        self.assertEqual(data['agents']['defaults']['bootstrapMaxChars'], 60_000)
        self.assertEqual(data['agents']['defaults']['bootstrapTotalMaxChars'], 200_000)
        data = {'agents': {'defaults': {'bootstrapMaxChars': 90_000, 'bootstrapTotalMaxChars': 1000}, 'list': []}}
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        self.assertEqual(data['agents']['defaults']['bootstrapMaxChars'], 90_000)
        self.assertEqual(data['agents']['defaults']['bootstrapTotalMaxChars'], 200_000)

    def test_thinking_defaults_on_without_overriding_user_choice(self):
        data = {'agents': {'list': []}}
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        self.assertEqual(data['agents']['defaults']['thinkingDefault'], 'high')
        self.assertEqual(data['agents']['defaults']['reasoningDefault'], 'stream')
        for choice in ('off', 'ultra'):
            data = {'agents': {'defaults': {'thinkingDefault': choice, 'reasoningDefault': 'on'}, 'list': []}}
            setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
            self.assertEqual(data['agents']['defaults']['thinkingDefault'], choice)
            self.assertEqual(data['agents']['defaults']['reasoningDefault'], 'on')

    def test_sessions_are_never_reset_at_4am_unless_the_user_configured_resets(self):
        # OpenClaw's default is a daily reset at 04:00: a session started before 4 AM gets a new,
        # empty transcript on its first message after 4 AM (Metre lost its history mid-dispatch).
        data = {'agents': {'list': []}}
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        self.assertEqual(data['session']['reset'], {'mode': 'idle'})
        data = {'agents': {'list': []}, 'session': {'dmScope': 'main'}}
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        self.assertEqual(data['session'], {'dmScope': 'main', 'reset': {'mode': 'idle'}, 'maintenance': KEEP})
        for own in ({'reset': {'mode': 'daily', 'atHour': 6}}, {'resetByType': {'group': {'mode': 'idle', 'idleMinutes': 30}}},
                    {'idleMinutes': 120}):
            data = {'agents': {'list': []}, 'session': dict(own)}
            setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
            self.assertEqual(data['session'], {**own, 'maintenance': KEEP})

    def test_conversations_are_never_aged_out_unless_the_user_configured_it(self):
        # The kernel default deletes conversations idle for 30 days and keeps 500 per mode; a school PC
        # whose clock jumps would lose every conversation at once.
        for own, kept in (({}, KEEP), ({'pruneAfter': '90d'}, {'pruneAfter': '90d', 'maxEntries': 100_000}),
                          ({'pruneDays': 7, 'maxEntries': 20}, {'pruneDays': 7, 'maxEntries': 20}),
                          ({'mode': 'warn'}, {'mode': 'warn', **KEEP})):
            data = {'agents': {'list': []}, 'session': {'maintenance': dict(own)}}
            setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
            self.assertEqual(data['session']['maintenance'], kept)

    def test_web_fetch_accepts_fake_ip_proxies_by_default_but_keeps_user_choice(self):
        data = {'agents': {'list': []}}
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        self.assertIs(data['tools']['web']['fetch']['ssrfPolicy']['allowRfc2544BenchmarkRange'], True)
        data = {'agents': {'list': []}, 'tools': {'web': {'fetch': {'maxChars': 5000,
                'ssrfPolicy': {'allowRfc2544BenchmarkRange': False}}, 'search': {'provider': 'brave'}}}}
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        self.assertIs(data['tools']['web']['fetch']['ssrfPolicy']['allowRfc2544BenchmarkRange'], False)
        self.assertEqual(data['tools']['web']['fetch']['maxChars'], 5000)
        self.assertEqual(data['tools']['web']['search'], {'provider': 'brave'})

    def test_unused_openclaw_tools_are_hidden_from_the_four_modes_only(self):
        data = {'agents': {'list': [
            {'id': 'main'}, {'id': 'project', 'tools': {'deny': ['browser'], 'exec': {'pathPrepend': ['/x']}}},
            {'id': 'thinking'}, {'id': 'learning'}, {'id': 'unrestricted'}, {'id': 'party-claude'}]}}
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        agents = {a['id']: a for a in data['agents']['list']}
        for mode in ('main', 'project', 'thinking', 'learning'):
            deny = agents[mode]['tools']['deny']
            for name in ('workboard_*', 'wiki_*', 'skill_workshop', 'canvas', 'llm-task', 'node_inference', 'update_plan'):
                self.assertIn(name, deny)
            for kept in ('cron', 'message', 'nodes', 'gateway'):
                self.assertNotIn(kept, deny)
        self.assertEqual(agents['project']['tools']['deny'][0], 'browser')
        self.assertEqual(agents['project']['tools']['exec'], {'pathPrepend': ['/x']})
        self.assertNotIn('tools', agents['unrestricted'])
        self.assertNotIn('tools', agents['party-claude'])
        before = json.dumps(data, sort_keys=True)
        self.assertFalse(setup._configure_plugin(data, Path('/tmp/pinkie-mode-test')))
        self.assertEqual(json.dumps(data, sort_keys=True), before)

    def test_only_verified_gemini_model_gains_native_xhigh_without_changing_permissions(self):
        data = {
            'models': {'providers': {'mm': {'models': [
                {'id': 'gemini-3.8-flash-tiered', 'compat': {'supportedReasoningEfforts': ['minimal', 'low', 'medium', 'high']}},
                {'id': 'other-model', 'compat': {'supportedReasoningEfforts': ['low', 'high']}},
            ]}}},
            'agents': {'defaults': {}},
            'plugins': {'entries': {'pinkie-mode-architecture': {'enabled': True}}},
        }
        setup._configure_plugin(data, Path('/tmp/pinkie-mode-test'))
        models = data['models']['providers']['mm']['models']
        self.assertEqual(models[0]['compat']['supportedReasoningEfforts'], ['minimal', 'low', 'medium', 'high', 'xhigh'])
        self.assertEqual(models[1]['compat']['supportedReasoningEfforts'], ['low', 'high'])
        self.assertNotIn('max', models[0]['compat']['supportedReasoningEfforts'])
        self.assertNotIn('ultra', models[0]['compat']['supportedReasoningEfforts'])


        # 用户在 pinkie-model-setup.json 里明确关掉看图的模型, 启动时不再被强行补回 image
        with tempfile.TemporaryDirectory(prefix='pinkie-vision-override-') as temp:
            home = Path(temp)
            openclaw = home / '.openclaw'
            openclaw.mkdir()
            (openclaw / 'openclaw.json').write_text(json.dumps({
                'models': {'providers': {'mm': {'baseUrl': 'http://127.0.0.1:1467/v1', 'models': [
                    {'id': 'workbuddy/hy4flash', 'input': ['text']},
                    {'id': 'plain', 'input': ['text']},
                ]}}},
                'agents': {'list': []},
                'plugins': {},
            }))
            (openclaw / 'pinkie-model-setup.json').write_text(json.dumps({
                'providers': {}, 'disabled': {},
                'capabilities': {'mm/workbuddy/hy4flash': {'vision': False}},
            }))
            setup.install(home)
            installed = json.loads((openclaw / 'openclaw.json').read_text())
            by_id = {m['id']: m.get('input') for m in installed['models']['providers']['mm']['models']}
            self.assertEqual(by_id['workbuddy/hy4flash'], ['text'])
            self.assertEqual(by_id['plain'], ['text', 'image'])


if __name__ == '__main__':
    unittest.main()
