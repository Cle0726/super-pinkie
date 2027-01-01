// Non-blocking background updater for the managed T3 engine binary and locally installed coding CLIs.
// Never interrupts an active engine run and never installs CLIs the user does not already have.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const UPDATE_INTERVAL_MS = 12 * 3600_000;
const T3_LATEST_API = 'https://api.github.com/repos/pingdotgg/t3code/releases/latest';
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;

export function compareSemver(a, b) {
  const ma = SEMVER_RE.exec(String(a || '').trim());
  const mb = SEMVER_RE.exec(String(b || '').trim());
  if (!ma || !mb) return 0;
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(ma[i]) - Number(mb[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function extractSemver(text) {
  const match = /\b(\d+\.\d+\.\d+)\b/.exec(String(text || ''));
  return match ? match[1] : '';
}

// Build an enriched PATH on macOS/Linux so GUI-launched processes find Homebrew, nvm, and ~/.local CLIs.
export function enrichedPath(env = process.env, {platform = process.platform, homeDir = os.homedir(), exists = fs.existsSync} = {}) {
  const sep = platform === 'win32' ? ';' : ':';
  const current = String(env.PATH || '').split(sep).filter(Boolean);
  if (platform === 'win32') return current.join(sep);
  const extras = [];
  if (platform === 'darwin') extras.push('/opt/homebrew/bin', '/usr/local/bin');
  extras.push(path.join(homeDir, '.local', 'bin'));
  try {
    const nvmDir = path.join(homeDir, '.nvm', 'versions', 'node');
    if (exists(nvmDir)) {
      const dirs = fs.readdirSync(nvmDir).filter(d => /^v\d+\./.test(d)).sort((x, y) => compareSemver(y.slice(1), x.slice(1)));
      if (dirs[0]) extras.push(path.join(nvmDir, dirs[0], 'bin'));
    }
  } catch {}
  const seen = new Set(current);
  const merged = [...current];
  for (const dir of extras) {
    if (dir && !seen.has(dir) && exists(dir)) {
      seen.add(dir);
      merged.push(dir);
    }
  }
  return merged.join(sep);
}

// Given a resolved executable path inside `<prefix>/lib/node_modules/<pkg>/...`, return `<prefix>`.
export function npmPrefixForBinary(binPath, {realpath = fs.realpathSync} = {}) {
  if (!binPath) return '';
  let resolved = binPath;
  try { resolved = realpath(binPath); } catch {}
  const norm = resolved.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/lib/node_modules/');
  return idx > 0 ? resolved.slice(0, idx) : '';
}

export class EngineUpdater {
  constructor({service, savePrefs = () => {}, prefs = () => ({}), createService, logger = null,
    now = () => Date.now(), intervalMs = UPDATE_INTERVAL_MS, platform = process.platform} = {}) {
    Object.assign(this, {service, savePrefs, prefs, createService, logger, now, intervalMs, platform});
    this.running = null;
    this.timer = null;
  }

  get stateFile() { return path.join(this.service.root, 'update-state.json'); }

  readState() {
    try { return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) || {}; } catch { return {}; }
  }

  writeState(data) {
    try {
      fs.mkdirSync(this.service.root, {recursive: true});
      fs.writeFileSync(this.stateFile + '.tmp', JSON.stringify(data, null, 2));
      fs.renameSync(this.stateFile + '.tmp', this.stateFile);
    } catch {}
  }

  log(level, text) { try { this.logger?.[level]?.(`engines-updater ${text}`); } catch {} }

  async fetchLatestT3(env) {
    const proxyArgs = env.HTTPS_PROXY ? ['-x', env.HTTPS_PROXY] : [];
    const res = await this.service.exec('curl', [
      '-fsSL', '--max-time', '15', '-H', 'Accept: application/vnd.github+json',
      '-H', 'User-Agent: SuperPinkie-Metre', ...proxyArgs, T3_LATEST_API,
    ], {env, timeout: 20_000});
    if (res.code !== 0) return '';
    try {
      const data = JSON.parse(res.stdout);
      if (data?.prerelease === true || data?.draft === true) return '';
      const match = SEMVER_RE.exec(String(data?.tag_name || '').trim());
      return match ? `${match[1]}.${match[2]}.${match[3]}` : '';
    } catch { return ''; }
  }

  async resolveBinary(cmd, env) {
    const tool = this.platform === 'win32' ? 'where' : 'which';
    const res = await this.service.exec(tool, [cmd], {env, timeout: 5_000});
    if (res.code !== 0) return '';
    return String(res.stdout || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || '';
  }

  async checkNpmCli({cmd, pkg, env, checkOnly = false}) {
    const bin = await this.resolveBinary(cmd, env);
    if (!bin) return {name: cmd, installed: false};
    const verRes = await this.service.exec(bin, ['--version'], {env, timeout: 10_000});
    const current = extractSemver(`${verRes.stdout}\n${verRes.stderr}`);
    const npmBin = await this.resolveBinary('npm', env);
    if (!npmBin) return {name: cmd, installed: true, current, status: 'no-npm'};
    const latestRes = await this.service.exec(npmBin, ['view', pkg, 'version'], {env, timeout: 15_000});
    const latest = extractSemver(latestRes.stdout);
    if (!latest || !current || compareSemver(latest, current) <= 0) {
      return {name: cmd, installed: true, current, latest: latest || current, status: 'up-to-date'};
    }
    if (checkOnly) return {name: cmd, installed: true, current, latest, status: 'update-available'};
    const prefix = npmPrefixForBinary(bin);
    const args = ['install', '-g', ...(prefix ? ['--prefix', prefix] : []), `${pkg}@latest`];
    const up = await this.service.exec(npmBin, args, {env, timeout: 180_000});
    if (up.code !== 0) {
      this.log('warn', `failed updating ${pkg}: ${(up.stderr || '').trim().slice(0, 200)}`);
      return {name: cmd, installed: true, current, latest, status: 'failed', error: (up.stderr || '').trim().slice(0, 160)};
    }
    const afterRes = await this.service.exec(bin, ['--version'], {env, timeout: 10_000});
    const after = extractSemver(`${afterRes.stdout}\n${afterRes.stderr}`) || latest;
    this.log('info', `updated ${cmd} ${current} -> ${after}`);
    return {name: cmd, installed: true, current, latest: after, status: 'updated'};
  }

  async run({force = false, checkOnly = false, onUpdated = null} = {}) {
    if (this.running) return this.running;
    const prev = this.readState();
    if (!force && !checkOnly && prev.lastCheckedAt && this.now() - prev.lastCheckedAt < this.intervalMs) {
      return {...prev, skipped: true};
    }
    this.running = this._execute({checkOnly, onUpdated}).finally(() => { this.running = null; });
    return this.running;
  }

  async _execute({checkOnly = false, onUpdated = null}) {
    const env = await this.service.env();
    const result = {checkedAt: this.now(), t3: {current: this.service.version, status: 'up-to-date'}, clis: []};
    let anythingUpdated = false;
    try {
      const latest = await this.fetchLatestT3(env);
      if (latest) {
        result.t3.latest = latest;
        if (compareSemver(latest, this.service.version) > 0) {
          if (checkOnly) {
            result.t3.status = 'update-available';
          } else if (typeof this.createService === 'function') {
            const staged = this.createService(latest);
            await staged.install();
            this.savePrefs({preferredVersion: latest});
            if (!this.service.child && !this.service.starting) {
              this.service.version = latest;
              result.t3.status = 'updated';
            } else {
              result.t3.status = 'staged';
            }
            anythingUpdated = true;
            this.log('info', `t3 ${this.service.version} -> ${latest} (${result.t3.status})`);
          }
        }
      }
    } catch (error) {
      result.t3.status = 'failed';
      result.t3.error = String(error?.message || error).slice(0, 160);
      this.log('warn', `t3 check/update failed: ${result.t3.error}`);
    }

    for (const entry of [
      {cmd: 'claude', pkg: '@anthropic-ai/claude-code'},
      {cmd: 'codex', pkg: '@openai/codex'},
    ]) {
      try {
        const res = await this.checkNpmCli({...entry, env, checkOnly});
        result.clis.push(res);
        if (res.status === 'updated') anythingUpdated = true;
      } catch (error) {
        result.clis.push({name: entry.cmd, status: 'failed', error: String(error?.message || error).slice(0, 160)});
      }
    }

    this.writeState({lastCheckedAt: result.checkedAt, lastResult: result});
    if (anythingUpdated && typeof onUpdated === 'function') {
      try { await onUpdated(result); } catch {}
    }
    return result;
  }

  schedule({delayMs = 30_000, onUpdated = null} = {}) {
    if (this.timer) return;
    const arm = ms => {
      this.timer = setTimeout(async () => {
        this.timer = null;
        if (this.prefs()?.autoUpdate !== false && !this.service.isBusy?.()) {
          await this.run({onUpdated}).catch(() => null);
        }
        arm(this.intervalMs);
      }, ms);
      this.timer.unref?.();
    };
    arm(delayMs);
  }

  stop() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }
}
