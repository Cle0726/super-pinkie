// 干到一半被打断（断电、崩溃、更新）也要接着做完：开工记一笔，收工划掉，重启后还留着的就是没做完的。
//
// 内核自己也会续，但被打断时正在用工具、或新对话的第一句话还没存下来，它会放弃。这里只补它放弃的。
import {readJson, writeJson} from './phone-store.mjs';

const TOO_OLD_MS = 24 * 3600_000, MAX_TRIES = 2;

export function createRunLedger({file, send, entry, log = () => {}, now = Date.now}) {
  const read = () => { const rows = readJson(file, {}); return rows && typeof rows === 'object' && !Array.isArray(rows) ? rows : {}; };
  const edit = change => { try { const rows = read(); change(rows); writeJson(file, rows); } catch { /* 记不上只是不能续，不能影响这一轮 */ } };
  let left = null;

  function began(session, prompt) {
    edit(rows => {
      const before = rows[session], text = String(prompt || ''), again = before?.tries && text.includes('【接着做】');
      rows[session] = {at: now(), prompt: again ? before.prompt : text.slice(0, 20_000), ...(before?.tries ? {tries: before.tries} : {})};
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
      try {
        await send({session, key: `pinkie-resume:${run.at}:${(run.tries || 0) + 1}`, message: `【接着做】刚才电脑或碧琪重启了，这件事没有做完。先核对现场，看上一步到底做成了没有：已经做成的不要重复，尤其是已经发出去、提交或付款的。然后接着做完。\n\n原来的要求：\n${run.prompt}`});
        log(`resumed ${session}`);
      } catch { log(`resume failed ${session}`); }
    }
  }
  return {began, ended, boot, resume};
}
