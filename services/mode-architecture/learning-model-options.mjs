// 学习模式的模型输出与思考强度兼容层：不参与普通聊天模型选择。
export function parseModelJson(text) {
  const source = String(text || '').trim();
  if (!source) return null;
  const tryParse = raw => {
    const s = String(raw || '').trim();
    if (!s) return null;
    try { return JSON.parse(s); } catch { /* 字符串里有真实换行 */ }
    try { return JSON.parse(s.replace(/\r?\n/g, '\\n')); } catch { /* 再抽 text 字段 */ }
    const matched = s.match(/^\{\s*"text"\s*:\s*"([\s\S]*)"\s*\}\s*$/);
    if (!matched) return null;
    return {text: matched[1].replace(/\\n/g, '\n').replace(/\\"/g, '"')};
  };
  const direct = tryParse(source);
  if (direct) return direct;
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) {
    const inside = tryParse(fenced[1]);
    if (inside) return inside;
  }
  const firstBrace = source.indexOf('{');
  const lastBrace = source.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace && (firstBrace > 0 || lastBrace < source.length - 1)) {
    const sliced = tryParse(source.slice(firstBrace, lastBrace + 1));
    if (sliced) return sliced;
  }
  return null;
}

// 默认优先用 low 档思考强度：像 clekk/gpt-6-luna 这类推理模型在 high 档做长篇讲解/翻译拆解时，
// 非流式思考时间极易超过本地中转 75s 上游超时而返回 503；low 档可在 20–35s 稳定返回完整讲解。
export function builtinReasoningEffort(entry, prefer = 'low') {
  const pref = String(prefer || 'low').toLowerCase();
  if (pref === 'none' || pref === 'off') return '';
  const declared = entry?.compat?.supportedReasoningEfforts;
  const order = pref === 'high'
    ? ['high', 'medium', 'low', 'minimal']
    : pref === 'medium'
      ? ['medium', 'low', 'high', 'minimal']
      : pref === 'minimal'
        ? ['minimal', 'low', 'medium', 'high']
        : ['low', 'minimal', 'medium', 'high'];
  if (!Array.isArray(declared) || !declared.length) {
    if (entry?.reasoning !== true) return '';
    return ['low', 'minimal', 'medium', 'high'].includes(pref) ? pref : 'low';
  }
  const levels = new Set(declared.map(value => String(value).toLowerCase()));
  return order.find(level => levels.has(level)) || '';
}
