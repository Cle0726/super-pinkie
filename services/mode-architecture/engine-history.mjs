import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {sanitizeHistoryText} from './feedback-sanitize.mjs';

// Old engine records can contain dispatch credentials, browser instructions, or session handoff wrappers; strip them for display.
export function visibleEngineUserText(input) {
  let text = String(input ?? '');
  for (let i = 0; i < 6; i += 1) {
    if (text.startsWith('【Metre · 派活说明】')) {
      const end = '这张令牌只在这段对话里有效，不要写进文件或发给别人。';
      // sanitizeHistoryText applies NFKC to old history (including its comma).
      const marker = text.includes(end) ? end : end.normalize('NFKC');
      const at = text.indexOf(marker);
      text = at < 0 ? '' : text.slice(at + marker.length).replace(/^\r?\n\r?\n/, '');
      continue;
    }
    if (text.startsWith('【碧琪内置浏览器】')) {
      const end = '【碧琪内置浏览器结束】';
      const at = text.indexOf(end);
      text = at < 0 ? '' : text.slice(at + end.length).replace(/^\r?\n\r?\n/, '');
      continue;
    }
    if (text.startsWith('【碧琪对话接力】')) {
      const end = '【碧琪对话接力结束】';
      const at = text.indexOf(end);
      text = at < 0 ? '' : text.slice(at + end.length).replace(/^\r?\n\r?\n/, '');
      continue;
    }
    break;
  }
  return text;
}

const LIMIT = 256 * 1024;
const MAX_AGE = 30 * 86400000;
const encode = rows => rows.map(row => JSON.stringify(row) + '\n').join('');
export class EngineHistory {
  constructor(root, {events, now = Date.now} = {}) { Object.assign(this, {root, events, now}); }
  file(id) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new TypeError('invalid thread id');
    return path.join(this.root, id, 'history.jsonl');
  }
  read(id) {
    try { return fs.readFileSync(this.file(id), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)).map(row => row.kind === 'user' ? {...row, text: visibleEngineUserText(row.text)} : row); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  append(id, kind, text) {
    if (!['user', 'assistant_final'].includes(kind)) throw new TypeError('invalid message kind');
    const row = {kind, text: sanitizeHistoryText(kind === 'user' ? visibleEngineUserText(text) : text), at: this.now()};
    const file = this.file(id);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.appendFileSync(file, JSON.stringify(row) + '\n', {encoding: 'utf8', mode: 0o600});
    this.compact(id);
    this.events?.append(id, `message.${kind}`, {text: row.text});
    return row;
  }
  compact(id) {
    let rows = this.read(id), first = rows.find(row => row.kind === 'user');
    if (!first) return;
    const users = rows.filter(row => row.kind === 'user');
    if (users.length > 40) {
      const start = rows.indexOf(users.at(-40));
      rows = [first, ...rows.slice(start).filter(row => row !== first)];
    }
    while (Buffer.byteLength(encode(rows)) > LIMIT && rows.length > 2) rows.splice(1, 1);
    // A single oversized message must not defeat the file cap.
    while (Buffer.byteLength(encode(rows)) > LIMIT) {
      const largest = rows.reduce((a, b) => a.text.length >= b.text.length ? a : b);
      largest.text = largest.text.slice(0, Math.floor(largest.text.length * 0.8));
    }
    const file = this.file(id), temp = `${file}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temp, encode(rows), {encoding: 'utf8', mode: 0o600, flag: 'wx'}); fs.renameSync(temp, file); }
    finally { try { fs.unlinkSync(temp); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  }
  cleanup() {
    let entries;
    try { entries = fs.readdirSync(this.root, {withFileTypes: true}); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(entry.name)) continue;
      const file = this.file(entry.name);
      try { if (this.now() - fs.statSync(file).mtimeMs > MAX_AGE) fs.unlinkSync(file); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  }
  remove(id) { try { fs.unlinkSync(this.file(id)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
}
