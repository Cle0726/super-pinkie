import {createHash} from 'node:crypto';
import path from 'node:path';
import {isPhoneSessionKey} from './phone-memory.mjs';
import {readJson, writeJson} from './phone-store.mjs';

// A model_call is a logical invocation, NOT an HTTP bill. Store only completed turn counters.
export function registerPhoneMeter(api, stateDir, owner, now = Date.now) {
  const active = new Map();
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
        const key = e.sessionKey || ctx.sessionKey;
        if (key && !isPhoneSessionKey(key)) return;
        if (!run && isPhoneSessionKey(key) && ['before_agent_run','model_call_started','model_call_ended','after_tool_call'].includes(hook)) {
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
    if (input !== undefined) call.inputTokens = input;
    if (output !== undefined) call.outputTokens = output;
    if (cached !== undefined) call.cachedTokens = cached;
    r.calls.set(e.callId,call);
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
    if (Object.keys(tokenStats).length) {
      tokenStats.tokenMeasured = calls.filter(c => c.inputTokens !== undefined && c.outputTokens !== undefined).length;
    }
    const summary = {reads:r.reads,repeats:r.repeats,commands:r.commands,batches:r.batches,
      measured:measured.length,requestBytes:measured.reduce((total,c)=>total+c.bytes,0),
      ...tokenStats,
      at, elapsedMs:at-r.start, calls:calls.length, peak60s:peak,
      errors:calls.filter(c=>c.outcome==='error').length, unfinished:calls.filter(c=>!c.outcome).length,
      tools:r.tools, computer:r.computer, batchSteps:r.batchSteps, toolErrors:r.failures, unconfirmed:r.unconfirmed};
    const rows = readJson(r.target,[]);
    writeJson(r.target,[summary,...rows.slice(0,99)]);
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
