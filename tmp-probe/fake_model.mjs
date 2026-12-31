// 临时量测用的假模型：收到「跑测试」就一轮一轮地调 exec 跑假测试，中间慢慢说话；别的话直接回一句。
import http from 'node:http';
const [port, script, rounds, lines, seconds] = [Number(process.argv[2]), process.argv[3], Number(process.argv[4]), process.argv[5], process.argv[6]];
const wait = ms => new Promise(r => setTimeout(r, ms));
const flat = c => typeof c === 'string' ? c : (c || []).map(p => p.text || '').join('\n');
let calls = 0;
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  if (!req.url.endsWith('/chat/completions')) { res.writeHead(200, {'Content-Type': 'application/json'}); return res.end('{"data":[{"id":"m"}]}'); }
  const raw = Buffer.concat(chunks); const body = JSON.parse(raw);
  const messages = body.messages || [];
  const at = messages.findLastIndex(m => m.role === 'user' && flat(m.content).includes('跑测试'));
  const done = messages.slice(at + 1).filter(m => m.role === 'tool').length;
  calls += 1;
  console.log(JSON.stringify({t: Date.now(), call: calls, stream: body.stream, bytes: raw.length, messages: messages.length, at, done, tools: (body.tools || []).length}));
  const piece = (delta, finish = null) => `data: ${JSON.stringify({id: 'x', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{index: 0, delta, finish_reason: finish}]})}\n\n`;
  if (!body.stream) { res.writeHead(200, {'Content-Type': 'application/json'}); return res.end(JSON.stringify({id: 'x', object: 'chat.completion', created: 1, model: 'm', choices: [{index: 0, message: {role: 'assistant', content: '好'}, finish_reason: 'stop'}], usage: {prompt_tokens: 1, completion_tokens: 1, total_tokens: 2}})); }
  res.writeHead(200, {'Content-Type': 'text/event-stream'});
  res.write(piece({role: 'assistant', content: ''}));
  if (at >= 0) {
    for (let i = 0; i < 12; i += 1) { res.write(piece({reasoning_content: `我想先确认第 ${done + 1} 轮的第 ${i} 个用例为什么慢，我再决定要不要改。`})); await wait(40); }
    for (let i = 0; i < 20; i += 1) { res.write(piece({content: i % 10 === 9 ? `我在第 ${done + 1} 轮把 \`module-${i}\` 这块先看一下。\n\n` : `我正在看第 ${i} 处改动，`})); await wait(60); }
    if (done < rounds) {
      const command = `node "${script}" ${lines} ${seconds} ${done + 1}`;
      res.write(piece({tool_calls: [{index: 0, id: `call_${Date.now()}`, type: 'function', function: {name: 'exec', arguments: JSON.stringify({command, yieldMs: 110000, timeout: 180})}}]}));
      res.write(piece({}, 'tool_calls'));
    } else { res.write(piece({content: '测试都跑完了，全部通过。'})); res.write(piece({}, 'stop')); }
  } else { res.write(piece({content: '知道了。'})); res.write(piece({}, 'stop')); }
  res.end('data: [DONE]\n\n');
}).listen(port, '127.0.0.1', () => console.log('fake model on ' + port));
