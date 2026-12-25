// Muse · Meta 原生协议桥（零依赖移植自叠号 protocol_muse.rs）：
// - 标准 Noise_XX_25519_AESGCM_SHA256 握手与无状态传输（纯 Node 24 内置 node:crypto）
// - RFC 6455 二进制 TLS WebSocket + 极简 Protobuf 帧编解码
// - 自动唤醒/租用 Muse VM（/api/hatch/vm/wake -> lease-vm -> token -> wss://hatch.metaaivm.com/v1/noise）
// - 支持对话（muse-spark）、生图（muse-image）、生视频（muse-video）与 /fs/raw/ 媒体回读。
import crypto from 'node:crypto';
import tls from 'node:tls';
import {HttpError, bad} from './relay.mjs';

const MUSE_ORIGIN = 'https://muse.ai';
const DEFAULT_NOISE_WS = 'wss://hatch.metaaivm.com/v1/noise';
const SERVICE_DAEMON = 0;
const MAX_NOISE_CHUNK = 60_000;
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

export const MUSE_MODELS = Object.freeze(['muse-spark', 'muse-image', 'muse-video']);

// ═══════════════════════════════════════════════════════════════════════════
// 1. 标准 Noise_XX_25519_AESGCM_SHA256（Noise Protocol Framework Rev. 34）
// ═══════════════════════════════════════════════════════════════════════════
const sha256 = (...parts) => {
  const h = crypto.createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};
const hmacSha256 = (key, ...parts) => {
  const h = crypto.createHmac('sha256', key);
  for (const p of parts) h.update(p);
  return h.digest();
};
const hkdf2 = (ck, ikm) => {
  const temp = hmacSha256(ck, ikm);
  const o1 = hmacSha256(temp, Buffer.from([1]));
  const o2 = hmacSha256(temp, o1, Buffer.from([2]));
  return [o1, o2];
};
const noiseNonce = n => {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(BigInt(n), 4);
  return iv;
};
const aeadEncrypt = (k, n, ad, plain) => {
  const c = crypto.createCipheriv('aes-256-gcm', k, noiseNonce(n));
  if (ad?.length) c.setAAD(ad);
  const out = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([out, c.getAuthTag()]);
};
const aeadDecrypt = (k, n, ad, ct) => {
  if (ct.length < 16) throw new Error('Noise 密文过短');
  const d = crypto.createDecipheriv('aes-256-gcm', k, noiseNonce(n));
  if (ad?.length) d.setAAD(ad);
  d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
};

export function genX25519() {
  const {publicKey, privateKey} = crypto.generateKeyPairSync('x25519');
  const pubRaw = publicKey.export({type: 'spki', format: 'der'}).subarray(-32);
  const privRaw = privateKey.export({type: 'pkcs8', format: 'der'}).subarray(-32);
  return {pubRaw, privRaw, publicKey, privateKey};
}

function dhX25519(privKeyObj, peerPubRaw) {
  const pub = crypto.createPublicKey({key: Buffer.concat([X25519_SPKI_PREFIX, peerPubRaw]), format: 'der', type: 'spki'});
  return crypto.diffieHellman({privateKey: privKeyObj, publicKey: pub});
}

