// 干到一半被打断（断电、崩溃、更新）也要接着做完：开工记一笔，收工划掉，重启后还留着的就是没做完的。
//
// 内核自己也会续，但被打断时正在用工具、或新对话的第一句话还没存下来，它会放弃。这里只补它放弃的。
import {readJson, writeJson} from './phone-store.mjs';

const TOO_OLD_MS = 24 * 3600_000, MAX_TRIES = 2;
const RESUME_CONTROL_PREFIX = '[pinkie-watchdog]';
const LEADING_ENVELOPE_TIMESTAMP_RE =
  /^(?:\[(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+)?\d{4}-\d{2}-\d{2}[^\]\n]*\]\s*)+/u;
const INTERNAL_CONTROL_RE =
  /^(?:\[pinkie-(?:watchdog|tier-control|tier|integrity|marathon|session-wake|session-message)\]|(?:\[System\]\s*)?Your previous turn was interrupted by a gateway restart|Continue the OpenClaw runtime event\.?$|【接着做】刚才电脑或碧琪重启了|【自动续接保护】|【压缩续工恢复】|【全局交付真实性门禁】|【档位控制器】|【计划续跑】|Pre-compaction memory flush\b|Before accepting the previous final answer, apply this revision request|Read HEARTBEAT\.md if it exists)/iu;

// 去掉钩子塞给模型的附加上下文（工作台、未完成清单、长期记忆等），防止重启续跑时把系统提示拼进用户消息。
export function cleanPromptForLedger(prompt) {
  let text = String(prompt || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>[\s\S]*?<<<END_OPENCLAW_INTERNAL_CONTEXT>>>/g, '')
    .replace(/<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>[\s\S]*$/g, '')
    .replace(/\n*\s*【(?:学习)?工作台】[\s\S]*$/, '')
    .replace(/\n*\s*【上一份清单还没做完】[\s\S]*$/, '')
    .replace(/\n*\s*【当前模式独立长期记忆[^\n]*】[\s\S]*$/, '')
    .trim();
  const stripped = text.replace(LEADING_ENVELOPE_TIMESTAMP_RE, '').trimStart();
  if (!stripped || INTERNAL_CONTROL_RE.test(stripped)) return '';
  return text;
}

export function createRunLedger({file, send, entry, log = () => {}, now = Date.now}) {
  const read = () => { const rows = readJson(file, {}); return rows && typeof rows === 'object' && !Array.isArray(rows) ? rows : {}; };
  const edit = change => { try { const rows = read(); change(rows); writeJson(file, rows); } catch { /* 记不上只是不能续，不能影响这一轮 */ } };
  let left = null;

  function began(session, prompt) {
    edit(rows => {
      const before = rows[session], text = String(prompt || ''), again = before?.tries && text.includes('【接着做】');
      if (again) {
        rows[session] = {at: now(), prompt: cleanPromptForLedger(before.prompt).slice(0, 20_000), tries: before.tries};
        return;
      }
      const cleaned = cleanPromptForLedger(text);
      if (!cleaned) {
        if (before) rows[session] = {...before, at: now(), prompt: cleanPromptForLedger(before.prompt).slice(0, 20_000)};
        return;
      }
      rows[session] = {at: now(), prompt: cleaned.slice(0, 20_000), ...(before?.tries ? {tries: before.tries} : {})};
    });
  }
  function ended(session) { if (left) delete left[session]; if (read()[session]) edit(rows => { delete rows[session]; }); }

  // 启动时先把上次留下的记下来；内核要先试一轮，隔一会儿再看它有没有放弃。
  const boot = () => { left = read(); return Object.keys(left).length; };
  async function resume() {
    const waiting = left || {}; left = null;
    for (const [session, run] of Object.entries(waiting)) {
      const state = await Promise.resolve(entry(session)).catch(() => null);
      const drop = () => edit(rows => { if (rows[session]?.at === run.at) delete rows[session]; });
      if (now() - run.at > TOO_OLD_MS || (run.tries || 0) >= MAX_TRIES) { drop(); continue; }
      if (state && !(state.abortedLastRun === true && state.status === 'failed')) { if (state.status !== 'running') drop(); continue; }
      edit(rows => { rows[session] = {...run, tries: (run.tries || 0) + 1}; });
      const original = cleanPromptForLedger(run.prompt);
      const message = `${RESUME_CONTROL_PREFIX} 【接着做】刚才电脑或碧琪重启了，这件事没有做完。先核对现场，看上一步到底做成了没有：已经做成的不要重复，尤其是已经发出去、提交或付款的。然后接着做完。`
        + (original ? `\n\n原来的要求：\n${original}` : '');
      try {
        await send({session, key: `pinkie-resume:${run.at}:${(run.tries || 0) + 1}`, message});
        log(`resumed ${session}`);
      } catch { log(`resume failed ${session}`); }
    }
  }
  return {began, ended, boot, resume};
}
