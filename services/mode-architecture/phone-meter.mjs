import {createHash} from 'node:crypto';
import path from 'node:path';
import {isPhoneSessionKey} from './phone-memory.mjs';
import {readJson, writeJson} from './phone-store.mjs';

// A model_call is a logical invocation, NOT an HTTP bill. Store only completed turn counters.
const METER_SLOT = Symbol.for('pinkie.phoneMeterState');
function sharedMeterState(stateDir, slot = globalThis) {
  if (!stateDir) return {active: new Map(), finishing: new Map()};
  const bucket = slot[METER_SLOT] ||= new Map();
  const key = path.resolve(String(stateDir));
  let state = bucket.get(key);
  if (!state) { state = {active: new Map(), finishing: new Map()}; bucket.set(key, state); }
  return state;
}

export function registerPhoneMeter(api, stateDir, owner, now = Date.now) {
  const {active, finishing} = sharedMeterState(stateDir);
  function persist(target, row) {
    if (target !== file()) return;
    const rows = [row, ...readJson(target,[])].sort((a,b) => b.at - a.at);
    writeJson(target,rows.slice(0,100));
  }
  function flush(id) {
    const entry = finishing.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    finishing.delete(id);
    if (entry.attemptTotals && Object.keys(entry.attemptTotals).length) {
      Object.assign(entry.row, entry.attemptTotals, {tokenSource:'attempt',tokenMeasured:0});
    }
    persist(entry.target,entry.row);
  }
  function file() {
    const id = owner();
    if (!id || !stateDir) return null;
    return path.join(stateDir, 'phone-usage', createHash('sha256').update(String(id)).digest('hex')+'.json');
  }
  function listen(hook, fn) {
    api.on?.(hook, (e = {}, ctx = {}) => {
      try {
        const id = e.runId || ctx.runId;
        if (!id) return;
        let run = active.get(id);
        if (!run && hook === 'llm_output') run = finishing.get(id);
        const key = e.sessionKey || ctx.sessionKey;
        if (key && !isPhoneSessionKey(key)) return;
        if (!run && isPhoneSessionKey(key) && ['before_agent_run','model_call_started','model_call_ended','after_tool_call'].includes(hook)) {
          flush(id);
          const target = file();
          if (!target) return;
          if (active.size >= 128) active.delete(active.keys().next().value);
          run = {start:now(), target, calls:new Map(), ids:new Set(), tools:0, computer:0, reads:0, repeats:0, commands:0, batches:0, batchSteps:0, failures:0, unconfirmed:0};
          active.set(id,run);
        }
        if (run) fn(run,e,ctx,id);
      } catch { /* Never block work or log arguments on a diagnostics error. */ }
    });
  }
  listen('before_agent_run', () => {});
  listen('model_call_started', (r,e) => {
    if (e.callId && !r.calls.has(e.callId)) r.calls.set(e.callId,{at:now()});
  });
  listen('model_call_ended', (r,e) => {
    if (!e.callId) return;
    const call = r.calls.get(e.callId) || {at:now()-Math.max(0,Number(e.durationMs)||0)};
    call.outcome = e.outcome;
    if(Number.isSafeInteger(e.requestPayloadBytes) && e.requestPayloadBytes>=0) call.bytes=e.requestPayloadBytes;
    const u = e.usage && typeof e.usage === 'object' ? e.usage : e;
    // Missing usage is not a zero-cost request. Never coerce arbitrary payloads.
    const count = (...values) => values.find(v => Number.isSafeInteger(v) && v >= 0);
    const input = count(u.inputTokens, u.prompt_tokens, u.input_tokens, u.input);
    const output = count(u.outputTokens, u.completion_tokens, u.output_tokens, u.output);
    const cached = count(u.cachedTokens, u.cached_tokens, u.cacheRead,
      u.prompt_tokens_details?.cached_tokens, u.input_tokens_details?.cached_tokens, u.cached);
    const total = count(u.totalTokens, u.total_tokens, u.total);
    if (input !== undefined) call.inputTokens = input;
    if (output !== undefined) call.outputTokens = output;
    if (cached !== undefined) call.cachedTokens = cached;
    if (total !== undefined) call.totalTokens = total;
    r.calls.set(e.callId,call);
  });
  // The shipped core exposes usage on llm_output (per attempt), not on
  // model_call_ended. An attempt can cover multiple calls. Never count it as
  // another request or add it to per-call figures from a newer core.
  listen('llm_output', (r,e,ctx,id) => {
    const usage = e.usage;
    if (!usage || typeof usage !== 'object') return flush(id);
    const totals = r.attemptTotals ??= {};
    for (const [key, value] of Object.entries({
      inputTokens: usage.input, outputTokens: usage.output, cachedTokens: usage.cacheRead,
      cacheWriteTokens: usage.cacheWrite, totalTokens: usage.total,
    })) {
      if (Number.isSafeInteger(value) && value >= 0) totals[key] = (totals[key] ?? 0) + value;
    }
    flush(id);
  });
  listen('after_tool_call', (r,e,ctx) => {
    const token = e.toolCallId || ctx.toolCallId;
    if (token && r.ids.has(token)) return;
    if (token) r.ids.add(token);
    r.tools++;
    if (e.error || e.isError || e.result?.isError) r.failures++;
    if (e.result?.details?.verification === 'unconfirmed' || e.result?.details?.saveState === 'unconfirmed') r.unconfirmed++;
    const params=e.params??{};
    if (['exec','shell','shell_run','terminal'].includes(e.toolName)) r.commands++;
    let signature;
    if (e.toolName==='computer' || e.toolName==='computer_flow') {
      r.computer++;
      const steps=e.toolName==='computer_flow' && (params.do??'run')==='run' ? params.steps
        : params.action==='run_steps' ? params.arguments?.steps : undefined;
      if (Array.isArray(steps)) {r.batches++;r.batchSteps+=steps.length;}
      if (['get_window_state','get_desktop_state','list_windows','list_apps','get_browser_state','verify_state'].includes(params.action)) {
        r.reads++;
        // Same read, not necessarily a wasted read: UI state may have changed.
        signature=createHash('sha256').update(JSON.stringify(params)).digest('hex');
        if(signature===r.lastRead)r.repeats++;
      }
    }
    r.lastRead=signature;
  });
  listen('agent_end', (r,e,ctx,id) => {
    active.delete(id);
    if (r.target!==file() || (!r.calls.size && !r.tools)) return;
    const calls = [...r.calls.values()].sort((a,b)=>a.at-b.at);
    let left=0, peak=0;
    for (let i=0;i<calls.length;i++) {
      while (left<i && calls[i].at-calls[left].at>=60000) left++;
      peak = Math.max(peak,i-left+1);
    }
    const at=now();
    const measured=calls.filter(c=>c.bytes!==undefined);
    const tokenStats = {};
    for (const key of ['inputTokens', 'outputTokens', 'cachedTokens']) {
      const reported = calls.filter(call => call[key] !== undefined);
      if (reported.length) tokenStats[key] = reported.reduce((sum,call) => sum + call[key], 0);
    }
    const reportedTotals = calls.filter(call => call.totalTokens !== undefined);
    if (reportedTotals.length === calls.length && calls.length) {
      tokenStats.totalTokens = reportedTotals.reduce((sum, call) => sum + call.totalTokens, 0);
    }
    if (Object.keys(tokenStats).length) {
      tokenStats.tokenMeasured = calls.filter(c => c.inputTokens !== undefined && c.outputTokens !== undefined).length;
      if (tokenStats.totalTokens === undefined && tokenStats.tokenMeasured === calls.length && calls.length) {
        tokenStats.totalTokens = tokenStats.inputTokens + tokenStats.outputTokens;
      }
    } else if (r.attemptTotals && Object.keys(r.attemptTotals).length) {
      Object.assign(tokenStats, r.attemptTotals, {tokenSource: 'attempt', tokenMeasured: 0});
    }
    const summary = {reads:r.reads,repeats:r.repeats,commands:r.commands,batches:r.batches,
      measured:measured.length,requestBytes:measured.reduce((total,c)=>total+c.bytes,0),
      ...tokenStats,
      at, elapsedMs:at-r.start, calls:calls.length, peak60s:peak,
      errors:calls.filter(c=>c.outcome==='error').length, unfinished:calls.filter(c=>!c.outcome).length,
      tools:r.tools, computer:r.computer, batchSteps:r.batchSteps, toolErrors:r.failures, unconfirmed:r.unconfirmed};
    // The embedded runner fires agent_end with a message snapshot BEFORE
    // llm_output. Keep only counters briefly, never the snapshot or context.
    if (Array.isArray(e.messages) && calls.length && !Object.keys(tokenStats).length) {
      if (finishing.size >= 128) flush(finishing.keys().next().value);
      const timer = setTimeout(() => {
        try { flush(id); } catch { /* Diagnostics cannot interrupt a turn. */ }
      }, 3000);
      timer.unref?.();
      finishing.set(id,{target:r.target,row:summary,timer});
    } else {
      persist(r.target,summary);
    }
  });
  return () => {
    const target = file();
    if (!target) return;
    const rows=readJson(target,[]).slice(0,20);
    if(!rows.length)return;
    const desktop=rows.filter(row=>row.computer>0);
    const total=(list,key)=>list.reduce((sum,row)=>sum+(row[key]||0),0);
    return {...rows[0],recent:{turns:rows.length,calls:total(rows,'calls'),errors:total(rows,'errors'),
      computerTurns:desktop.length,computerCalls:total(desktop,'calls')}};
  };
}