export function createNoiseXXState(role = 'initiator', staticKp = genX25519()) {
  const proto = Buffer.from('Noise_XX_25519_AESGCM_SHA256', 'ascii');
  let h = proto.length <= 32 ? Buffer.concat([proto, Buffer.alloc(32 - proto.length)]) : sha256(proto);
  let ck = Buffer.from(h);
  let k = null, n = 0;
  let e = null, re = null, rs = null;

  const mixHash = data => { h = sha256(h, data); };
  const mixKey = ikm => { [ck, k] = hkdf2(ck, ikm); n = 0; };
  const encAndHash = plain => {
    const out = k ? aeadEncrypt(k, n++, h, plain) : Buffer.from(plain);
    mixHash(out);
    return out;
  };
  const decAndHash = ct => {
    const out = k ? aeadDecrypt(k, n++, h, ct) : Buffer.from(ct);
    mixHash(ct);
    return out;
  };
  const split = () => {
    const [k1, k2] = hkdf2(ck, Buffer.alloc(0));
    const sendKey = role === 'initiator' ? k1 : k2;
    const recvKey = role === 'initiator' ? k2 : k1;
    let sendNonce = 0, recvNonce = 0;
    return {
      encrypt: plain => aeadEncrypt(sendKey, sendNonce++, null, plain),
      decrypt: ct => aeadDecrypt(recvKey, recvNonce++, null, ct),
    };
  };

  // 空 prologue
  mixHash(Buffer.alloc(0));

  return {
    writeMsg1(payload = Buffer.alloc(0)) {
      e = genX25519();
      mixHash(e.pubRaw);
      return Buffer.concat([e.pubRaw, encAndHash(payload)]);
    },
    readMsg1(msg) {
      re = msg.subarray(0, 32);
      mixHash(re);
      return decAndHash(msg.subarray(32));
    },
    writeMsg2(payload = Buffer.alloc(0)) {
      e = genX25519();
      mixHash(e.pubRaw);
      mixKey(dhX25519(e.privateKey, re));
      const encS = encAndHash(staticKp.pubRaw);
      mixKey(dhX25519(staticKp.privateKey, re));
      return Buffer.concat([e.pubRaw, encS, encAndHash(payload)]);
    },
    readMsg2(msg) {
      re = msg.subarray(0, 32);
      mixHash(re);
      mixKey(dhX25519(e.privateKey, re));
      const sLen = k ? 48 : 32;
      rs = decAndHash(msg.subarray(32, 32 + sLen));
      mixKey(dhX25519(e.privateKey, rs));
      return decAndHash(msg.subarray(32 + sLen));
    },
    writeMsg3(payload = Buffer.alloc(0)) {
      const encS = encAndHash(staticKp.pubRaw);
      mixKey(dhX25519(staticKp.privateKey, re));
      return Buffer.concat([encS, encAndHash(payload)]);
    },
    readMsg3(msg) {
      const sLen = k ? 48 : 32;
      rs = decAndHash(msg.subarray(0, sLen));
      mixKey(dhX25519(e.privateKey, rs));
      return decAndHash(msg.subarray(sLen));
    },
    intoTransport: split,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. 极简 Protobuf 编解码（对齐 protocol_muse.rs PbWriter / pb_decode）
// ═══════════════════════════════════════════════════════════════════════════
function pbVarint(v) {
  let x = BigInt(v);
  const out = [];
  while (x > 0x7fn) { out.push(Number((x & 0x7fn) | 0x80n)); x >>= 7n; }
  out.push(Number(x));
  return Buffer.from(out);
}
export function pbWriter() {
  const parts = [];
  const w = {
    uint(field, v) { parts.push(pbVarint((field << 3) | 0), pbVarint(v)); return w; },
    bool(field, v) { return w.uint(field, v ? 1 : 0); },
    bytes(field, buf) { const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf); parts.push(pbVarint((field << 3) | 2), pbVarint(b.length), b); return w; },
    string(field, s) { return w.bytes(field, Buffer.from(String(s), 'utf8')); },
    finish() { return Buffer.concat(parts); },
  };
  return w;
}
export function pbDecode(buf) {
  const out = [];
  let pos = 0;
  const readVarint = () => {
    let res = 0n, shift = 0n;
    while (pos < buf.length) {
      const b = BigInt(buf[pos++]);
      res |= (b & 0x7fn) << shift;
      if ((b & 0x80n) === 0n) return Number(res);
      shift += 7n;
      if (shift > 63n) throw new Error('pb varint overflow');
    }
    throw new Error('pb truncated');
  };
  while (pos < buf.length) {
    const key = readVarint(), field = key >> 3, wire = key & 7;
    if (!field) break;
    if (wire === 0) out.push({field, int: readVarint(), bytes: null});
    else if (wire === 2) { const len = readVarint(); out.push({field, int: null, bytes: buf.subarray(pos, pos + len)}); pos += len; }
    else if (wire === 1) pos = Math.min(buf.length, pos + 8);
    else if (wire === 5) pos = Math.min(buf.length, pos + 4);
    else break;
  }
  return out;
}
const pbGet = (fields, n) => fields.find(f => f.field === n);

// ═══════════════════════════════════════════════════════════════════════════
// 3. 零依赖 RFC 6455 二进制 TLS WebSocket（专供 Noise 二进制帧）
// ═══════════════════════════════════════════════════════════════════════════
function openNativeBinaryWs(urlStr) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const key = crypto.randomBytes(16).toString('base64');
    const sock = tls.connect({host: u.hostname, port: Number(u.port) || 443, servername: u.hostname, timeout: 15_000});
    let handshaked = false, buf = Buffer.alloc(0);
    const queue = [], waiters = [];
    const pushFrame = b => {
      if (waiters.length) waiters.shift().resolve(b);
      else queue.push(b);
    };
    const failAll = err => {
      while (waiters.length) waiters.shift().reject(err);
    };
    const sendFrame = (opcode, data) => {
      const payload = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const mask = crypto.randomBytes(4);
      let hdr;
      if (payload.length < 126) hdr = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
      else if (payload.length < 65536) { hdr = Buffer.alloc(4); hdr[0] = 0x80 | opcode; hdr[1] = 0x80 | 126; hdr.writeUInt16BE(payload.length, 2); }
      else { hdr = Buffer.alloc(10); hdr[0] = 0x80 | opcode; hdr[1] = 0x80 | 127; hdr.writeBigUInt64BE(BigInt(payload.length), 2); }
      const masked = Buffer.allocUnsafe(payload.length);
      for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
      sock.write(Buffer.concat([hdr, mask, masked]));
    };
    const api = {
      sendBinary: b => sendFrame(0x2, b),
      nextBinary: (ms = 20_000) => {
        if (queue.length) return Promise.resolve(queue.shift());
        return new Promise((res, rej) => {
          const t = setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); rej(new Error('TIMEOUT')); }, ms);
          const w = {resolve: v => { clearTimeout(t); res(v); }, reject: e => { clearTimeout(t); rej(e); }};
          waiters.push(w);
        });
      },
      close: () => { try { sendFrame(0x8, Buffer.alloc(0)); } catch {} try { sock.destroy(); } catch {} },
    };
    const drain = () => {
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f, masked = Boolean(buf[1] & 0x80);
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const need = off + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        let payload = buf.subarray(off + (masked ? 4 : 0), need);
        if (masked) {
          const m = buf.subarray(off, off + 4);
          payload = Buffer.from(payload);
          for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
        }
        buf = buf.subarray(need);
        if (opcode === 0x2 || opcode === 0x1) pushFrame(Buffer.from(payload));
        else if (opcode === 0x9) sendFrame(0xA, payload);
        else if (opcode === 0x8) { failAll(new Error('CLOSED')); sock.end(); }
      }
    };
    sock.on('secureConnect', () => {
      sock.write(`GET ${u.pathname + u.search} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\nOrigin: ${MUSE_ORIGIN}\r\n\r\n`);
    });
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshaked) {
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = buf.subarray(0, end).toString('utf8');
        buf = buf.subarray(end + 4);
        if (!/^HTTP\/1\.1 101\b/i.test(head)) { sock.destroy(); reject(new Error(`Muse WS 握手失败: ${head.split('\r\n')[0]}`)); return; }
        handshaked = true;
        resolve(api);
      }
      drain();
    });
    sock.on('error', err => { if (!handshaked) reject(err); else failAll(err); });
    sock.on('close', () => { if (!handshaked) reject(new Error('Muse WS 提前关闭')); else failAll(new Error('CLOSED')); });
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. Muse 网关连接、聊天/生图/生视频调用与媒体回读
// ═══════════════════════════════════════════════════════════════════════════
const museHdr = (cookie, extra = {}) => ({
  Cookie: cookie, Origin: MUSE_ORIGIN, Referer: `${MUSE_ORIGIN}/`,
  Accept: 'application/json', 'Content-Type': 'application/json',
  'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty',
  ...extra,
});

