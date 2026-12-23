#!/usr/bin/env node
// 把画面组件（cua-driver，MIT）装进 Windows 包的内核目录。版本和 SHA-512 都写死，下载对不上就停。
// Mac 不走这里：desktop/macos/build.sh 已经带了 CuaDriver.app。
//
//   node tools/live-driver/install.mjs <内核目录> [--registry <地址>] [--with-photon]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const PACKAGES = [
  ['@trycua/cua-driver', '0.85.0', 'bjsEv1Xh5S50GAZYWT6zo2TInYBMRqfLQLhM09ijDKhH1PSh4NAI8HPU4qk/u73Ivudm1RZB2DuD+44hIhBjjw=='],
  ['@trycua/cua-driver-win32-x64-msvc', '0.85.0', 'hx/pZ81K3BEnWPJ1fryWzoBatAM+64JPznEHs6kGq+uIi5EeZGwQbl6ybJTAX2LhVm5j2OhP7Xm+vBqF9qWGCg=='],
  ['@ubjs/core', '0.31.0-3', '39XrJgUZ2VVb561sSnkXPhczNoeBsNiSRArecsV0JE7CJq69ajFkcn9/tBAUS2NpgHkLIDU+z6Ks2+1wXnboxg=='],
  ['@ubjs/node', '0.31.0-3', 'qNMpi2LICNwxGXZyRF8fSDBSpbezyZbEsydrbiMPJOmtOWr4tmZIEl7jkWGHVGShoBvHfFo4eHp5B4UVP928Cg=='],
  ['@ubjs/node-win32-x64-msvc', '0.31.0-3', 'wevs+Y+szwcCUT8IJFbB4/1nfxyRv/51l8oG7FGUPWD1xLPyuHfJBG27C+PDeC7KRzes/2n6aLo4DGZbr/LYTw=='],
];
// 正式包里内核自带 photon；只有脱离内核单测时才要另外装。
const PHOTON = ['@silvia-odwyer/photon-node', '0.3.4', 'bnly4BKB3KDTFxrUIcgCLbaeVVS8lrAkri1pEzskpmxu9MdfGQTy8b8EgcD83ywD3RPMsIulY8xJH5Awa+t9fA=='];

const [root, ...flags] = process.argv.slice(2);
if (!root || !fs.existsSync(root)) { console.error('用法：node tools/live-driver/install.mjs <内核目录>'); process.exit(2); }
const at = flags.indexOf('--registry'), registry = (at >= 0 ? flags[at + 1] : 'https://registry.npmjs.org').replace(/\/$/, '');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-driver-'));
try {
  for (const [name, version, sha512] of [...PACKAGES, ...(flags.includes('--with-photon') ? [PHOTON] : [])]) {
    const file = `${name.split('/')[1]}-${version}.tgz`, response = await fetch(`${registry}/${name}/-/${file}`, {signal: AbortSignal.timeout(180_000)});
    if (!response.ok) throw new Error(`${name} 下载失败：HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (crypto.createHash('sha512').update(bytes).digest('base64') !== sha512) throw new Error(`${name}@${version} 校验失败（SHA-512 不一致）`);
    fs.writeFileSync(path.join(temp, file), bytes);
    const target = path.join(root, 'node_modules', ...name.split('/'));
    fs.rmSync(target, {recursive: true, force: true}); fs.mkdirSync(target, {recursive: true});
    // Windows 自带的 bsdtar；Git 的 GNU tar 会把 C: 当成远程主机。
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    const done = spawnSync(tar, ['-xzf', file, '--strip-components=1', '-C', target], {cwd: temp, encoding: 'utf8'});
    if (done.status !== 0) throw new Error(`${name} 解压失败：${done.stderr || done.error?.message}`);
    console.log(`${name}@${version}`);
  }
} finally { fs.rmSync(temp, {recursive: true, force: true}); }
