// 手机 ↔ 电脑端到端加密（X25519 临时协商 + Ed25519 电脑身份签名 + HKDF-SHA256 + AES-256-GCM）。
// 电脑与手机经 cloud-link 中转时，握手之后所有帧均为密文，中转服务器看不到对话、画面、输入和一次性凭证。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const E2E_MAGIC = 0xe2;
export const E2E_VERSION = 1;
export const FLAG_TEXT = 0;
export const FLAG_BINARY = 1;
const HEADER_LEN = 11;
const TAG_LEN = 16;
const DIR_P2C = 1;
const DIR_C2P = 2;
const IDENTITY_FILE = 'phone-e2e-identity.json';
const TRANSCRIPT_DOMAIN = Buffer.from('pinkie-e2e-v1\0');
// RFC 8410 DER SPKI prefixes for raw 32-byte keys (interops directly with iOS CryptoKit & Android BouncyCastle).
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

const toB64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = (text, minLen, maxLen = minLen) => {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const buf = Buffer.from(text, 'base64url');
  return buf.length >= minLen && buf.length <= maxLen ? buf : null;
};
const rawPublic = key => key.export({type: 'spki', format: 'der'}).subarray(-32);
const x25519PublicFromRaw = raw => crypto.createPublicKey({key: Buffer.concat([X25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki'});
const ed25519PublicFromRaw = raw => crypto.createPublicKey({key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki'});

function transcriptOf(peerPk, peerNonce, hostPk, hostNonce) {
  return Buffer.concat([TRANSCRIPT_DOMAIN, peerPk, peerNonce, hostPk, hostNonce]);
}

function deriveKeys(sharedSecret, peerNonce, hostNonce) {
  const salt = Buffer.concat([peerNonce, hostNonce]);
  return {
    p2c: Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, 'pinkie-e2e-v1/p2c', 32)),
    c2p: Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, 'pinkie-e2e-v1/c2p', 32)),
  };
}

function makeIv(dir, seq) {
  const iv = Buffer.alloc(12);
  iv[0] = dir;
  iv.writeBigUInt64BE(seq, 4);
  return iv;
}

/** Persistent Ed25519 host identity (or ephemeral in-memory identity when stateDir is omitted). */
export function loadOrCreateIdentity(stateDir = '') {
  const file = stateDir ? path.join(stateDir, IDENTITY_FILE) : '';
  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      const pkcs8 = fromB64u(saved?.privateKey, 32, 128);
      if (pkcs8) {
        const privateKey = crypto.createPrivateKey({key: pkcs8, format: 'der', type: 'pkcs8'});
        const publicKey = crypto.createPublicKey(privateKey);
        return {privateKey, publicKey, publicKeyRaw: rawPublic(publicKey), idPk: toB64u(rawPublic(publicKey))};
      }
    } catch {}
  }
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ed25519');
  const publicKeyRaw = rawPublic(publicKey);
  const idPk = toB64u(publicKeyRaw);
  if (file) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const temp = `${file}.${process.pid}.tmp`;
    const pkcs8 = privateKey.export({type: 'pkcs8', format: 'der'});
    fs.writeFileSync(temp, JSON.stringify({v: 1, idPk, privateKey: toB64u(pkcs8)}, null, 2) + '\n', {mode: 0o600});
    fs.renameSync(temp, file);
  }
  return {privateKey, publicKey, publicKeyRaw, idPk};
}

export function createCipherSession({sendKey, recvKey, sendDir, recvDir}) {
  let sendSeq = 0n;
  let recvSeq = 0n;
  return {
    seal(payload, isBinary = false) {
      const plain = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
      const seq = sendSeq++;
      const header = Buffer.allocUnsafe(HEADER_LEN);
      header[0] = E2E_MAGIC;
      header[1] = E2E_VERSION;
      header[2] = isBinary ? FLAG_BINARY : FLAG_TEXT;
      header.writeBigUInt64BE(seq, 3);
      const cipher = crypto.createCipheriv('aes-256-gcm', sendKey, makeIv(sendDir, seq));
      cipher.setAAD(header);
      const body = Buffer.concat([cipher.update(plain), cipher.final()]);
      return Buffer.concat([header, body, cipher.getAuthTag()]);
    },
    open(rawFrame) {
      const frame = Buffer.isBuffer(rawFrame) ? rawFrame : Buffer.from(rawFrame);
      if (frame.length < HEADER_LEN + TAG_LEN) throw new Error('e2e frame too short');
      if (frame[0] !== E2E_MAGIC || frame[1] !== E2E_VERSION) throw new Error('bad e2e header');
      const flags = frame[2];
      if (flags !== FLAG_TEXT && flags !== FLAG_BINARY) throw new Error('bad e2e flags');
      const seq = frame.readBigUInt64BE(3);
      if (seq !== recvSeq) throw new Error('e2e sequence mismatch');
      const header = frame.subarray(0, HEADER_LEN);
      const body = frame.subarray(HEADER_LEN, frame.length - TAG_LEN);
      const tag = frame.subarray(frame.length - TAG_LEN);
      const decipher = crypto.createDecipheriv('aes-256-gcm', recvKey, makeIv(recvDir, seq));
      decipher.setAAD(header);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(body), decipher.final()]);
      recvSeq += 1n;
      return {isBinary: flags === FLAG_BINARY, data: flags === FLAG_BINARY ? plain : plain.toString('utf8')};
    },
  };
}