function resolveNoiseWsUrl(gw) {
  const s = String(gw || '').trim();
  if (s) {
    const norm = /^wss?:\/\//i.test(s) ? s : /^https:\/\//i.test(s) ? `wss://${s.slice(8)}` : /^http:\/\//i.test(s) ? `ws://${s.slice(7)}` : `wss://${s}`;
    try {
      const u = new URL(norm);
      if (/(?:^|\.)(?:metaaivm\.com|muse\.ai|meta\.ai)$/i.test(u.hostname)) {
        if (!u.pathname.endsWith('/v1/noise')) u.pathname = '/v1/noise';
        u.search = '';
        return u;
      }
    } catch {}
  }
  return new URL(DEFAULT_NOISE_WS);
}

function guessMime(pathOrUrl, rawBytes) {
  const low = String(pathOrUrl || '').toLowerCase();
  if (/\.mp4($|\?)/.test(low)) return 'video/mp4';
  if (/\.webm($|\?)/.test(low)) return 'video/webm';
  if (/\.mov($|\?)/.test(low)) return 'video/quicktime';
  if (/\.png($|\?)/.test(low)) return 'image/png';
  if (/\.jpe?g($|\?)/.test(low)) return 'image/jpeg';
  if (/\.webp($|\?)/.test(low)) return 'image/webp';
  if (rawBytes?.length >= 12 && rawBytes.subarray(4, 8).toString('ascii') === 'ftyp') return 'video/mp4';
  if (rawBytes?.length >= 4 && rawBytes[0] === 0x89 && rawBytes[1] === 0x50) return 'image/png';
  if (rawBytes?.length >= 3 && rawBytes[0] === 0xff && rawBytes[1] === 0xd8) return 'image/jpeg';
  return 'application/octet-stream';
}

