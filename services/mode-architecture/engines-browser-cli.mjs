#!/usr/bin/env node
// 外部引擎（Claude Code / Codex / Antigravity 等）调用碧琪内置浏览器（app_browser）的小工具。
// 服务端：engines-browser.mjs（仅监听 127.0.0.1，校验按会话签发的 HMAC 令牌，再转调 app_browser）。
// 用法：node engines-browser-cli.mjs --url http://127.0.0.1:<端口>/browser --token <令牌> '{"action":"open","url":"https://example.com"}'
//   也可从标准输入传入 JSON；只往 127.0.0.1 发，结果打印为 JSON，失败时退出码 1。
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] || '' : ''; };
const url = flag('--url'), token = flag('--token');
const fail = message => { process.stdout.write(JSON.stringify({ok: false, error: message}) + '\n'); process.exit(1); };

let target;
try { target = new URL(url); } catch { fail('--url 写碧琪内置浏览器说明里给的地址'); }
if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') fail('只能发到本机 127.0.0.1');
if (!token) fail('--token 写碧琪内置浏览器说明里给的令牌');

async function input() {
  if (args.length) return args.join(' ');
  if (process.stdin.isTTY) fail('把请求 JSON 写在最后一个参数里，或从标准输入传入');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const raw = (await input()).replace(/^\uFEFF/, '').trim();
let body;
try { body = JSON.parse(raw || '{}'); } catch { fail('请求不是合法的 JSON'); }
try {
  const response = await fetch(target, {
    method: 'POST',
    headers: {'content-type': 'application/json', authorization: `Bearer ${token}`},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const text = await response.text();
  let result;
  try { result = JSON.parse(text); } catch { fail(`服务回的不是 JSON（HTTP ${response.status}）`); }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  process.exit(result?.ok === false ? 1 : 0);
} catch (error) {
  fail(`连不上碧琪内置浏览器服务：${error?.message || error}（碧琪重启或关闭了外部引擎；在对话里再发一句话会拿到新令牌）`);
}
