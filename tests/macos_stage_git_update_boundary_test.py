import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).parents[1] / 'installer/macos/stage-git-update.py'
spec = importlib.util.spec_from_file_location('stage_git_update_boundary', SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def run(*args, cwd=None):
    result = subprocess.run(['git', *map(str, args)], cwd=cwd, check=True,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    return result.stdout.strip()


class PureLogicBoundaryTests(unittest.TestCase):
    """Pure-Python checks that need no git/fcntl/bash and run on any platform."""

    def test_only_official_release_transfers_get_stall_limits(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            for route, release in [('official', True), ('mirror', True), ('official', False)]:
                with mock.patch.object(module, 'ROUTE', route), mock.patch.object(module, 'guard_release_build', return_value=release):
                    env = module.transfer_environment()
                    self.assertEqual(env['GIT_TERMINAL_PROMPT'], '0')
                    expected = ('10240', '60') if release and route == 'official' else (None, None)
                    self.assertEqual((env.get('GIT_HTTP_LOW_SPEED_LIMIT'), env.get('GIT_HTTP_LOW_SPEED_TIME')), expected)

    def test_bundled_version_suppresses_same_and_older_offers(self):
        with mock.patch.object(module, 'installed_version', return_value='2.9.0'), \
                mock.patch.object(module, 'selected_repo', return_value=None), \
                mock.patch.object(module, 'choose_route', return_value=''), \
                mock.patch.object(module, 'latest_release') as latest:
            for latest.return_value in ('v2.9', 'v2.9.0.0', 'v2.8.99', None):
                self.assertFalse(module.check()['available'])
            self.assertTrue(module.newer('v2.10.0','2.9.0'))

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='pinkie-pure-boundary-')
        self.root = Path(self.temp.name)
        self.saved_signed = dict(module.LATEST_SIGNED)
        module.LATEST_SIGNED.clear()

    def tearDown(self):
        module.LATEST_SIGNED.clear()
        module.LATEST_SIGNED.update(self.saved_signed)
        self.temp.cleanup()

    def test_guard_release_build_missing_or_malformed_build_info_returns_false(self):
        self.assertFalse(module.guard_release_build(self.root))
        (self.root / 'build-info.json').write_text('{not-json}', encoding='utf-8')
        self.assertFalse(module.guard_release_build(self.root))
        (self.root / 'build-info.json').write_text(json.dumps({'guard': False}), encoding='utf-8')
        self.assertFalse(module.guard_release_build(self.root))
        (self.root / 'build-info.json').write_text(json.dumps({'guard': True}), encoding='utf-8')
        self.assertTrue(module.guard_release_build(self.root))

    def test_verify_release_signature_missing_node_or_guard_or_signature_returns_false(self):
        self.assertFalse(module.verify_release_signature('1.0.0', 'a' * 40, 'sig', self.root))
        (self.root / 'runtime/bin').mkdir(parents=True)
        (self.root / 'runtime/bin/node').write_text('', encoding='utf-8')
        self.assertFalse(module.verify_release_signature('1.0.0', 'a' * 40, 'sig', self.root))
        (self.root / 'installer/guard').mkdir(parents=True)
        (self.root / 'installer/guard/guard.mjs').write_text('', encoding='utf-8')
        self.assertFalse(module.verify_release_signature('1.0.0', 'a' * 40, '', self.root))

    def test_remember_signed_ignores_mismatched_version_invalid_commit_or_missing_signature(self):
        module.remember_signed({'version': '2.0.0', 'commit': 'a' * 40, 'signature': 'sig'}, '1.0.0')
        self.assertEqual(module.LATEST_SIGNED, {})
        module.remember_signed({'version': '1.0.0', 'commit': 'not-hex', 'signature': 'sig'}, '1.0.0')
        self.assertEqual(module.LATEST_SIGNED, {})
        module.remember_signed({'version': '1.0.0', 'commit': 'a' * 40, 'signature': ''}, '1.0.0')
        self.assertEqual(module.LATEST_SIGNED, {})
        module.remember_signed({'version': 'v1.0.0', 'commit': 'A' * 40, 'signature': 'sig'}, '1.0.0')
        self.assertEqual(module.LATEST_SIGNED, {'version': '1.0.0', 'commit': 'a' * 40, 'signature': 'sig'})

    def test_require_signed_target_skips_check_for_dev_builds(self):
        with mock.patch.object(module, 'guard_release_build', return_value=False):
            self.assertIsNone(module.require_signed_target(None, 'a' * 40))
            self.assertIsNone(module.require_signed_target('v1.0.0', 'a' * 40))

    def test_require_signed_target_raises_without_tag_on_release_build(self):
        with mock.patch.object(module, 'guard_release_build', return_value=True):
            with self.assertRaisesRegex(RuntimeError, '签名'):
                module.require_signed_target(None, 'a' * 40)

    def test_require_signed_target_raises_when_signature_does_not_verify(self):
        module.LATEST_SIGNED.update({'version': '1.0.0', 'commit': 'a' * 40, 'signature': 'sig'})
        with mock.patch.object(module, 'guard_release_build', return_value=True), \
             mock.patch.object(module, 'verify_release_signature', return_value=False):
            with self.assertRaisesRegex(RuntimeError, '签名'):
                module.require_signed_target('v1.0.0', 'a' * 40)

    def test_require_signed_target_raises_when_commit_does_not_match_signed_target(self):
        module.LATEST_SIGNED.update({'version': '1.0.0', 'commit': 'a' * 40, 'signature': 'sig'})
        with mock.patch.object(module, 'guard_release_build', return_value=True), \
             mock.patch.object(module, 'verify_release_signature', return_value=True):
            with self.assertRaisesRegex(RuntimeError, '签名'):
                module.require_signed_target('v1.0.0', 'b' * 40)

    def test_sha_regex_rejects_non_hex_wrong_length_or_uppercase(self):
        self.assertTrue(module.SHA.fullmatch('a' * 40))
        self.assertTrue(module.SHA.fullmatch('a' * 64))
        self.assertIsNone(module.SHA.fullmatch('a' * 39))
        self.assertIsNone(module.SHA.fullmatch('a' * 65))
        self.assertIsNone(module.SHA.fullmatch('A' * 40))
        self.assertIsNone(module.SHA.fullmatch('g' * 40))
        self.assertIsNone(module.SHA.fullmatch(''))

    def test_version_text_regex_boundaries(self):
        self.assertTrue(module.VERSION_TEXT.fullmatch('1.0'))
        self.assertTrue(module.VERSION_TEXT.fullmatch('1.2.3.4'))
        self.assertIsNone(module.VERSION_TEXT.fullmatch('1'))
        self.assertIsNone(module.VERSION_TEXT.fullmatch('1.2.3.4.5'))
        self.assertIsNone(module.VERSION_TEXT.fullmatch('v1.0.0'))
        self.assertIsNone(module.VERSION_TEXT.fullmatch('1.0.0-beta'))

    def test_parse_git_progress_ignores_non_matching_or_malformed_lines(self):
        self.assertIsNone(module.parse_git_progress('Counting objects: 50% (5/10)'))
        self.assertIsNone(module.parse_git_progress('Receiving objects: garbage, no byte info'))
        self.assertIsNone(module.parse_git_progress(''))


@unittest.skipIf(sys.platform == 'win32', 'macOS Git update stager (fcntl, POSIX shell)')
class GitFilesystemBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='pinkie-git-update-boundary-')
        self.root = Path(self.temp.name)
        self.env = {key: getattr(module, key) for key in
                    ('STATE', 'CONFIG', 'UPDATES', 'MANAGED', 'MANIFEST', 'latest_release',
                     'guard_release_build', 'ROUTE', 'DEFAULT_REMOTE')}
        module.latest_release = lambda repo: None
        module.guard_release_build = lambda root=None: False
        module.ROUTE = 'official'
        module.STATE = self.root / 'state'
        module.CONFIG = self.root / 'config/install.env'
        module.UPDATES = module.STATE / 'updates'
        module.MANAGED = module.STATE / 'repository'
        module.MANIFEST = module.UPDATES / 'prepared-git.json'
        self.remote = self.root / 'remote.git'
        self.writer = self.root / 'writer'
        self.repo = self.root / 'installed'
        run('init', '--bare', self.remote)
        run('init', '-b', 'main', self.writer)
        run('-C', self.writer, 'config', 'user.email', 'test@example.invalid')
        run('-C', self.writer, 'config', 'user.name', 'Test')
        (self.writer / 'update-full.sh').write_text('#!/bin/sh\n', encoding='utf-8')
        (self.writer / 'VERSION').write_text('1.0.0\n', encoding='utf-8')
        (self.writer / 'CHANGELOG.md').write_text('# 更新\n## 1.0.0\n- 初始\n', encoding='utf-8')
        run('-C', self.writer, 'add', 'update-full.sh', 'VERSION', 'CHANGELOG.md')
        run('-C', self.writer, 'commit', '-m', 'initial')
        run('-C', self.writer, 'remote', 'add', 'origin', self.remote)
        run('-C', self.writer, 'push', 'origin', 'main')
        run('clone', '--branch', 'main', self.remote, self.repo)
        run('-C', self.repo, 'config', 'user.email', 'test@example.invalid')
        run('-C', self.repo, 'config', 'user.name', 'Test')
        module.CONFIG.parent.mkdir(parents=True)
        module.CONFIG.write_text('PINKIE_REPO=' + shlex.quote(str(self.repo)) + '\n', encoding='utf-8')

    def tearDown(self):
        for key, value in self.env.items():
            setattr(module, key, value)
        self.temp.cleanup()

    def write_manifest(self, **fields):
        module.UPDATES.mkdir(parents=True, exist_ok=True)
        module.MANIFEST.write_text(json.dumps(fields, ensure_ascii=False), encoding='utf-8')

    # --- 损坏 / 缺失清单文件 ---

    def test_apply_with_missing_manifest_raises(self):
        self.assertFalse(module.MANIFEST.exists())
        with self.assertRaises(FileNotFoundError):
            module.apply()

    def test_apply_with_corrupted_manifest_json_raises(self):
        module.UPDATES.mkdir(parents=True, exist_ok=True)
        module.MANIFEST.write_text('{not valid json', encoding='utf-8')
        with self.assertRaises(json.JSONDecodeError):
            module.apply()

    def test_apply_with_incomplete_manifest_fields_raises_runtime_error(self):
        self.write_manifest(kind='existing')
        with self.assertRaisesRegex(RuntimeError, '不完整'):
            module.apply()
        self.write_manifest(kind='existing', repo=str(self.repo))
        with self.assertRaisesRegex(RuntimeError, '不完整'):
            module.apply()

    def test_apply_unknown_kind_raises_runtime_error(self):
        self.write_manifest(kind='bogus', repo=str(self.repo), target='a' * 40)
        with self.assertRaisesRegex(RuntimeError, '类型无效'):
            module.apply()

    # --- 非法路径 / 脏目录 ---

    def test_apply_existing_rejects_invalid_stage_ref_format(self):
        head = run('-C', self.repo, 'rev-parse', 'HEAD')
        self.write_manifest(kind='existing', repo=str(self.repo), branch='main', old=head,
                             target='f' * 40, ref='not-a-valid-ref')
        with self.assertRaisesRegex(RuntimeError, '不完整'):
            module.apply()

    def test_apply_existing_rejects_non_fastforwardable_target(self):
        old = run('-C', self.repo, 'rev-parse', 'HEAD')
        # An orphan commit shares no history with `old`, so `old` is not its
        # ancestor and the fast-forward guard must reject it.
        run('-C', self.repo, 'checkout', '--orphan', 'divergent')
        (self.repo / 'VERSION').write_text('divergent\n', encoding='utf-8')
        run('-C', self.repo, 'add', 'VERSION')
        run('-C', self.repo, 'commit', '-m', 'orphan divergent change')
        divergent_target = run('-C', self.repo, 'rev-parse', 'HEAD')
        stage_ref = 'refs/pinkie-staged/' + '0' * 32
        run('-C', self.repo, 'update-ref', stage_ref, divergent_target)
        run('-C', self.repo, 'checkout', 'main')
        run('-C', self.repo, 'branch', '-D', 'divergent')
        self.assertEqual(run('-C', self.repo, 'rev-parse', 'HEAD'), old)
        self.write_manifest(kind='existing', repo=str(self.repo), branch='main', old=old,
                             target=divergent_target, ref=stage_ref)
        with self.assertRaisesRegex(RuntimeError, '不能安全快进'):
            module.apply()

    def test_apply_clone_rejects_path_outside_updates_directory(self):
        outside = self.root / 'elsewhere' / 'pinkie-repository-fake'
        outside.mkdir(parents=True)
        module.CONFIG.unlink()
        self.write_manifest(kind='clone', repo=str(outside), branch='main', old='', target='f' * 40, ref=None)
        with self.assertRaisesRegex(RuntimeError, '安装来源已改变'):
            module.apply()

    def test_apply_clone_rejects_name_not_matching_staging_prefix(self):
        module.UPDATES.mkdir(parents=True, exist_ok=True)
        bad_name = module.UPDATES / 'not-the-expected-prefix'
        bad_name.mkdir()
        module.CONFIG.unlink()
        self.write_manifest(kind='clone', repo=str(bad_name), branch='main', old='', target='f' * 40, ref=None)
        with self.assertRaisesRegex(RuntimeError, '安装来源已改变'):
            module.apply()

    def test_apply_clone_rejects_when_repo_already_configured(self):
        module.UPDATES.mkdir(parents=True, exist_ok=True)
        staged = module.UPDATES / 'pinkie-repository-already-configured'
        staged.mkdir()
        # CONFIG (set up in setUp) still points at a valid installed repo, so
        # selected_repo() is not None and clone-apply must refuse regardless
        # of what is inside the staged directory.
        self.write_manifest(kind='clone', repo=str(staged), branch='main', old='', target='f' * 40, ref=None)
        with self.assertRaisesRegex(RuntimeError, '安装来源已改变'):
            module.apply()

    # --- 只读 / 回滚边界 ---

    def test_apply_clone_backs_up_existing_managed_directory_before_replacing(self):
        module.CONFIG.unlink()
        module.MANAGED.mkdir(parents=True)
        (module.MANAGED / 'leftover.txt').write_text('old install remnant', encoding='utf-8')
        self.assertIsNone(module.selected_repo())
        module.UPDATES.mkdir(parents=True, exist_ok=True)
        staged = module.UPDATES / 'pinkie-repository-fresh'
        run('clone', '--branch', 'main', self.remote, staged)
        target = run('-C', staged, 'rev-parse', 'HEAD')
        self.write_manifest(kind='clone', repo=str(staged), branch='main', old='', target=target, ref=None)
        result = module.apply()
        self.assertEqual(Path(result['repo']), module.MANAGED.resolve())
        self.assertEqual(run('-C', module.MANAGED, 'rev-parse', 'HEAD'), target)
        backups = list(module.STATE.glob('repository.previous-*'))
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / 'leftover.txt').read_text(encoding='utf-8'), 'old install remnant')

    def test_prepare_cleans_up_staged_ref_on_failure_for_existing_repo(self):
        class FakeUUID:
            hex = '1' * 32
        with mock.patch.object(module.uuid, 'uuid4', return_value=FakeUUID()), \
             mock.patch.object(module, 'notes', side_effect=RuntimeError('boom')):
            with contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaisesRegex(RuntimeError, 'boom'):
                    module.prepare()
        stage_ref = 'refs/pinkie-staged/' + '1' * 32
        check = subprocess.run(['git', '-C', str(self.repo), 'rev-parse', '--verify', stage_ref],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.assertNotEqual(check.returncode, 0)
        self.assertFalse(module.MANIFEST.exists())

    def test_prepare_cleans_up_staging_directory_on_failure_for_first_install(self):
        module.DEFAULT_REMOTE = str(self.remote)
        module.CONFIG.unlink()
        with mock.patch.object(module, 'notes', side_effect=RuntimeError('boom')):
            with contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaisesRegex(RuntimeError, 'boom'):
                    module.prepare()
        leftovers = list(module.UPDATES.glob('pinkie-repository-*')) if module.UPDATES.exists() else []
        self.assertEqual(leftovers, [])
        self.assertFalse(module.MANIFEST.exists())

    def test_prepare_rejects_concurrent_download_when_lock_already_held(self):
        import fcntl
        module.UPDATES.mkdir(parents=True, exist_ok=True)
        lock_path = module.UPDATES / 'git-stage.lock'
        handle = open(lock_path, 'a+')
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            with self.assertRaisesRegex(RuntimeError, '已有更新正在下载'):
                module.prepare()
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)
            handle.close()

    # --- JSON / 参数校验与其它边界 ---

    def test_selected_repo_returns_none_when_configured_and_managed_repos_are_both_invalid(self):
        broken = self.root / 'not-a-repo'
        broken.mkdir()
        module.CONFIG.write_text('PINKIE_REPO=' + shlex.quote(str(broken)) + '\n', encoding='utf-8')
        self.assertFalse(module.MANAGED.exists())
        self.assertIsNone(module.selected_repo())

    def test_selected_repo_raises_when_config_sourcing_fails(self):
        module.CONFIG.write_text('exit 1\n', encoding='utf-8')
        with self.assertRaisesRegex(RuntimeError, '无法读取原有安装配置'):
            module.selected_repo()

    def test_branch_of_raises_on_detached_head(self):
        head = run('-C', self.repo, 'rev-parse', 'HEAD')
        run('-C', self.repo, 'checkout', head)
        with self.assertRaisesRegex(RuntimeError, '没有可更新的分支'):
            module.branch_of(self.repo)

    def test_ensure_clean_allows_untracked_but_blocks_tracked_changes(self):
        (self.repo / 'untracked.txt').write_text('new file', encoding='utf-8')
        module.ensure_clean(self.repo)  # should not raise
        (self.repo / 'VERSION').write_text('tracked edit\n', encoding='utf-8')
        with self.assertRaisesRegex(RuntimeError, '修改'):
            module.ensure_clean(self.repo)

    def test_remote_head_raises_without_matching_branch(self):
        with self.assertRaisesRegex(RuntimeError, '没有找到可用的更新分支'):
            module.remote_head(self.repo, 'no-such-branch')

    def test_remote_tag_raises_without_matching_tag(self):
        with self.assertRaisesRegex(RuntimeError, '没有找到这次发布对应的版本'):
            module.remote_tag(self.repo, 'v9.9.9-missing')

    def test_official_checkout_true_for_no_repo_false_for_fork(self):
        self.assertTrue(module.official_checkout(None))
        run('-C', self.repo, 'remote', 'set-url', 'origin', 'https://github.com/someone-else/fork.git')
        self.assertFalse(module.official_checkout(self.repo))


if __name__ == '__main__':
    unittest.main()
