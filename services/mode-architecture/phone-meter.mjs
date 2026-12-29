import {createHash} from 'node:crypto';
import fs from 'node:fs';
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

// The phone gateway and the runner may have separate plugin instances. Match their
// state roots, never "the most recent session". Only hashes, counters and exact
// artifact version references are persisted, not prompts, paths or tool arguments.
const TASK_SCOPES = Symbol.for('pinkie.phoneTaskScopes');
const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const counters = ['inputTokens','outputTokens','cachedTokens','cacheWriteTokens','requestBytes','calls','errors','tools'];
const present = n => Number.isSafeInteger(n) && n >= 0;
function combined(rows) {
  const result = {};
  for (const field of counters) {
    const counts = rows.map(r => r[field]).filter(present);
    if (counts.length) result[field] = counts.reduce((a,b) => a+b,0);
  }
  const covered = rows.filter(r => present(r.totalTokens) && r.complete !== false);
  const known = rows.map(r => r.totalTokens ?? r.knownTokens).filter(present);
  result.missing = rows.length - covered.length;
  result.complete = rows.length > 0 && !result.missing;
  if (known.length) result.knownTokens = known.reduce((a,b) => a+b,0);
  if (result.complete) result.totalTokens = result.knownTokens;
  return result;
}
// A provider may report only part of a multi-attempt run. Do not present
// the measured attempts as a complete total in that case.
function attemptStats(run) {
  if (!run.attemptTotals || !Object.keys(run.attemptTotals).length) return;
  const stats = {...run.attemptTotals, tokenSource:'attempt', tokenMeasured:0};
  if (run.partialAttempt && present(stats.totalTokens)) {
    stats.knownTokens = stats.totalTokens;
    delete stats.totalTokens;
  }
  return stats;
}
function attemptFields(usage) {
  const fields = {inputTokens:usage?.input, outputTokens:usage?.output, cachedTokens:usage?.cacheRead,
    cacheWriteTokens:usage?.cacheWrite, totalTokens:usage?.total};
  return Object.fromEntries(Object.entries(fields).filter(([,n]) => present(n)));
}
function summary(task) {
  const parts = Object.values(task.runs).map(({phase, at, usage}) => ({phase,at,...usage}));
  return {id:task.id, at:task.at, kind:task.kind, ...combined(parts), parts};
}

function periods(tasks, now, truncated) {
  const day = new Date(now); day.setHours(0,0,0,0);
  const week = new Date(day); week.setDate(day.getDate()-6);
  const parts = tasks.flatMap(t => Object.values(t.runs));
  const since = date => {
    const rows = parts.filter(r => r.at >= date.getTime()).map(r => r.usage || {});
    const stats = combined(rows);
    if (truncated && tasks.at(-1)?.at >= date.getTime()) {
      stats.complete = false;
      delete stats.totalTokens;
    }
    return stats;
  };
  return {today:since(day),last7Days:since(week),truncated};
}

function scope(root) {
  const scopes = globalThis[TASK_SCOPES] ??= new Map();
  const key = path.resolve(root);
  if (!scopes.has(key)) scopes.set(key,{});
  return scopes.get(key);
}
export function phoneTasksFor(root) { return scope(root).book; }
export function registerPhoneOutputs(root, resolve) { scope(root).outputs = resolve; }

