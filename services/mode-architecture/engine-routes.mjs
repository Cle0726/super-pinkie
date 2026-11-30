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
