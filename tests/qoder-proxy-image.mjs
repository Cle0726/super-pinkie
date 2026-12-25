// 真的把 Qoder 容器起起来（CI 里，断网），官方命令行换成假的。没有真令牌。
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const docker = (...args) => execFileSync('docker', args, {encoding: 'utf8'}).trim();
// 官方命令行还认我们用的参数：不认会报 unknown option，认了才会走到登录那一步。
const real = spawnSync('docker', ['run', '--rm', '-i', '--network', 'none', '-e', 'QODER_TOKEN_FILE=/etc/hostname', '--entrypoint', 'timeout', 'qoder-proxy', '40', 'qodercli-shim.mjs', '-p', '--version', '-f', 'stream-json', '--model', 'auto', '--max-output-tokens', '16k'], {encoding: 'utf8'});
assert.doesNotMatch(real.stdout + real.stderr, /unknown option/i);
assert.doesNotMatch(real.stdout, /^\d+\.\d+\.\d+\s*$/, '用户的话没被当成参数');
assert.notEqual(spawnSync('docker', ['run', '--rm', 'qoder-proxy'], {encoding: 'utf8'}).status, 0, '没有口令不启动');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-'));
fs.chmodSync(dir, 0o755);
fs.writeFileSync(path.join(dir, 'token'), 'fake-token-0123456789');
fs.writeFileSync(path.join(dir, 'cli.mjs'), `import fs from 'node:fs'; const said = fs.readFileSync(0, 'utf8');
  console.log(JSON.stringify({type: 'system', subtype: 'init', tools: []}));
  console.log(JSON.stringify({type: 'assistant', message: {type: 'message', role: 'assistant', content: [{type: 'text', text: 'echo:' + (said.includes('--help me') ? 'ok' : 'no')}], stop_reason: 'end_turn'}}));`);
docker('network', 'create', '--internal', 'qoder-ci');
try {
  docker('run', '-d', '--name', 'qoder-ci', '--network', 'qoder-ci', '--read-only', '--tmpfs', '/home/node:uid=1000', '--tmpfs', '/tmp', '--cap-drop=all', '--security-opt=no-new-privileges', '--memory', '512m',
    '-e', 'PROXY_API_KEY=ci-gate', '-e', 'QODER_REAL_CLI=/token/cli.mjs', '-v', `${dir}:/token:ro`, 'qoder-proxy');
  const base = `http://${docker('inspect', '-f', '{{(index .NetworkSettings.Networks "qoder-ci").IPAddress}}', 'qoder-ci')}:8320`;
  for (let i = 0; ; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch (error) { if (i > 40) throw error; } await new Promise(done => setTimeout(done, 500)); }
  const ask = (stream, key = 'ci-gate') => fetch(`${base}/v1/chat/completions`, {method: 'POST', headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'}, body: JSON.stringify({model: 'auto', stream, messages: [{role: 'user', content: '--help me'}]})});
  assert.equal((await ask(false, 'wrong')).status, 401);
  assert.match((await (await ask(false)).json()).choices[0].message.content, /echo:ok/);
  assert.match(await (await ask(true)).text(), /echo:ok[\s\S]*\[DONE\]/);
  assert.equal((await fetch(`${base}/dashboard/`)).status, 404);
  assert.doesNotMatch(docker('logs', 'qoder-ci'), /fake-token|help me/);
  console.log('ok');
} catch (error) {
  console.log(docker('logs', '--tail', '60', 'qoder-ci'));
  throw error;
} finally {
  execFileSync('docker', ['rm', '-f', 'qoder-ci']); execFileSync('docker', ['network', 'rm', 'qoder-ci']);
}
