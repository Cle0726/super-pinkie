#!/usr/bin/env node
// 夹在 qoder-proxy 和官方 qodercli 之间，只换参数，不碰协议：
// 1. 官方命令行自带读写文件、跑命令的工具，这里全关掉；
// 2. 用户的话改走标准输入，不然以 -- 开头的话会被当成参数；
// 3. 令牌每次从文件读，换令牌不用重启；报错里出现令牌就盖掉。
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const promptOf = argv => (argv[0] === '-p' ? String(argv[1] ?? '') : '');
export function cliArgs(argv) {
  const rest = argv.slice(2), value = name => { const at = rest.indexOf(name), found = at < 0 ? '' : rest[at + 1] ?? ''; return /^[\w.][\w.:/-]*$/.test(found) ? found : ''; };
  const model = value('--model'), max = value('--max-output-tokens');
  return ['-p', '--output-format', 'stream-json', '--tools', '', '--strict-mcp-config', '--no-session-persistence', ...(model ? ['--model', model] : []), ...(max ? ['--max-output-tokens', max] : [])];
}

function main() {
  const argv = process.argv.slice(2);
  let token = ''; try { token = fs.readFileSync(process.env.QODER_TOKEN_FILE || '/token/token', 'utf8').trim(); } catch {}
  if (!token) { console.error('还没有 Qoder 令牌。'); process.exitCode = 1; return; }
  const {PROXY_API_KEY: _, DASHBOARD_SECRET: __, ...env} = process.env;
  const child = spawn(process.execPath, [process.env.QODER_REAL_CLI || '/usr/local/lib/node_modules/@qoder-ai/qodercli/bundle/qodercli.js', ...cliArgs(argv)],
    {cwd: process.env.QODER_WORKDIR || '/work', env: {...env, QODER_PERSONAL_ACCESS_TOKEN: token}, stdio: ['pipe', 'inherit', 'pipe']});
  let errors = '';
  child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-8000); });
  child.stdin.on('error', () => {});
  child.stdin.end(promptOf(argv));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
  child.on('error', () => { console.error('qodercli 没能启动。'); process.exitCode = 1; });
  child.on('close', code => { if (errors) process.stderr.write(errors.replaceAll(token, '***')); process.exitCode = code ?? 1; });
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main();
