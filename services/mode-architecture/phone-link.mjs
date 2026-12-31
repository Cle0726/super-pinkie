// 手机连接：电脑主动连到连接服务并一直挂着，手机的数据经它转进本机网关。
// 电脑不开放任何端口。连接服务只放同一个账号登录的设备进来；手机第一次来时说一声 join，
// 电脑当场发一次性凭证给它，用户不用扫码也不用输配对码。之后每台手机有自己的长期凭证。
import {OPEN, TEXT, BINARY, CLOSE, encode, decode, safeCode, safeReason} from './phone-link-protocol.mjs';
import {acceptE2EHello, loadOrCreateIdentity, parseE2EHello} from './phone-e2e-crypto.mjs';
import {applyFirstPerson, planFirstPerson, renderFirstPerson} from './first-person.mjs';

const MAX_PHONES = 8;
const MAX_BUFFER = 32 * 1024 * 1024;
export const JOIN = '{"type":"pinkie.join"}';
const PHONE_APPS = new Set(['openclaw-android', 'openclaw-ios']);

// 碧琪的网关在本机不设令牌，内核会让自称控制台网页的连接免配对。外面来的连接只认手机 App，
// 而且必须带设备身份，这样网关一定要求配对。
export function isPhoneConnect(data) {
  if (typeof data !== 'string') return false;
  let frame; try { frame = JSON.parse(data); } catch { return false; }
  return frame?.type === 'req' && frame.method === 'connect' && PHONE_APPS.has(frame.params?.client?.id) && Boolean(frame.params?.device?.id && frame.params.device.publicKey);
}

// 手机 App 直接显示网关发来的文字，这里是它们都要经过的地方：和电脑端一样把助手消息里的「我」换成「碧琪」。
// 只改发给手机看的这一份，网关里的记录和模型看到的不变。任何一步出错都原样转发。
const renderStreaming = text => applyFirstPerson(text, planFirstPerson(text, {partial: true}));

function renderField(holder, key, render) {
  const value = holder?.[key];
  if (typeof value !== 'string') return false;
  const next = render(value);
  holder[key] = next;
  return next !== value;
}

function renderMessage(message, render) {
  if (message?.role !== 'assistant') return false;
  let changed = renderField(message, 'text', render);
  changed = renderField(message, 'content', render) || changed;
  for (const part of Array.isArray(message.content) ? message.content : []) {
    if (part?.type === 'text' || part?.type === 'output_text') changed = renderField(part, 'text', render) || changed;
    else if (part?.type === 'thinking') changed = renderField(part, 'thinking', render) || changed;
  }
  return changed;
}

export function phoneDisplayFrame(data) {
  if (!data.includes('我')) return data;
  try {
    const frame = JSON.parse(data);
    const payload = frame?.payload;
    if (!payload || String(payload.sessionKey || '').startsWith('agent:metre:')) return data;
    let changed = false;
    if (frame.type === 'event' && frame.event === 'chat') {
      const streaming = payload.state === 'delta';
      changed = renderMessage(payload.message, streaming ? renderStreaming : renderFirstPerson);
      // deltaText 是增量，改过字以后对不上了：按协议的「整段替换」给
      const full = payload.message?.content?.[0]?.text;
      if (changed && typeof payload.deltaText === 'string' && typeof full === 'string') Object.assign(payload, {deltaText: full, replace: true});
    } else if (frame.type === 'event' && frame.event === 'agent') {
      if (payload.stream === 'assistant' || payload.stream === 'thinking') changed = renderField(payload.data, 'text', renderStreaming);
    } else if (frame.type === 'event' && frame.event === 'session.message') {
      changed = renderMessage(payload.message, renderFirstPerson);
    } else if (frame.type === 'res') {
      // 历史记录和还没说完的那一段
      for (const message of Array.isArray(payload.messages) ? payload.messages : []) changed = renderMessage(message, renderFirstPerson) || changed;
      changed = renderField(payload.inFlightRun, 'text', renderStreaming) || changed;
    }
    return changed ? JSON.stringify(frame) : data;
  } catch { return data; }
}