function extractMuseMediaRefs(node, out = [], seen = new Set(), depth = 0) {
  if (depth > 8 || !node) return out;
  if (typeof node === 'string') {
    const s = node.trim();
    if (s.startsWith('{') || s.startsWith('[')) {
      try { extractMuseMediaRefs(JSON.parse(s), out, seen, depth + 1); } catch {}
    } else if (/^https?:\/\/.+\.(?:png|jpe?g|webp|gif|mp4|webm|mov)(?:$|\?)/i.test(s) && !seen.has(s)) {
      seen.add(s);
      out.push({kind: /\.(?:mp4|webm|mov)(?:$|\?)/i.test(s) ? 'video' : 'image', url: s});
    }
    return out;
  }
  if (Array.isArray(node)) { for (const x of node) extractMuseMediaRefs(x, out, seen, depth + 1); return out; }
  if (typeof node !== 'object') return out;
  const mediaPaths = Array.isArray(node.media_paths) ? node.media_paths : [];
  for (const p of mediaPaths) {
    const clean = String(p || '').replace(/^sandbox:\/\//i, '').replace(/^\/+/, '').trim();
    if (clean && !seen.has(`daemon:${clean}`)) {
      seen.add(`daemon:${clean}`);
      out.push({kind: /\.(?:mp4|webm|mov|m4v)$/i.test(clean) ? 'video' : 'image', daemonPath: clean});
    }
  }
  for (const k of ['uri', 'path']) {
    const v = typeof node[k] === 'string' ? node[k].trim() : '';
    if (v && (v.startsWith('sandbox://') || v.includes('/fs/raw/') || /^workspace\/.+\.(?:png|jpe?g|webp|gif|mp4|webm|mov)$/i.test(v))) {
      const clean = v.replace(/^sandbox:\/\//i, '').replace(/^.*\/(?:fs|media)\/raw\//i, '').replace(/^\/+/, '');
      if (clean && !seen.has(`daemon:${clean}`)) {
        seen.add(`daemon:${clean}`);
        const hinted = String(node.kind || node.media_type || node.mime_type || '').toLowerCase();
        const kind = hinted.includes('video') || /\.(?:mp4|webm|mov|m4v)$/i.test(clean) ? 'video' : 'image';
        out.push({kind, daemonPath: clean});
      }
    }
  }
  if (node.variants && typeof node.variants === 'object') {
    for (const k of ['video', 'original', 'full', 'high', 'default', 'url', 'thumbnail']) {
      const u = typeof node.variants[k] === 'string' ? node.variants[k].trim() : '';
      if (/^https?:\/\//i.test(u) && !seen.has(u)) {
        seen.add(u);
        out.push({kind: k === 'video' || /\.(?:mp4|webm|mov)/i.test(u) ? 'video' : 'image', url: u});
        break;
      }
    }
  }
  for (const v of Object.values(node)) extractMuseMediaRefs(v, out, seen, depth + 1);
  return out;
}

export function createMuseBridge({fetchImpl = globalThis.fetch, wsFactory = openNativeBinaryWs, now = Date.now} = {}) {
  async function leaseGateway(cookie) {
    let leased = null;
    for (let round = 0; round < 6 && !leased; round++) {
      if (round % 3 === 0) {
        await fetchImpl(`${MUSE_ORIGIN}/api/hatch/vm/wake`, {method: 'POST', headers: museHdr(cookie), body: JSON.stringify({retry_count: round}), signal: AbortSignal.timeout(6000)}).catch(() => null);
      }
      for (const vmType of ['standard', 'hatch_vm']) {
        const res = await fetchImpl(`${MUSE_ORIGIN}/api/hatch/lease-vm`, {method: 'POST', headers: museHdr(cookie), body: JSON.stringify({vmType}), signal: AbortSignal.timeout(15_000)}).catch(() => null);
        if (!res) continue;
        if (res.status === 401 || res.status === 403) throw new HttpError(401, 'UNAUTHORIZED', 'Muse 登录已过期，请重新登录。');
        const v = res.ok ? await res.json().catch(() => null) : null;
        const vmId = String(v?.vmId || v?.vmName || '').trim();
        const vmName = String(v?.vmName || vmId).trim();
        if (v?.status === 'assigned' && v.gatewayUrl && vmId) { leased = {vmId, vmName, gatewayUrl: v.gatewayUrl}; break; }
      }
      if (!leased && round < 5) await new Promise(r => setTimeout(r, 1500));
    }
    if (!leased) throw new HttpError(503, 'MUSE_VM_BUSY', 'Muse 云端实例正在唤醒，请稍后再试。');

    const tokRes = await fetchImpl(`${MUSE_ORIGIN}/api/hatch/token`, {method: 'POST', headers: museHdr(cookie), body: JSON.stringify({vmAddress: leased.gatewayUrl, vmName: leased.vmName}), signal: AbortSignal.timeout(15_000)});
    const tokJson = await tokRes.json().catch(() => null);
    const authToken = String(tokJson?.token || '').trim();
    if (!tokRes.ok || !authToken) throw new HttpError(502, 'MUSE_TOKEN', '获取 Muse 网关令牌失败。');
    let notaryToken = tokJson?.notary_token || null;
    if (!notaryToken) {
      const nr = await fetchImpl(`${MUSE_ORIGIN}/api/hatch/noise-notary-token`, {method: 'POST', headers: museHdr(cookie), body: JSON.stringify({vmName: leased.vmName}), signal: AbortSignal.timeout(10_000)}).catch(() => null);
      const nv = nr?.ok ? await nr.json().catch(() => null) : null;
      notaryToken = nv?.notaryToken || nv?.notary_token || null;
    }
    if (String(notaryToken || '').startsWith('delegation.')) throw new HttpError(502, 'MUSE_CVM', '当前 Muse 实例为机密 VM，请在网页端唤醒后再试。');
    return {...leased, authToken, notaryToken};
  }

  async function openNoiseConn(creds) {
    const wsUrl = resolveNoiseWsUrl(creds.gatewayUrl);
    wsUrl.searchParams.set('vm_id', creds.vmId);
    wsUrl.searchParams.set('auth_token', creds.authToken);
    if (creds.notaryToken) wsUrl.searchParams.set('notary_token', creds.notaryToken);
    wsUrl.searchParams.set('app_id', 'hatch-web');
    wsUrl.searchParams.set('request_id', crypto.randomUUID());

    const ws = await wsFactory(wsUrl.href);
    const hs = createNoiseXXState('initiator');
    ws.sendBinary(hs.writeMsg1());
    const msg2 = await ws.nextBinary(15_000);
    const p2 = hs.readMsg2(msg2);
    if (p2.toString('utf8').includes('confidential')) { ws.close(); throw new HttpError(502, 'MUSE_CVM', 'Muse CVM 机密实例需网页端证明。'); }
    ws.sendBinary(hs.writeMsg3());
    const transport = hs.intoTransport();
    const assemblies = new Map();
    let nextSid = 2;

    const sendReq = (sid, verb, reqPath, bodyBuf = Buffer.alloc(0)) => {
      let app = pbWriter().string(1, verb).string(2, reqPath)
        .bytes(3, pbWriter().string(1, 'Accept-Encoding').string(2, 'identity').finish());
      if (verb !== 'GET' || bodyBuf.length) app = app.bytes(3, pbWriter().string(1, 'content-type').string(2, 'application/json').finish());
      if (bodyBuf.length) app = app.bytes(4, bodyBuf);
      const sf = pbWriter().uint(1, sid).bytes(2, app.bool(5, true).finish()).finish();
      const sr = pbWriter().bytes(2, sf).finish();
      const total = Math.max(1, Math.ceil(sr.length / MAX_NOISE_CHUNK));
      const chunkId = crypto.randomInt(1, 2_000_000_000);
      for (let i = 0; i < total; i++) {
        const part = sr.subarray(i * MAX_NOISE_CHUNK, (i + 1) * MAX_NOISE_CHUNK);
        const plain = pbWriter().uint(1, chunkId).uint(2, i).uint(3, total).bytes(4, part).finish();
        ws.sendBinary(transport.encrypt(plain));
      }
    };

    const nextEvent = async (ms = 12_000) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const raw = await ws.nextBinary(Math.max(200, deadline - Date.now()));
        const plain = transport.decrypt(raw);
        const nf = pbDecode(plain);
        const cid = pbGet(nf, 1)?.int ?? 0, idx = pbGet(nf, 2)?.int ?? 0, total = pbGet(nf, 3)?.int ?? 1, part = pbGet(nf, 4)?.bytes ?? Buffer.alloc(0);
        let whole = part;
        if (total > 1) {
          let m = assemblies.get(cid);
          if (!m) { m = new Map(); assemblies.set(cid, m); }
          m.set(idx, part);
          if (m.size < total) continue;
          whole = Buffer.concat(Array.from({length: total}, (_, i) => m.get(i) || Buffer.alloc(0)));
          assemblies.delete(cid);
        }
        const sr = pbDecode(whole);
        const sfBytes = pbGet(sr, 1)?.bytes;
        if (!sfBytes) continue;
        const sf = pbDecode(sfBytes);
        const sid = pbGet(sf, 1)?.int ?? 0;
        if (pbGet(sf, 3)?.bytes) {
          const rf = pbDecode(pbGet(sf, 3).bytes);
          return {type: 'response', sid, status: pbGet(rf, 1)?.int ?? 200, body: pbGet(rf, 3)?.bytes ?? Buffer.alloc(0), end: Boolean(pbGet(rf, 4)?.int)};
        }
        if (pbGet(sf, 4)?.bytes) {
          const bf = pbDecode(pbGet(sf, 4).bytes);
          return {type: 'chunk', sid, data: pbGet(bf, 1)?.bytes ?? Buffer.alloc(0), end: Boolean(pbGet(bf, 2)?.int)};
        }
        if (pbGet(sf, 5)?.bytes) return {type: 'reset', sid};
      }
      throw new Error('TIMEOUT');
    };

    const unaryRaw = async (verb, reqPath, bodyBuf = Buffer.alloc(0), ms = 15_000) => {
      const sid = nextSid++;
      sendReq(sid, verb, reqPath, bodyBuf);
      const chunks = [];
      const deadline = Date.now() + ms;
      let status = 200;
      while (Date.now() < deadline) {
        const ev = await nextEvent(Math.max(300, deadline - Date.now())).catch(() => null);
        if (!ev) break;
        if (ev.sid !== sid) continue;
        if (ev.type === 'response') { status = ev.status; if (ev.body.length) chunks.push(ev.body); if (ev.end) break; }
        else if (ev.type === 'chunk') { if (ev.data.length) chunks.push(ev.data); if (ev.end) break; }
        else if (ev.type === 'reset') break;
      }
      return {status, data: Buffer.concat(chunks)};
    };

    return {ws, sendReq, nextEvent, unaryRaw, allocSid: () => nextSid++, close: () => ws.close()};
  }

  async function runTurn(cookie, prompt, {expectMedia = null} = {}) {
    const creds = await leaseGateway(cookie);
    const conn = await openNoiseConn(creds);
    try {
      conn.sendReq(1, 'POST', '/chat/subscribe', Buffer.from(JSON.stringify({delta_stream: true})));
      const nodeId = crypto.randomUUID();
      const chatSid = conn.allocSid();
      conn.sendReq(chatSid, 'POST', '/chat/stream', Buffer.from(JSON.stringify({
        items: [{type: 'text', text: prompt}], node_id: nodeId, capabilities: ['delta_stream'],
      })));

      let subBuf = '', text = '', idleSeen = false;
      const mediaRefs = [], seenRef = new Set();
      const deadline = Date.now() + (expectMedia === 'video' ? 140_000 : 85_000);
      while (Date.now() < deadline) {
        let ev;
        try { ev = await conn.nextEvent(Math.min(12_000, Math.max(500, deadline - Date.now()))); }
        catch (e) { if (text.trim() || mediaRefs.length) break; if (e.message === 'TIMEOUT') continue; break; }
        if (ev.sid !== 1 && ev.sid !== chatSid) continue;
        const raw = ev.type === 'response' ? ev.body : ev.type === 'chunk' ? ev.data : null;
        if (raw?.length) {
          subBuf += raw.toString('utf8');
          let nl;
          while ((nl = subBuf.indexOf('\n')) >= 0) {
            const line = subBuf.slice(0, nl).trim();
            subBuf = subBuf.slice(nl + 1);
            if (!line || line.startsWith(':')) continue;
            const jsonStr = line.startsWith('data:') ? line.slice(5).trim() : line;
            let obj = null; try { obj = JSON.parse(jsonStr); } catch { continue; }
            const evName = String(obj.event || obj.type || '').toLowerCase();
            const p = obj.payload && typeof obj.payload === 'object' ? obj.payload : obj;
            if (typeof p.delta === 'string') text += p.delta;
            else if (typeof p.text === 'string' && (!evName || evName.includes('delta') || evName.includes('assistant') || evName.includes('message'))) {
              text = evName.includes('delta') ? text + p.text : (p.text.length >= text.length ? p.text : text);
            } else if (Array.isArray(p.content)) {
              const joined = p.content.filter(c => c?.type === 'text' && typeof c.text === 'string').map(c => c.text).join('');
              if (joined.length >= text.length) text = joined;
            }
            extractMuseMediaRefs(p, mediaRefs, seenRef);
            const act = String(p.activity || p.status || p.state || '').toLowerCase();
            if (/done|complete|finish|idle|ready|waiting_for_user/.test(evName) || /done|complete|finish|idle|waiting_for_user/.test(act)) {
              if (text.trim() || mediaRefs.length) { idleSeen = true; break; }
            }
          }
          if (idleSeen) break;
        }
        if (ev.sid === chatSid && ev.end && (text.trim() || mediaRefs.length)) break;
      }

      // 如媒体还在 VM 磁盘里（sandbox://workspace/...），通过同一 Noise 通道读出原始字节转 data URL
      const resolved = [];
      for (const ref of mediaRefs) {
        if (ref.url) { resolved.push(ref); continue; }
        if (ref.daemonPath) {
          const enc = ref.daemonPath.split('/').map(encodeURIComponent).join('/');
          const r = await conn.unaryRaw('GET', `/fs/raw/${enc}`, Buffer.alloc(0), 20_000).catch(() => null);
          if (r && r.status >= 200 && r.status < 300 && r.data.length > 0 && r.data.length <= 20 * 1024 * 1024) {
            const mime = guessMime(ref.daemonPath, r.data);
            resolved.push({kind: mime.startsWith('video/') ? 'video' : ref.kind, url: `data:${mime};base64,${r.data.toString('base64')}`, mime, b64: r.data.toString('base64')});
          }
        }
      }
      return {text: text.trim(), media: resolved};
    } finally {
      conn.close();
    }
  }

  return {runTurn};
}
