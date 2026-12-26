// 存发信设置之前，先真的发一封：地址、账号、密码哪里不对，当场就知道。密码只在内存里过一次。
import net from 'node:net';
import tls from 'node:tls';

const b64 = value => Buffer.from(value, 'utf8').toString('base64');
export class MailError extends Error {}

export async function sendTest({host, port, account, password, from, to}, {connect = net.connect, secure = tls.connect, timeout = 15_000} = {}) {
  const options = {host, port, servername: host};
  let socket = port === 465 ? secure(options) : connect(options), buffer = '', wake = () => {}, failure = null;
  const listen = () => {
    socket.setTimeout(timeout);
    socket.on('data', chunk => { buffer += chunk.toString('utf8'); if (buffer.length > 65_536) socket.destroy(new Error('too much')); wake(); });
    for (const event of ['error', 'timeout', 'close']) socket.on(event, error => { failure ??= error instanceof Error ? error : new Error(event); wake(); });
  };
  listen();
  const answer = async () => {
    for (;;) {
      const end = /^(\d{3}) [^\n]*\n/m.exec(buffer);
      if (end) { const text = buffer.slice(0, end.index + end[0].length); buffer = buffer.slice(text.length); return {code: Number(end[1]), text}; }
      if (failure) throw new MailError('连不上发信服务器，检查地址和端口。');
      await new Promise(done => { wake = done; });
    }
  };
  const say = async (line, wanted, message) => { if (line !== null) socket.write(`${line}\r\n`); const reply = await answer(); if (Math.floor(reply.code / 100) !== wanted) throw new MailError(message); return reply; };
  try {
    await say(null, 2, '发信服务器没有接受连接。');
    let hello = await say('EHLO pinkie', 2, '发信服务器没有接受连接。');
    if (port !== 465) {
      if (!/STARTTLS/i.test(hello.text)) throw new MailError('这个端口不能加密，换成 465 再试。');
      await say('STARTTLS', 2, '这个端口不能加密，换成 465 再试。');
      const plain = socket; for (const event of ['data', 'error', 'timeout', 'close']) plain.removeAllListeners(event);
      buffer = ''; socket = secure({socket: plain, servername: host}); listen();
      hello = await say('EHLO pinkie', 2, '发信服务器没有接受连接。');
    }
    if (/AUTH[ =][^\r\n]*PLAIN/i.test(hello.text)) await say(`AUTH PLAIN ${b64(`\0${account}\0${password}`)}`, 2, '发信账号或密码不对。很多邮箱要用单独的授权码。');
    else { await say('AUTH LOGIN', 3, '发信服务器不支持密码登录。'); await say(b64(account), 3, '发信账号不对。'); await say(b64(password), 2, '发信账号或密码不对。很多邮箱要用单独的授权码。'); }
    await say(`MAIL FROM:<${from}>`, 2, '发信服务器不让用这个发件地址。');
    await say(`RCPT TO:<${to}>`, 2, '发信服务器不接受这个收件地址。');
    await say('DATA', 3, '发信服务器没有接受这封信。');
    const body = b64('发信设置好了，用户现在可以收到 Pinkie 的验证码。').replace(/.{76}/g, '$&\r\n');
    await say([`From: Pinkie <${from}>`, `To: <${to}>`, `Subject: =?UTF-8?B?${b64('Pinkie 发信测试')}?=`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${Date.now()}.test@${from.split('@')[1]}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body, '.'].join('\r\n'), 2, '发信服务器没有接受这封信。');
    socket.write('QUIT\r\n');
  } finally { socket.destroy(); }
}
