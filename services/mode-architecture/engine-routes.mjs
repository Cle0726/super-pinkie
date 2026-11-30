// Persistent engine routing/projection storage. A missing entry is a legacy T3 thread.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export class EngineRoutes {
  constructor(file) { this.file = file; }

  all() {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('invalid engine routes');
    return data;
  }

  get(threadId) {
    const data = this.all();
    return Object.hasOwn(data, threadId) ? data[threadId] : null;
  }

  set(threadId, patch) {
    if (typeof threadId !== 'string' || !threadId || ['__proto__', 'constructor', 'prototype'].includes(threadId)) throw new TypeError('invalid thread ID');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('invalid route');
    const data = this.all();
    const next = {...(Object.hasOwn(data, threadId) ? data[threadId] : {}), ...patch};
    data[threadId] = next;
    fs.mkdirSync(path.dirname(this.file), {recursive: true});
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2), {encoding: 'utf8', mode: 0o600, flag: 'wx'});
      fs.renameSync(temporary, this.file);
    } finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    return next;
  }
}


// Select conservatively: an absent instance directory must never select the CLI default account.
// Antigravity's login is managed by T3 per instance and has no independently usable account path.
export function selectEngineRoute(instance, {level = 'full-access', plan = false, worktree = false} = {}) {
  const {id, driver, saved} = instance || {};
  if (driver === 'antigravity' && (level !== 'full-access' || plan))
    throw new Error('Antigravity \u76ee\u524d\u53ea\u80fd\u5168\u653e\u624b\u8fd0\u884c\uff0c\u4f60\u9009\u7684\u9650\u5236\u5b83\u505a\u4e0d\u5230');
  const legacy = reason => ({legacy: true, reason});
  if (worktree) return legacy('worktree unsupported');
  if (driver === 'antigravity') return legacy('instance login managed by T3');
  if (!['claudeAgent', 'codex'].includes(driver)) return legacy('unsupported driver');
  if (id === 'codex-pinkie') return legacy('relay authentication requires T3');
  if (driver === 'codex' && plan) return legacy('plan mode unsupported');
  const config = saved?.config || {};
  if (config.launchArgs || (Array.isArray(saved?.environment) && saved.environment.length)) return legacy('unsupported instance configuration');
  const directory = driver === 'claudeAgent' ? config.homePath : config.shadowHomePath;
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) return legacy('missing account directory');
  const env = driver === 'claudeAgent' ? {CLAUDE_CONFIG_DIR: directory} : {CODEX_HOME: directory};
  return {legacy: false, provider: driver, env};
}