export function connectPhoneTasks(sharedDir, stateDir, owner, now = Date.now) {
  if (!stateDir || !sharedDir || typeof owner !== 'function') return;
  const slot = scope(sharedDir);
  const state = sharedMeterState(stateDir);
  const account = () => {
    try {
      const id = owner();
      return id ? digest('account',String(id)) : '';
    } catch { return ''; }
  };
  const ref = (session,id) => digest('run',session,id);
  function change(fn) {
    const who = account();
    if (!who) return;
    const file = path.join(stateDir,'phone-tasks',who+'.json');
    const data = readJson(file,null);
    if (!data && fs.existsSync(file)) return; // Never replace a damaged ledger with an empty one.
    const tasks = data ? data.tasks : [];
    if (!Array.isArray(tasks)) return;
    const find = key => tasks.find(task => task.runs[key]);
    const save = () => {
      // Retain recent jobs as whole units, never evict individual calls from a total.
      if (tasks.length > 1000) {
        tasks.sort((a,b) => b.at - a.at);
        if (data) data.truncated = true;
        tasks.length = 1000;
      }
      writeJson(file,{...data,tasks});
    };
    // A damaged ledger must not block non-accounting work or grant access.
    try { return fn({tasks,find,save,who,truncated:Boolean(data?.truncated)}); }
    catch { return undefined; }
  }
  const book = {
    account,
    start(session,id) {
      if (!isPhoneSessionKey(session) && !session?.includes(':pinkie-child:')) return;
      const run = ref(session,id);
      return change(({tasks,find,save,who}) => {
        let task = find(run);
        const retry = /^pinkie-watchdog-(.+)-[1-9]\d*$/.exec(id);
        if (!task && retry) {
          task = find(ref(session,retry[1]));
          if (task) {
            task.runs[run] = {at:now(),phase:'retry',from:ref(session,retry[1])};
            save();
          }
        }
        if (!task) {
          if (!isPhoneSessionKey(session)) return;
          task = {id:run,at:now(),session:digest(session),kind:'direct',
            runs:{[run]:{at:now(),phase:'phone'}}};
          tasks.unshift(task);
          save();
        }
        return {who,run,phase:task.runs[run].phase,startedAt:now()};
      });
    },
    isRetry(parent, child, id) {
      const retry = /^pinkie-watchdog-(.+)-[1-9]\d*$/.exec(id);
      if (!retry || !isPhoneSessionKey(parent)) return false;
      return change(({find}) => {
        const original = ref(child,retry[1]), task = find(original);
        return task?.session === digest(parent) && task.runs[original]?.child === digest(child);
      });
    },
    delegate(parent, parentRun, child, startRun, consult) {
      if (!isPhoneSessionKey(parent) || !parentRun) return false;
      return change(({find,save}) => {
        const task = find(ref(parent,parentRun));
        if (!task || task.session !== digest(parent)) return false;
        const key = ref(child,startRun);
        if (find(key)) return false;
        task.kind = consult && task.kind !== 'delegated' ? 'consult' : 'delegated';
        task.runs[key] = {at:now(),phase:consult?'consult':'project',child:digest(child)};
        save();
        return true;
      });
    },
    report(parent, child, runId, reportId, text, failed) {
      if (!isPhoneSessionKey(parent)) return;
      change(({find,save,who}) => {
        const run = ref(child,runId), task = find(run);
        if (!task || task.session !== digest(parent)) return;
        const row = task.runs[run], original = task.runs[row.from] || row;
        if (original.child !== digest(child) || row.report) return;
        row.report = digest(reportId);
        if (!failed && original.phase === 'project') {
          row.files = (slot.outputs?.(child,runId,text,who) || []).map(file => ({...file,run}));
        }
        save();
      });
    },
    wake(parent, reportId, wakeId) {
      if (!isPhoneSessionKey(parent) || !reportId) return;
      change(({tasks,save}) => {
        const task = tasks.find(t => t.session === digest(parent) &&
          Object.values(t.runs).some(row => row.report === digest(reportId)));
        if (!task) return;
        task.runs[ref(parent,wakeId)] ??= {at:now(),phase:'summary'};
        save();
      });
    },
    finish(link,row) {
      if (!link) return;
      change(({find,save,who}) => {
        if (who !== link.who) return;
        const task = find(link.run);
        if (!task) return;
        const entry = task.runs[link.run];
        // Upsert instead of appending: a repeated completion or an enriched
        // receipt must not turn the same invocation into a second charge.
        if (present(entry.usage?.totalTokens)) return;
        // Assignment may precede execution by a day if a revision was queued.
        if (!entry.usage && present(link.startedAt)) entry.at = link.startedAt;
        entry.usage = Object.fromEntries([...counters,'totalTokens','knownTokens'].filter(k=>present(row[k])).map(k=>[k,row[k]]));
        save();
      });
    },
    late(session,id,usage) {
      if (!present(usage?.total) || (!isPhoneSessionKey(session) && !session?.includes(':pinkie-child:'))) return;
      change(({find,save}) => {
        const run = ref(session,id);
        const row = find(run)?.runs[run]?.usage;
        // No inference for several calls: an isolated attempt might only cover
        // one of them. Never insert a new job based on an unpaired callback.
        if (!row || row.calls !== 1 || present(row.totalTokens) || present(row.knownTokens)) return;
        Object.assign(row,attemptFields(usage));
        save();
      });
    },
    forSession(session, withUsage = true) {
      if (!isPhoneSessionKey(session)) return;
      return change(({tasks,truncated}) => {
        const sessionHash = digest(session);
        const list = tasks.filter(t => t.session === sessionHash).sort((a,b) => b.at-a.at);
        const grants = new Map();
        for (const task of list) for (const row of Object.values(task.runs)) {
          for (const file of row.files || []) grants.set(file.id+':'+file.v,{...file,task:task.id});
        }
        const match = (item,v) => {
          const grant = grants.get(item.id+':'+v.v);
          return grant && grant.sha === v.sha256 && grant.run === ref(v.sessionKey,v.runId) ? grant.task : null;
        };
        if (!withUsage) return {match};
        const recent = list.slice(0,20).map(summary);
        const runs = new Map();
        for (const task of list) for (const run of Object.keys(task.runs)) runs.set(run,task);
        const taskFor = (key,id) => runs.get(ref(key,id));
        const usageFor = (key,id) => {
          const task = taskFor(key,id);
          if (task) return recent.find(r => r.id === task.id) || summary(task);
        };
        return {match,taskFor,usageFor,usage:{latest:recent[0],recent,...periods(tasks,now(),truncated)}};
      });
    },
    profile() {
      return change(({tasks,truncated}) => tasks.length
        ? {taskUsage:summary(tasks[0]), ...periods(tasks,now(),truncated)} : undefined);
    },
  };
  state.book = slot.book = book;
  return book;
}

