// 电脑和连接服务之间只有一条 WebSocket，多台手机的数据在里面分路：
// 二进制帧 = 4 字节路号（大端）+ 1 字节类型 + 内容。
export const OPEN = 1, TEXT = 2, BINARY = 3, CLOSE = 4;
// 网关单条上限 25MB，再留一点帧头。
export const MAX_FRAME = 25 * 1024 * 1024 + 1024;

export function encode(channel, type, payload = '') {
  const body = typeof payload === 'string' ? Buffer.from(payload) : Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const frame = Buffer.allocUnsafe(5 + body.length);
  frame.writeUInt32BE(channel, 0); frame[4] = type; body.copy(frame, 5);
  return frame;
}

export function decode(data) {
  const frame = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (frame.length < 5 || frame[4] < OPEN || frame[4] > CLOSE) return null;
  return {channel: frame.readUInt32BE(0), type: frame[4], payload: frame.subarray(5)};
}

// 对端给的关闭码里有些不能原样发出去（1005 / 1006 等是本地状态）。
export const safeCode = code => (code === 1000 || code >= 3000 && code <= 4999 ? code : 1011);
export const safeReason = reason => Buffer.from(String(reason || '')).subarray(0, 120).toString('utf8').replace(/\uFFFD+$/, '');