export function startPhoneLink({url, linkToken, gatewayUrl, WebSocketImpl = globalThis.WebSocket, onState = () => {}, minDelayMs = 1000, maxDelayMs = 15_000, pingMs = 30_000, isRevoked = async () => false, admit = isPhoneConnect, join, identity = loadOrCreateIdentity(), random = Math.random}) {
  let socket = null, timer = null, watchdog = null, stopped = false, attempt = 0;
  const phones = new Map();
  let joins = [];

  const send = (channel, type, payload) => { if (socket?.readyState === 1) socket.send(encode(channel, type, payload)); };
  const sendToPhone = (channel, phone, isBinary, payload) => {
    if (phone.e2e) return send(channel, BINARY, phone.e2e.seal(payload, isBinary));
    return send(channel, isBinary ? BINARY : TEXT, payload);
  };
  const closePhone = (channel, code, reason) => {
    const phone = phones.get(channel);
    if (!phone) return;
    phones.delete(channel);
    try { phone.ws.close(safeCode(code), safeReason(reason)); } catch {}
  };

  function attachGateway(channel, phone) {
    // 带上转发标记，网关才会把它当外部设备要求配对；没有这个头，回环连接会被当成本机而免验证。
    const ws = new WebSocketImpl(gatewayUrl, {headers: {'X-Forwarded-For': phone.ip, 'X-Forwarded-Proto': 'https'}});
    ws.binaryType = 'arraybuffer';
    phone.ws = ws;
    phone.queue = [];
    phone.queued = 0;
    ws.addEventListener('open', () => {
      if (phones.get(channel) !== phone || phone.ws !== ws) return;
      for (const item of phone.queue) ws.send(item);
      phone.queue = null;
    });
    ws.addEventListener('message', event => {
      if (phones.get(channel) !== phone || phone.ws !== ws) return;
      if (socket?.bufferedAmount > MAX_BUFFER) { closePhone(channel, 4008, 'too slow'); return send(channel, CLOSE, JSON.stringify({code: 4008, reason: 'too slow'})); }
      if (typeof event.data === 'string') sendToPhone(channel, phone, false, phoneDisplayFrame(event.data));
      else sendToPhone(channel, phone, true, Buffer.from(event.data));
    });
    ws.addEventListener('close', event => {
      if (phones.get(channel) !== phone || phone.ws !== ws) return;
      phones.delete(channel);
      send(channel, CLOSE, JSON.stringify({code: safeCode(event.code), reason: safeReason(event.reason)}));
    });
    ws.addEventListener('error', () => {});
  }

  function openPhone(channel, info) {
    if (phones.size >= MAX_PHONES || phones.has(channel)) return send(channel, CLOSE, JSON.stringify({code: 4003, reason: 'too many phones'}));
    // 已收到服务端的有效开通帧，不必等 30 秒后的心跳才确认上一次故障已结束。
    attempt = 0;
    const ip = /^[0-9a-fA-F:.]{2,45}$/.test(String(info.ip || '')) ? String(info.ip) : '0.0.0.0';
    const phone = {ws: null, queue: [], queued: 0, admitted: false, device: String(info.device || ''), ip, e2e: null};
    phones.set(channel, phone);
    attachGateway(channel, phone);
  }

  function onFrame(data) {
    const frame = decode(data);
    if (!frame) return;
    if (frame.type === OPEN || frame.type === CLOSE) {
      let info = {}; try { info = JSON.parse(frame.payload.toString('utf8')) || {}; } catch {}
      return frame.type === OPEN ? openPhone(frame.channel, info) : closePhone(frame.channel, info.code, info.reason);
    }
    const phone = phones.get(frame.channel);
    if (!phone) return;
    let item;
    if (phone.e2e) {
      if (frame.type !== BINARY) { closePhone(frame.channel, 4009, 'bad e2e frame'); return send(frame.channel, CLOSE, JSON.stringify({code: 4009, reason: 'bad e2e frame'})); }
      try {
        const opened = phone.e2e.open(frame.payload);
        item = opened.isBinary ? Uint8Array.from(opened.data) : opened.data;
      } catch {
        closePhone(frame.channel, 4009, 'bad e2e frame');
        return send(frame.channel, CLOSE, JSON.stringify({code: 4009, reason: 'bad e2e frame'}));
      }
    } else {
      item = frame.type === TEXT ? frame.payload.toString('utf8') : Uint8Array.from(frame.payload);
      if (!phone.admitted) {
        const hello = parseE2EHello(typeof item === 'string' ? item : frame.payload.toString('utf8'));
        if (hello) {
          try {
            const {ack, session} = acceptE2EHello(hello, identity);
            const prevWs = phone.ws;
            phone.ws = null;
            try { prevWs?.close(1000, ''); } catch {}
            send(frame.channel, TEXT, JSON.stringify(ack));
            phone.e2e = session;
            attachGateway(frame.channel, phone);
            return;
          } catch {
            closePhone(frame.channel, 4009, 'bad e2e hello');
            return send(frame.channel, CLOSE, JSON.stringify({code: 4009, reason: 'bad e2e hello'}));
          }
        }
      }
    }
    if (!phone.admitted) {
      // iOS 的连接库把 JSON 当二进制帧发，一样要先认身份。
      const first = typeof item === 'string' ? item : Buffer.from(item).toString('utf8');
      if (join && first === JOIN) return void answerJoin(frame.channel, phone);
      if (!admit(first)) { closePhone(frame.channel, 4005, 'phone app only'); return send(frame.channel, CLOSE, JSON.stringify({code: 4005, reason: 'phone app only'})); }
      phone.admitted = true;
    }
    if (phone.queue) {
      phone.queued += typeof item === 'string' ? Buffer.byteLength(item) : item.byteLength;
      if (phone.queued > MAX_BUFFER) { closePhone(frame.channel, 4008, 'too slow'); return send(frame.channel, CLOSE, JSON.stringify({code: 4008, reason: 'too slow'})); }
      phone.queue.push(item);
    } else if (phone.ws.readyState === 1) phone.ws.send(item);
  }

  // 一次性凭证，十分钟内有效，只能换一台手机的授权。
  async function answerJoin(channel, phone) {
    const now = Date.now(), bye = (code, reason) => { if (phones.get(channel) !== phone) return; closePhone(channel, code, reason); send(channel, CLOSE, JSON.stringify({code, reason})); };
    joins = joins.filter(at => now - at < 60_000);
    if (joins.length >= 10) return bye(4029, 'slow down');
    joins.push(now);
    try { const {token} = await join(phone.device); if (phones.get(channel) === phone) sendToPhone(channel, phone, false, JSON.stringify({type: 'pinkie.join', bootstrapToken: token})); bye(1000, ''); }
    catch { bye(4006, 'join failed'); }
  }

  function connect() {
    if (stopped) return;
    onState('connecting');
    const ws = socket = new WebSocketImpl(url, {headers: {'X-Pinkie-Link': linkToken}});
    ws.binaryType = 'arraybuffer';
    let opened = false, heard = Date.now();
    ws.addEventListener('open', () => { opened = true; heard = Date.now(); onState('online'); });
    ws.addEventListener('message', event => {
      if (socket !== ws) return;
      heard = Date.now();
      if (typeof event.data !== 'string') onFrame(event.data); else attempt = 0;
    });
    ws.addEventListener('error', () => {});
    ws.addEventListener('close', event => lost(event.code));
    // 睡眠唤醒、换网络后旧连接可能一直不报断开：连续两次心跳没回音就自己重连。
    clearInterval(watchdog);
    watchdog = setInterval(() => {
      if (Date.now() - heard > pingMs * 2.5) { try { ws.close(); } catch {} return lost(1006); }
      if (ws.readyState === 1) ws.send('ping');
    }, pingMs);
    watchdog.unref?.();

    async function lost(code) {
      if (socket !== ws) return;
      socket = null;
      clearInterval(watchdog);
      for (const channel of [...phones.keys()]) closePhone(channel, 4004, 'link lost');
      if (stopped) return;
      // 4001 = 这台电脑被下线；4002 = 同一凭证在别处连上了，抢来抢去没有意义。
      const end = state => { stopped = true; onState(state); };
      if (code === 4001) return end('removed');
      if (code === 4002) return end('replaced');
      onState('offline');
      // 离线期间被下线的话，连接只会被拒绝，看不出原因，要另外问一次。
      if (!opened && await isRevoked().catch(() => false)) return stopped || end('removed');
      if (stopped) return;
      // 短暂停机时先让电脑尽快登记，避免手机连回后仍等不到电脑。长时间故障仍退避到原上限。
      const cap = attempt < 10 ? Math.min(maxDelayMs, Math.max(minDelayMs, 4000)) : maxDelayMs;
      const delay = Math.min(cap, minDelayMs * 2 ** Math.min(attempt++, 10));
      timer = setTimeout(connect, delay / 2 + random() * delay / 2);
      timer.unref?.();
    }
  }
  connect();
  return {
    stop() { stopped = true; clearTimeout(timer); clearInterval(watchdog); for (const channel of [...phones.keys()]) closePhone(channel, 4004, 'link stopped'); const ws = socket; socket = null; try { ws?.close(1000, ''); } catch {} onState('stopped'); },
    get phones() { return phones.size; },
  };
}