export function registerPhoneMeter(api, stateDir, owner, now = Date.now) {
  const state = sharedMeterState(stateDir);
  const {active, finishing} = state;
  function persist(target, row, link) {
    if (target !== file()) return;
    state.book?.finish(link,row);
    if (link && !['phone','summary'].includes(link.phase)) return;
    const rows = [row, ...readJson(target,[])].sort((a,b) => b.at - a.at);
    writeJson(target,rows.slice(0,100));
  }
  function flush(id) {
    const entry = finishing.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    finishing.delete(id);
    Object.assign(entry.row,attemptStats(entry));
    persist(entry.target,entry.row,entry.link);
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
        const key = e.sessionKey || ctx.sessionKey;
        let run = active.get(id);
        if (!run && hook === 'llm_output') {
          run = finishing.get(id);
          if (!run && key) return state.book?.late(key,id,e.usage);
        }
        if (run && key && key !== run.session) return;
        if (!run && key && ['before_agent_run','model_call_started','model_call_ended','after_tool_call'].includes(hook)) {
          const link = state.book?.start(key,id);
          if (!link && !isPhoneSessionKey(key)) return;
          flush(id);
          const target = file();
          if (!target) return;
          if (active.size >= 128) active.delete(active.keys().next().value);
          run = {start:now(), target, session:key, link, calls:new Map(), ids:new Set(), tools:0, computer:0, reads:0, repeats:0, commands:0, batches:0, batchSteps:0, failures:0, unconfirmed:0};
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
    const written = count(u.cacheWrite, u.cacheWriteTokens, u.cache_creation_input_tokens);
    if (written !== undefined) call.cacheWriteTokens = written;
    if (total !== undefined) call.totalTokens = total;
    r.calls.set(e.callId,call);
  });
  // The shipped core exposes usage on llm_output (per attempt), not on
  // model_call_ended. An attempt can cover multiple calls. Never count it as
  // another request or add it to per-call figures from a newer core.
  listen('llm_output', (r,e,ctx,id) => {
    const usage = e.usage;
    if (e.attemptId) {
      const seen = r.attempts ??= new Set();
      if (seen.has(e.attemptId)) return;
      seen.add(e.attemptId);
    }
    if (!present(usage?.total)) r.partialAttempt = true;
    if (!usage || typeof usage !== 'object') return flush(id);
    const totals = r.attemptTotals ??= {};
    for (const [key,value] of Object.entries(attemptFields(usage))) totals[key] = (totals[key] ?? 0) + value;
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
    for (const key of ['inputTokens', 'outputTokens', 'cachedTokens', 'cacheWriteTokens']) {
      const reported = calls.filter(call => call[key] !== undefined);
      if (reported.length) tokenStats[key] = reported.reduce((sum,call) => sum + call[key], 0);
    }
    const known = calls.map(c=>c.totalTokens ?? (present(c.inputTokens) && present(c.outputTokens)
      ? c.inputTokens + c.outputTokens : undefined)).filter(present);
    if (known.length && known.length < calls.length) {
      tokenStats.knownTokens = known.reduce((sum,n) => sum+n,0);
    }
    if (known.length === calls.length && calls.length) {
      tokenStats.totalTokens = known.reduce((sum,n) => sum+n,0);
    }
    const attempts = attemptStats(r);
    if (!present(tokenStats.totalTokens) && attempts && (!present(tokenStats.knownTokens) ||
        present(attempts.totalTokens) || attempts.knownTokens >= tokenStats.knownTokens)) {
      // One source only. An attempt may cover several logical calls.
      for (const key of Object.keys(tokenStats)) delete tokenStats[key];
      Object.assign(tokenStats,attempts);
    } else if (Object.keys(tokenStats).length) {
      tokenStats.tokenMeasured = calls.filter(c => c.inputTokens !== undefined && c.outputTokens !== undefined).length;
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
      finishing.set(id,{target:r.target,row:summary,timer,link:r.link,session:r.session});
    } else {
      persist(r.target,summary,r.link);
    }
  });
  return () => {
    const target = file();
    if (!target) return;
    const rows=readJson(target,[]).slice(0,20);
    if(!rows.length)return;
    const desktop=rows.filter(row=>row.computer>0);
    const total=(list,key)=>list.reduce((sum,row)=>sum+(row[key]||0),0);
    return {...rows[0],...state.book?.profile(),recent:{turns:rows.length,calls:total(rows,'calls'),errors:total(rows,'errors'),
      computerTurns:desktop.length,computerCalls:total(desktop,'calls')}};
  };
}
