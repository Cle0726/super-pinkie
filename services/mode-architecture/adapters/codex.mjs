// Transport for the local Codex app-server. It does not inspect login state or credentials.
// The adapter lifecycle/projection is deliberately not wired to the engine bridge yet.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {classifyAdapterFailure} from '../provider-adapter.mjs';

export class CodexTransport {
  constructor({spawnImpl = spawn, timeout = 60000, onNotification = () => {}, onRequest = () => {}} = {}) {
    Object.assign(this, {spawnImpl, timeout, onNotification, onRequest});
    this.pending = new Map();
    this.nextId = 1;
    this.process = null;
    this.ready = null;
  }

  open() {
    if (this.ready) return this.ready;
    const ready = this.initialize().catch(error => {
      // An older failed initialization must not close a replacement process.
      if (this.ready === ready) this.close();
      throw error;
    });
    this.ready = ready;
    return ready;
  }

  async initialize() {
    // A fixed command/argument pair avoids interpolating user input into the Windows shell.
    const child = this.spawnImpl('codex', ['app-server'], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, shell: process.platform === 'win32',
    });
    this.process = child;
    const disconnected = () => {
      if (this.process !== child) return;
      this.close();
    };
    child.on('error', disconnected);
    child.on('exit', disconnected);
    this.lines = createInterface({input: child.stdout});
    this.lines.on('line', line => this.receive(line));
    child.stdin.on('error', disconnected);
    child.stdout.on('error', disconnected);
    await this.request('initialize', {clientInfo: {name: 'super_pinkie', title: 'Super Pinkie', version: '1'}});
    this.send({method: 'initialized'});
  }

  send(message) {
    if (!this.process || this.process.stdin.destroyed) throw new Error('Codex process unavailable');
    this.process.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Codex request timed out'));
      }, this.timeout);
      timer.unref?.();
      this.pending.set(id, {resolve, reject, timer});
      try { this.send({id, method, params}); } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (typeof message.method === 'string') {
      try {
        if (Object.hasOwn(message, 'id')) this.onRequest(message);
        else this.onNotification(message);
      } catch { /* consumer errors must not break the protocol reader */ }
      return;
    }
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      // Only retain the contract's sanitized classification, never the provider message.
      const error = new Error('Codex request failed');
      error.failure = classifyAdapterFailure({...message.error, resetAt: message.error.data?.resetAt});
      entry.reject(error);
    } else entry.resolve(message.result);
  }

  respond(id, result) { this.send({id, result}); }

  failAll(error) {
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    this.pending.clear();
  }

  close() {
    this.failAll(new Error('Codex process closed'));
    this.lines?.close();
    this.process?.kill();
    this.process = null;
    this.ready = null;
  }
}
