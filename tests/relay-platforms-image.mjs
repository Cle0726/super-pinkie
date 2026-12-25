// 真的把带插件的内核起起来（CI 里，断网跑），用假账号走中控台的导入和列表。没有真账号，也连不到任何上游。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createCore, createPlatforms} from '../services/control-center/platforms.mjs';
import {createRelayPlatforms} from '../services/control-center/relay-platforms.mjs';

const docker = (...args) => execFileSync('docker', args, {encoding: 'utf8'}).trim();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extra-')), config = path.join(dir, 'config.yaml');
fs.writeFileSync(config, fs.readFileSync('services/relay-platforms/config.example.yaml', 'utf8').replace('换成随机串-给中转站线路用', 'ci-gate').replace('换成随机串-给中控台用', 'ci-admin'));
// 内部网络：容器出不去，宿主机能连进来。
docker('network', 'create', '--internal', 'relay-ci');
try {
  docker('run', '-d', '--name', 'relay-ci', '--network', 'relay-ci', '-v', `${config}:/CLIProxyAPI/config.yaml`, 'relay-platforms');
  const ip = docker('inspect', '-f', '{{(index .NetworkSettings.Networks "relay-ci").IPAddress}}', 'relay-ci');
  const core = createCore({base: `http://${ip}:8318`, password: 'ci-admin'});
  for (let i = 0; ; i++) { try { await core('GET', 'auth-files'); break; } catch (error) { if (i > 60) throw error; await new Promise(done => setTimeout(done, 1000)); } }
  const db = new DatabaseSync(':memory:');
  const platforms = createRelayPlatforms({main: createPlatforms({core, db}), core, db, gateway: `http://${ip}:8318`});
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const out = await platforms.importFiles([{name: 'all.json', content: JSON.stringify([
    {uid: 'ci-user', nickname: 'ci', access_token: 'fake-access', refresh_token: 'fake-refresh', domain: 'copilot.tencent.com', expires_at: expires},
    {type: 'kiro', accessToken: 'fake-kiro', refreshToken: 'fake-kiro-refresh', clientId: 'c', clientSecret: 's', authMethod: 'builder-id', region: 'us-east-1', expiresAt: new Date(expires * 1000).toISOString()},
    {type: 'cursor', access_token: `h.${Buffer.from(JSON.stringify({sub: 'ci-cursor', exp: expires})).toString('base64url')}.s`, refresh_token: 'fake-cursor-refresh', email: 'ci@example.com'},
  ])}]);
  assert.deepEqual([out.added.length, out.failed], [3, []]);
  await new Promise(done => setTimeout(done, 3000));
  assert.equal((await platforms.accounts('codebuddy')).length, 1, '插件认下了 CodeBuddy 账号');
  assert.equal((await platforms.accounts('kiro')).length, 1, '插件认下了 Kiro 账号');
  assert.equal((await platforms.accounts('cursor')).length, 1, '插件认下了 Cursor 账号');
  assert.match((await platforms.login('cursor')).url, /^https:\/\/cursor\.com\/loginDeepControl/);
  assert.ok((await platforms.models('kiro')).length > 0, 'Kiro 有模型清单');
  assert.equal((await platforms.exportAccounts({platform: 'codebuddy'})).count, 1);
  console.log('ok');
} catch (error) {
  console.log(docker('logs', '--tail', '80', 'relay-ci'));
  throw error;
} finally {
  execFileSync('docker', ['rm', '-f', 'relay-ci']); execFileSync('docker', ['network', 'rm', 'relay-ci']);
}
