// 假模型：decide({said, called, messages}) 决定说什么（{text}）、调哪个工具（{tool, args}）、一段一段慢慢说（{pieces, everyMs}）或卡住不回（{hang}）。
const flat = content => typeof content === 'string' ? content : (content || []).map(part => part.text || '').join('\n');
export async function replyAsModel(body, res, decide) {
  const messages = body.messages || [], at = messages.findLastIndex(item => item.role === 'user');
  const got = await decide({said: flat(messages[at]?.content), called: messages.slice(at + 1).filter(item => item.role === 'tool').length, messages, tools: (body.tools || []).map(item => item.function?.name)});
  const piece = (delta, finish = null) => res.write(`data: ${JSON.stringify({id: 'x', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{index: 0, delta, finish_reason: finish}]})}\n\n`);
  res.writeHead(200, {'Content-Type': 'text/event-stream'});
  if (got.hang) return piece({role: 'assistant', content: '正在做'});
  if (got.tool) { piece({role: 'assistant', tool_calls: [{index: 0, id: `call_${Date.now()}`, type: 'function', function: {name: got.tool, arguments: JSON.stringify(got.args)}}]}); piece({}, 'tool_calls'); }
  else if (got.pieces) {
    for (const text of got.pieces) { piece({role: 'assistant', content: text}); await new Promise(resolve => setTimeout(resolve, got.everyMs)); }
    piece({}, 'stop');
  } else { piece({role: 'assistant', content: got.text}); piece({}, 'stop'); }
  res.end('data: [DONE]\n\n');
}
