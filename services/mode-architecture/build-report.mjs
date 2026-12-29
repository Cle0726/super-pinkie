// 告诉连接服务这台电脑用的是哪一版碧琪：版本、提交、签名清单的指纹，别的都不带。
// 只在登录过官方服务时报；报不成不重试、不提示、不影响任何功能。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {findBundleRoot} from './settings-guard.mjs';

const DAY = 24 * 60 * 60 * 1000;

export function readBuild(root = findBundleRoot()) {
  if (!root) return null;
  try {
    const info = JSON.parse(fs.readFileSync(path.join(root, 'build-info.json'), 'utf8').replace(/^\uFEFF/, ''));
    let manifest = '';
    try { manifest = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'guard-manifest.json'))).digest('hex'); } catch {}
    return {version: String(info.version || ''), commit: String(info.commit || ''), channel: String(info.channel || ''), manifest};
  } catch { return null; }
}

export function createBuildReport({request, linkToken, read = readBuild, every = DAY}) {
  let timer = null;
  const send = async () => {
    const token = linkToken(), body = token && read();
    if (!body) return false;
    try { return (await request('/pinkie/v1/build', {method: 'POST', body, headers: {'X-Pinkie-Link': token}, timeoutMs: 10000})).ok; }
    catch { return false; }
  };
  const stop = () => { clearInterval(timer); timer = null; };
  return {send, stop, start() { stop(); void send(); timer = setInterval(send, every); timer.unref?.(); }};
}