export function parseE2EHello(raw) {
  if (typeof raw !== 'string') return null;
  let frame;
  try { frame = JSON.parse(raw); } catch { return null; }
  if (frame?.type !== 'pinkie.e2e.hello') return null;
  return frame;
}

/** Computer side: verifies hello, signs transcript with persistent Ed25519 identity, returns ack + session. */
export function acceptE2EHello(hello, identity) {
  if (!hello || hello.v !== E2E_VERSION) throw new Error('unsupported e2e version');
  const peerPk = fromB64u(hello.pk, 32);
  const peerNonce = fromB64u(hello.nonce, 16, 32);
  if (!peerPk || !peerNonce) throw new Error('invalid e2e hello');
  const host = crypto.generateKeyPairSync('x25519');
  const hostPk = rawPublic(host.publicKey);
  const hostNonce = crypto.randomBytes(16);
  const shared = crypto.diffieHellman({privateKey: host.privateKey, publicKey: x25519PublicFromRaw(peerPk)});
  const sig = crypto.sign(null, transcriptOf(peerPk, peerNonce, hostPk, hostNonce), identity.privateKey);
  const keys = deriveKeys(shared, peerNonce, hostNonce);
  return {
    ack: {type: 'pinkie.e2e.ack', v: E2E_VERSION, pk: toB64u(hostPk), nonce: toB64u(hostNonce), idPk: identity.idPk, sig: toB64u(sig)},
    session: createCipherSession({sendKey: keys.c2p, recvKey: keys.p2c, sendDir: DIR_C2P, recvDir: DIR_P2C}),
  };
}

/** Phone / client side: creates hello and verifies ack (including pinned host identity when known). */
export function beginE2EHandshake() {
  const peer = crypto.generateKeyPairSync('x25519');
  const peerPk = rawPublic(peer.publicKey);
  const peerNonce = crypto.randomBytes(16);
  const hello = {type: 'pinkie.e2e.hello', v: E2E_VERSION, pk: toB64u(peerPk), nonce: toB64u(peerNonce)};
  return {
    hello,
    finish(ack, {pinnedIdPk = ''} = {}) {
      if (!ack || ack.type !== 'pinkie.e2e.ack' || ack.v !== E2E_VERSION) throw new Error('invalid e2e ack');
      const hostPk = fromB64u(ack.pk, 32);
      const hostNonce = fromB64u(ack.nonce, 16, 32);
      const idPkRaw = fromB64u(ack.idPk, 32);
      const sig = fromB64u(ack.sig, 64);
      if (!hostPk || !hostNonce || !idPkRaw || !sig) throw new Error('malformed e2e ack');
      if (pinnedIdPk && ack.idPk !== pinnedIdPk) throw Object.assign(new Error('host identity mismatch'), {code: 'IDENTITY_MISMATCH'});
      const ok = crypto.verify(null, transcriptOf(peerPk, peerNonce, hostPk, hostNonce), ed25519PublicFromRaw(idPkRaw), sig);
      if (!ok) throw Object.assign(new Error('bad host signature'), {code: 'BAD_SIGNATURE'});
      const shared = crypto.diffieHellman({privateKey: peer.privateKey, publicKey: x25519PublicFromRaw(hostPk)});
      const keys = deriveKeys(shared, peerNonce, hostNonce);
      return {
        idPk: ack.idPk,
        session: createCipherSession({sendKey: keys.p2c, recvKey: keys.c2p, sendDir: DIR_P2C, recvDir: DIR_C2P}),
      };
    },
  };
}
