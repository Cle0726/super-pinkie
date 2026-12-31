// Super Pinkie 定制发信与 SMTP 桥：
// - 延续官网（cle0726.cv）雕版信笺 / 烫金双线框请柬美学（#fffcf5 象牙纸、4px double #c6ae89 双线框、红蜡封章、雕版花纹横线、宋体+衬线排版）
// - 品牌与发件人统一使用英文 Super Pinkie，正文以中文「碧琪」陪伴口吻撰写（HTML 雕版信笺 + 纯文本双格式，内联 CID 高清蜡封与花纹图）
// - 作为中转站（New-API）与真实上游 SMTP（如 QQ 邮箱 465）之间的本地鉴权格式化中继。
import fs from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const b64 = value => Buffer.from(String(value ?? ''), 'utf8').toString('base64');
const b64BufWrap = buf => Buffer.from(buf).toString('base64').replace(/.{76}/g, '$&\r\n');
const b64Wrap = value => b64(value).replace(/.{76}/g, '$&\r\n');
const mimeWord = value => (/^[\x20-\x7e]+$/.test(value) ? value : `=?UTF-8?B?${b64(value)}?=`);
const escHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export class MailError extends Error {}

export const PINKIE_FROM_NAME = 'Super Pinkie';

const DISPLAY_FONT = "Georgia, 'Cormorant', 'Times New Roman', serif";
const SONG_FONT = "'Songti SC', STSong, 'Noto Serif CJK SC', 'Source Han Serif SC', SimSun, Georgia, serif";
const BODY_FONT = "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', 'Helvetica Neue', sans-serif";

let cachedAssets = null;
function loadMailAssets() {
  if (cachedAssets) return cachedAssets;
  const read = name => {
    try { return fs.readFileSync(fileURLToPath(new URL(`./public/assets/${name}`, import.meta.url))); }
    catch { return null; }
  };
  cachedAssets = {
    seal: read('mail-seal.png'), rule: read('mail-rule.png'),
    giftVignette: read('mail-gift-vignette.jpg'), giftEmblem: read('mail-gift-emblem.png'),
  };
  return cachedAssets;
}

function pinkieStationeryHtml({kicker, heading, bodyHtml, companion = '', safety = '', signoff = '—— 碧琪 · Super Pinkie'}) {
  const assets = loadMailAssets();
  const sealBlock = assets.seal
    ? `<div style="margin:0 0 12px;text-align:center;"><img src="cid:pinkie-seal" width="66" height="66" alt="Super Pinkie" style="display:inline-block;width:66px;height:66px;border:0;"></div>`
    : '';
  const ruleBlock = assets.rule
    ? `<div style="margin:24px 0 20px;text-align:center;"><img src="cid:pinkie-rule" width="132" height="22" alt="" style="display:inline-block;width:132px;height:22px;border:0;opacity:0.9;"></div>`
    : `<div style="margin:24px auto 20px;width:96px;border-top:1px solid #c6ae89;"></div>`;

  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3ede3;color:#2c2321;font-family:${BODY_FONT};-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3ede3;">
    <tr>
      <td align="center" style="padding:36px 14px 40px;">
        <!-- 外层象牙纸卡片（与官网 .invitation 一致） -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#fffcf5;border:1px solid #d7c3a5;border-radius:2px;box-shadow:0 14px 36px rgba(115,70,37,0.08),0 2px 5px rgba(115,70,37,0.06);">
          <tr>
            <td style="padding:10px;">
              <!-- 内层烫金双线请柬框（4px double #c6ae89） -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:4px double #c6ae89;background:#fffcf5;">
                <tr>
                  <td style="padding:34px 32px 30px;">
                    ${sealBlock}
                    <!-- 英文衬线品牌标 Super Pinkie -->
                    <div style="text-align:center;font-family:${DISPLAY_FONT};font-size:24px;font-weight:500;letter-spacing:-0.01em;color:#2c2321;line-height:1.15;">
                      Super <em style="font-style:italic;color:#822744;font-weight:500;">Pinkie</em>
                    </div>
                    <!-- 菱形装饰眉标 -->
                    <div style="margin:8px 0 24px;text-align:center;font-size:11px;font-weight:500;letter-spacing:0.18em;color:#965c3b;text-transform:uppercase;">
                      &#9670;&nbsp;&nbsp;${escHtml(kicker)}&nbsp;&nbsp;&#9670;
                    </div>

                    <div style="border-top:1px solid #e6dccb;margin:0 0 24px;"></div>

                    <!-- 宋体主标题 -->
                    <h1 style="margin:0 0 12px;font-family:${SONG_FONT};font-size:21px;font-weight:600;line-height:1.5;letter-spacing:0.04em;color:#2c2321;text-align:center;">
                      ${escHtml(heading)}
                    </h1>

                    ${bodyHtml}

                    ${ruleBlock}

                    ${companion ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;">
                      <tr>
                        <td style="background:#faf5eb;border-left:2px solid #c6ae89;padding:14px 18px;font-family:${SONG_FONT};font-size:15px;line-height:1.85;letter-spacing:0.03em;color:#2c2321;">
                          ${escHtml(companion)}
                        </td>
                      </tr>
                    </table>` : ''}

                    ${safety ? `<p style="margin:0 0 20px;font-size:12.5px;line-height:1.8;color:#655c55;">${escHtml(safety)}</p>` : ''}

                    <div style="padding-top:14px;border-top:1px solid #e6dccb;text-align:right;font-family:${SONG_FONT};font-size:13.5px;letter-spacing:0.04em;color:#655c55;">
                      ${escHtml(signoff)}
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        <!-- 页脚落款 -->
        <p style="margin:16px 0 0;font-family:${DISPLAY_FONT};font-size:12px;letter-spacing:0.12em;color:#8a7b6e;text-align:center;">
          Super Pinkie &middot; <a href="https://cle0726.cv/" style="color:#8a7b6e;text-decoration:none;">cle0726.cv</a>
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderPinkieMail({kind = 'generic', code = '', resetUrl = '', validityMinutes = 10, rawSubject = '', rawText = ''} = {}) {
  const mins = Number.isFinite(Number(validityMinutes)) && Number(validityMinutes) > 0 ? Math.round(Number(validityMinutes)) : 10;
  if (kind === 'verification' && code) {
    const cleanCode = String(code).trim();
    const subject = `碧琪把入场暗号递过来啦 · ${cleanCode}`;
    const companion = '接下来的日子，不管是认真赶活、卡壳发呆，还是突然冒出一个好点子，希望碧琪都能陪在你旁边，实实在在帮上忙。';
    const safety = '要是你根本没点过注册，把这封信当成路过的彩纸直接忽略就行——碧琪不会替你开任何门。';
    const signoff = '—— 碧琪，在 Super Pinkie 里等你';
    const text = [
      '哈喽！欢迎来碧琪这里串门。',
      '',
      '门牌号碧琪已经擦亮了，把这串 6 位入场暗号填回去，门就开啦：',
      '',
      cleanCode,
      '',
      `这颗小糖 ${mins} 分钟后就会化掉，趁新鲜用哦。`,
      '',
      companion,
      '',
      safety,
      '',
      signoff,
    ].join('\n');
    const html = pinkieStationeryHtml({
      kicker: 'INVITATION · 入场暗号',
      heading: '哈喽！欢迎来碧琪这里串门',
      bodyHtml: `<p style="margin:0 0 22px;font-size:15px;line-height:1.85;color:#655c55;text-align:center;">门牌号碧琪已经擦亮了，把这串 6 位入场暗号填回去，门就开啦：</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;">
          <tr>
            <td align="center" style="background:#fbf8f1;border-top:1px solid #d7c3a5;border-bottom:1px solid #d7c3a5;padding:22px 16px 20px;">
              <div style="font-size:11px;letter-spacing:0.18em;color:#965c3b;margin:0 0 10px;">VERIFICATION CODE &middot; 有效期 ${mins} 分钟</div>
              <div style="font-family:'Times New Roman',Georgia,ui-monospace,serif;font-variant-numeric:lining-nums tabular-nums;font-size:38px;font-weight:600;letter-spacing:10px;padding-left:10px;color:#822744;line-height:1.1;">${escHtml(cleanCode)}</div>
            </td>
          </tr>
        </table>
        <p style="margin:0;font-size:13.5px;line-height:1.8;color:#655c55;text-align:center;">这颗小糖 ${mins} 分钟后就会化掉，趁新鲜用哦。</p>`,
      companion,
      safety,
      signoff,
    });
    return {fromName: PINKIE_FROM_NAME, subject, text, html};
  }

  if (kind === 'reset' && resetUrl) {
    const safeUrl = String(resetUrl).trim();
    const subject = '别急，碧琪帮你配了把新钥匙 · 重设密码';
    const companion = `链接 ${mins} 分钟内有效，用完一次就会自己收起来。换好钥匙回来就行，接下来的日子，碧琪照旧在这里陪你、帮你搭把手。`;
    const safety = '如果这不是你点的，什么都不用做——碧琪会把门锁好，原密码一点都不会动。';
    const signoff = '—— 碧琪 · Super Pinkie';
    const text = [
      '密码这种东西本来就爱跟人捉迷藏，没事的。',
      '',
      '打开下面这条链接，就能直接换一把只属于你的新密码：',
      safeUrl,
      '',
      companion,
      '',
      safety,
      '',
      signoff,
    ].join('\n');
    const html = pinkieStationeryHtml({
      kicker: 'PASSWORD RESET · 配一把新钥匙',
      heading: '密码本来就爱捉迷藏，没事的',
      bodyHtml: `<p style="margin:0 0 24px;font-size:15px;line-height:1.85;color:#655c55;text-align:center;">点下面这个按钮，就能直接换一把只属于你的新密码：</p>
        <div style="margin:0 0 20px;text-align:center;">
          <a href="${escHtml(safeUrl)}" style="display:inline-block;padding:13px 34px;border-radius:36px;background:#822744;color:#fbf8f1;text-decoration:none;font-size:15px;font-weight:500;letter-spacing:0.06em;">去换一把新密码</a>
        </div>
        <p style="margin:0;font-size:12px;line-height:1.75;color:#8a7b6e;text-align:center;word-break:break-all;">按钮点不动的话，也可以直接复制链接打开：<br><a href="${escHtml(safeUrl)}" style="color:#822744;text-decoration:underline;">${escHtml(safeUrl)}</a></p>`,
      companion,
      safety,
      signoff,
    });
    return {fromName: PINKIE_FROM_NAME, subject, text, html};
  }

  if (kind === 'test') {
    const subject = '信箱擦亮啦 · Super Pinkie 发信测试';
    const body = '信箱擦亮啦！碧琪的送信通道已经接通，接下来新朋友就能收到碧琪亲手递过去的验证码咯。';
    const signoff = '—— 碧琪 · Super Pinkie';
    return {
      fromName: PINKIE_FROM_NAME,
      subject,
      text: `${body}\n\n${signoff}`,
      html: pinkieStationeryHtml({
        kicker: 'POST OFFICE · 发信测试',
        heading: '信箱擦亮啦！',
        bodyHtml: `<p style="margin:0;font-size:15px;line-height:1.85;color:#655c55;text-align:center;">${escHtml(body)}</p>`,
        signoff,
      }),
    };
  }

  const subject = String(rawSubject || '来自 Super Pinkie 的消息').trim();
  const cleanText = String(rawText || '').trim() || '碧琪给你带了一条来自 Super Pinkie 的新通知。';
  const signoff = '—— 碧琪 · Super Pinkie';
  const paragraphs = cleanText.split(/\n{2,}/).map(p => `<p style="margin:0 0 12px;font-size:15px;line-height:1.85;color:#655c55;">${escHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  return {
    fromName: PINKIE_FROM_NAME,
    subject,
    text: `${cleanText}\n\n${signoff}`,
    html: pinkieStationeryHtml({
      kicker: 'DISPATCH · 通知',
      heading: subject,
      bodyHtml: paragraphs,
      signoff,
    }),
  };
}

export function renderResetGiftMail({title, message, sender = 'Super Pinkie · 碧琪', recipientName = '', assetBaseUrl = ''}) {
  const src = (name, ext = 'png') => assetBaseUrl ? escHtml(`${assetBaseUrl}mail-${name}.${ext}`) : `cid:pinkie-${name}`;
  const greeting = recipientName ? `${recipientName}，见字如晤：` : '';
  const letter = message.replace(/\r\n?/g, '\n');
  const companion = '这张重置卡已放入你的 Super Pinkie 账号卡包，打开电脑端或手机端即可查看与使用。';
  const signoff = sender.startsWith('——') ? sender : '—— ' + sender;
  const bodyHtml = letter.split('\n\n').map(paragraph =>
    `<p style="margin:0 0 16px;font-family:${SONG_FONT};font-size:15.5px;line-height:1.95;color:#302623;overflow-wrap:anywhere;">${escHtml(paragraph).replace(/\n/g, '<br>')}</p>`
  ).join('');
  const text = [title, greeting, letter, companion, signoff].filter(Boolean).join('\n\n');
  const table = 'role="presentation" border="0" cellspacing="0" cellpadding="0"';
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    @media only screen and (max-width:520px) {
      .gift-stub td { display:block; width:auto; text-align:center; }
      .gift-gap { height:12px; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#f1eadf;color:#2c2321;font-family:${BODY_FONT};-webkit-text-size-adjust:100%;">
  <table ${table} width="100%" bgcolor="#f1eadf" style="table-layout:fixed;background:#f1eadf;">
    <tr><td align="center" style="padding:32px 12px 38px;">
      <!--[if mso]><table ${table} width="580" align="center"><tr><td><![endif]-->
      <table ${table} width="100%" align="center" bgcolor="#fffcf5" style="max-width:580px;table-layout:fixed;background:#fffcf5;border:1px solid #d7c3a5;box-shadow:0 12px 32px rgba(115,70,37,0.09),0 2px 4px rgba(115,70,37,0.06);">
        <tr><td height="3" bgcolor="#822744" style="height:3px;background:#822744;font-size:0;line-height:3px;mso-line-height-rule:exactly;">&nbsp;</td></tr>
        <tr><td style="padding:10px;">
          <table ${table} width="100%" bgcolor="#fffcf5" style="table-layout:fixed;border:4px double #c6ae89;background:#fffcf5;">
            <tr><td align="left" style="padding:30px 32px 28px;padding:30px min(5.8%,32px) 28px;font-family:${SONG_FONT};word-wrap:break-word;overflow-wrap:anywhere;">
              <div style="text-align:center;font-family:${DISPLAY_FONT};font-size:25px;line-height:1.2;color:#2c2321;">
                Super <em style="font-style:italic;color:#822744;">Pinkie</em>
              </div>
              <div style="margin:8px 0 14px;text-align:center;font-family:${BODY_FONT};font-size:11px;line-height:1.6;color:#965c3b;letter-spacing:0.18em;">
                ◆&nbsp;&nbsp;SPECIAL LETTER · 碧琪寄来的信&nbsp;&nbsp;◆
              </div>
              <div align="center">
                <img src="${src('gift-vignette', 'jpg')}" width="216" alt="" style="display:block;width:216px;max-width:100%;height:auto;margin:0 auto;border:0;">
              </div>
              <h1 style="margin:16px 0 0;padding-top:22px;border-top:1px solid #e8decb;font-family:${SONG_FONT};font-size:22px;line-height:1.5;font-weight:600;color:#2c2321;letter-spacing:0.04em;text-align:center;text-wrap:balance;overflow-wrap:anywhere;">${escHtml(title)}</h1>
              <div style="width:36px;height:2px;background:#822744;margin:14px auto 22px;font-size:0;line-height:2px;mso-line-height-rule:exactly;">&nbsp;</div>
              ${greeting ? `<p style="margin:0 0 12px;font-family:${SONG_FONT};font-size:14.5px;line-height:1.8;color:#7c523c;">${escHtml(greeting)}</p>` : ''}
              ${bodyHtml}
              <p style="margin:20px 0 0;text-align:right;font-family:${SONG_FONT};font-size:14px;line-height:1.7;color:#655c55;letter-spacing:0.06em;">${escHtml(signoff)}</p>
              <div align="center" style="margin:24px auto 22px;">
                <img src="${src('rule')}" width="136" alt="" style="display:block;width:136px;max-width:100%;height:auto;margin:0 auto;border:0;">
              </div>
              <table ${table} width="100%" bgcolor="#faf3e5" style="background:#faf3e5;border:1px solid #d6bf9b;border-radius:4px;">
                <tr><td style="padding:6px;">
                  <table ${table} width="100%" bgcolor="#fcf7ec" style="border:1px dashed #c7ad84;background:#fcf7ec;">
                    <tr><td style="padding:18px 20px;">
                      <table ${table} width="100%" class="gift-stub">
                        <tr>
                          <td width="74" align="center" valign="middle">
                            <img src="${src('gift-emblem')}" width="74" alt="" style="display:block;width:74px;height:auto;margin:0 auto;border:0;">
                          </td>
                          <td width="18" class="gift-gap" style="font-size:0;line-height:0;">&nbsp;</td>
                          <td align="left" valign="middle" style="font-family:${BODY_FONT};">
                            <span style="display:inline-block;background:#822744;color:#fffcf5;font-size:11px;line-height:1.6;letter-spacing:0.1em;padding:3px 10px;border-radius:999px;">周额度重置卡 · 已放进你的卡包</span>
                            <p style="margin:9px 0 5px;font-family:${SONG_FONT};font-size:14px;line-height:1.75;color:#2c2321;">${companion}</p>
                            <p style="margin:0;font-size:12px;color:#7a6c61;line-height:1.65;">档位、到期日与自然重置时间均保持不变。</p>
                          </td>
                        </tr>
                      </table>
                    </td></tr>
                  </table>
                </td></tr>
              </table>
              <div align="center" style="margin-top:24px;">
                <a href="https://cle0726.cv/" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 22px;border:1px solid #c9a7b0;border-radius:999px;background:#fffcf5;font-family:${BODY_FONT};font-size:13px;line-height:1.5;color:#822744;text-decoration:none;">前往 Super Pinkie 官网 →</a>
              </div>
            </td></tr>
          </table>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
      <p style="margin:16px 0 0;text-align:center;font-family:${DISPLAY_FONT};font-size:12px;line-height:1.5;letter-spacing:0.12em;color:#8a7b6e;">Super Pinkie · cle0726.cv</p>
    </td></tr>
  </table>
</body>
</html>`;
  return {fromName: PINKIE_FROM_NAME, subject: title, text, html};
}

export async function sendResetGiftMail({config, to, title, message, sender, recipientName, sendImpl = sendSmtpMail}) {
  const {host, port, account, password, from} = config;
  const mail = renderResetGiftMail({title, message, sender, recipientName});
  return sendImpl({host, port, account, password, from: from || account, to, ...mail});
}

function decodeMimeWords(value) {
  return String(value ?? '').replace(/=\?UTF-8\?([BQ])\?([^?]+)\?=/gi, (_, enc, data) => {
    try {
      if (enc.toUpperCase() === 'B') return Buffer.from(data, 'base64').toString('utf8');
      const bytes = [];
      const s = data.replace(/_/g, ' ');
      for (let i = 0; i < s.length; i++) {
        if (s[i] === '=' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) {
          bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
          i += 2;
        } else bytes.push(s.charCodeAt(i));
      }
      return Buffer.from(bytes).toString('utf8');
    } catch { return data; }
  });
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function stripHtml(value) {
  return decodeEntities(String(value ?? '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(?:p|div|li|h[1-6]|tr)\s*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim());
}

export function classifyNewApiMail(rawMessage) {
  const normalized = String(rawMessage ?? '').replace(/\r\n/g, '\n');
  const splitAt = normalized.indexOf('\n\n');
  const headerPart = splitAt >= 0 ? normalized.slice(0, splitAt) : '';
  let bodyPart = splitAt >= 0 ? normalized.slice(splitAt + 2) : normalized;

  const headers = new Map();
  const unfolded = headerPart.replace(/\n[ \t]+/g, ' ');
  for (const line of unfolded.split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    headers.set(line.slice(0, idx).trim().toLowerCase(), line.slice(idx + 1).trim());
  }
  const cte = (headers.get('content-transfer-encoding') || '').toLowerCase();
  if (cte === 'base64') {
    try { bodyPart = Buffer.from(bodyPart.replace(/\s+/g, ''), 'base64').toString('utf8'); } catch {}
  } else if (cte === 'quoted-printable') {
    bodyPart = bodyPart.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }

  const rawSubject = decodeMimeWords(headers.get('subject') || '');
  const plainBody = stripHtml(bodyPart);
  const minsMatch = /(\d{1,3})\s*(?:分钟|minutes?|mins?)/i.exec(plainBody);
  const validityMinutes = minsMatch ? Number(minsMatch[1]) : 10;

  // 1. 找回密码邮件：提取 /user/reset?email=...&token=... 链接
  const resetMatch = /https?:\/\/[^\s"'<>]+\/user\/reset\?[^\s"'<>]+/i.exec(bodyPart)
    || /https?:\/\/[^\s"'<>]+\/user\/reset\?[^\s"'<>]+/i.exec(plainBody);
  if (resetMatch) {
    return {kind: 'reset', resetUrl: decodeEntities(resetMatch[0]), validityMinutes, rawSubject, rawText: plainBody};
  }

  // 2. 注册 / 邮箱验证码邮件：兼容中英文模板与 <code> / <b> / 纯文本格式
  const looksVerification = /verif|验证码|验证邮件|确认邮箱/i.test(`${rawSubject}\n${plainBody}`);
  if (looksVerification) {
    const codeMatch = /<(?:code|b|strong)[^>]*>\s*([0-9a-zA-Z]{6})\s*<\/(?:code|b|strong)>/i.exec(bodyPart)
      || /(?:verification\s*code(?:\s*is)?|验证码(?:为|是)?)\s*[:：]?\s*([0-9a-zA-Z]{6})\b/i.exec(plainBody)
      || /\b([0-9a-f]{6})\b/i.exec(plainBody);
    if (codeMatch) {
      return {kind: 'verification', code: codeMatch[1], validityMinutes, rawSubject, rawText: plainBody};
    }
  }

  return {kind: 'generic', rawSubject, rawText: plainBody};
}

export function buildMimeMessage({from, fromName = PINKIE_FROM_NAME, to, subject, text, html}) {
  const domain = String(from).split('@')[1] || 'pinkie.local';
  const cleanFromName = String(fromName || '').replace(/[\r\n<>"]/g, '').trim();
  const fromHeader = cleanFromName ? `${mimeWord(cleanFromName)} <${from}>` : `<${from}>`;
  const parts = [
    `From: ${fromHeader}`,
    `To: <${to}>`,
    `Subject: ${mimeWord(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${Date.now()}.${crypto.randomBytes(6).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
  ];

  if (!html) {
    parts.push('Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64Wrap(text || ''), '.');
    return parts.join('\r\n');
  }

  const assets = loadMailAssets();
  const inlineImages = [
    {cid: 'pinkie-seal', filename: 'seal.png', contentType: 'image/png', data: assets.seal},
    {cid: 'pinkie-rule', filename: 'rule.png', contentType: 'image/png', data: assets.rule},
    {cid: 'pinkie-gift-vignette', filename: 'gift-vignette.jpg', contentType: 'image/jpeg', data: assets.giftVignette},
    {cid: 'pinkie-gift-emblem', filename: 'gift-emblem.png', contentType: 'image/png', data: assets.giftEmblem},
  ].filter(img => img.data && html.includes(`cid:${img.cid}`));

  const altBoundary = `pinkie_alt_${crypto.randomBytes(10).toString('hex')}`;
  const altBlock = [
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Wrap(text || ''),
    `--${altBoundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64Wrap(html),
    `--${altBoundary}--`,
  ];

  if (!inlineImages.length) {
    parts.push(...altBlock, '.');
    return parts.join('\r\n');
  }

  const relBoundary = `pinkie_rel_${crypto.randomBytes(10).toString('hex')}`;
  parts.push(
    `Content-Type: multipart/related; boundary="${relBoundary}"`,
    '',
    `--${relBoundary}`,
    ...altBlock,
  );
  for (const img of inlineImages) {
    parts.push(
      `--${relBoundary}`,
      `Content-Type: ${img.contentType}; name="${img.filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-ID: <${img.cid}>`,
      `Content-Disposition: inline; filename="${img.filename}"`,
      '',
      b64BufWrap(img.data),
    );
  }
  parts.push(`--${relBoundary}--`, '.');
  return parts.join('\r\n');
}

export async function sendSmtpMail({host, port, account, password, from, fromName = PINKIE_FROM_NAME, to, subject, text, html}, {connect = net.connect, secure = tls.connect, timeout = 15_000} = {}) {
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
      if (end) { const textResp = buffer.slice(0, end.index + end[0].length); buffer = buffer.slice(textResp.length); return {code: Number(end[1]), text: textResp}; }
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
    const recipients = Array.isArray(to) ? to : [to];
    for (const rcpt of recipients) await say(`RCPT TO:<${rcpt}>`, 2, '发信服务器不接受这个收件地址。');
    await say('DATA', 3, '发信服务器没有接受这封信。');
    const payload = buildMimeMessage({from, fromName, to: recipients[0], subject, text, html});
    await say(payload, 2, '发信服务器没有接受这封信。');
    socket.write('QUIT\r\n');
  } finally { socket.destroy(); }
}

export async function sendTest({host, port, account, password, from, to}, opts) {
  const mail = renderPinkieMail({kind: 'test'});
  return sendSmtpMail({host, port, account, password, from, fromName: mail.fromName, to, subject: mail.subject, text: mail.text, html: mail.html}, opts);
}

// ── 本地鉴权 SMTP 格式化桥：接住 New-API 发出的系统邮件，改写成 Super Pinkie 雕版信笺再经真实 SMTP 发走 ──
const MAX_BRIDGE_BYTES = 256 * 1024;
const deriveKey = secret => crypto.createHash('sha256').update(`pinkie-mail:${secret}`).digest();

function seal(key, plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${enc.toString('base64')}`;
}

function unseal(key, blob) {
  const [ivB64, tagB64, encB64] = String(blob || '').split('.');
  if (!ivB64 || !tagB64 || !encB64) return '';
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(encB64, 'base64')), decipher.final()]).toString('utf8');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''), 'utf8'), y = Buffer.from(String(b ?? ''), 'utf8');
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

const stripAddr = raw => {
  const m = /<([^>\r\n]+)>/.exec(String(raw ?? '')) || /:\s*([^\s\r\n;]+)/.exec(String(raw ?? ''));
  return m ? m[1].trim() : '';
};

export function createPinkieMailBridge({
  db,
  secret,
  bridgeToken,
  bridgeHost = '10.88.0.1',
  listenHost = '0.0.0.0',
  port = 2525,
  sendImpl = sendSmtpMail,
  log = console.log,
} = {}) {
  const key = deriveKey(secret || bridgeToken || 'pinkie');
  db.exec(`CREATE TABLE IF NOT EXISTS pinkie_mail_upstream (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    account TEXT NOT NULL,
    from_addr TEXT NOT NULL,
    pass_enc TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);

  function saveUpstream({host, port: upPort, account, password, from}) {
    db.prepare(`INSERT INTO pinkie_mail_upstream (id, host, port, account, from_addr, pass_enc, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET host=excluded.host, port=excluded.port, account=excluded.account,
        from_addr=excluded.from_addr, pass_enc=excluded.pass_enc, updated_at=excluded.updated_at`)
      .run(host, Number(upPort), account, from, seal(key, password), Date.now());
  }

  function loadUpstream() {
    const row = db.prepare('SELECT * FROM pinkie_mail_upstream WHERE id = 1').get();
    if (!row) return null;
    try {
      const password = unseal(key, row.pass_enc);
      if (!password) return null;
      return {host: row.host, port: Number(row.port), account: row.account, from: row.from_addr, password};
    } catch { return null; }
  }

  function getPublicConfig() {
    const row = db.prepare('SELECT host, port, account, from_addr FROM pinkie_mail_upstream WHERE id = 1').get();
    return row ? {host: row.host, port: Number(row.port), account: row.account, from: row.from_addr} : null;
  }

  function bridgeOptions(from) {
    return [
      ['EmailProvider', 'smtp'],
      ['SMTPServer', bridgeHost],
      ['SMTPPort', String(port)],
      ['SMTPSSLEnabled', 'false'],
      ['SMTPStartTLSEnabled', 'false'],
      ['SMTPForceAuthLogin', 'true'],
      ['SMTPAccount', from],
      ['SMTPFrom', from],
      ['SMTPToken', bridgeToken],
    ];
  }

  const smtpServer = net.createServer(socket => {
    socket.setTimeout(25_000);
    socket.on('timeout', () => socket.destroy());
    socket.on('error', () => {});
    const send = line => { if (!socket.destroyed) socket.write(`${line}\r\n`); };
    send('220 pinkie-mail ESMTP ready');

    let buf = '';
    let state = 'CMD'; // CMD | AUTH_USER | AUTH_PASS | DATA
    let authed = false;
    let rcpts = [];
    let dataLines = [];
    let dataBytes = 0;
    let busy = false;

    const processLine = async line => {
      if (state === 'DATA') {
        if (line === '.') {
          state = 'CMD';
          const raw = dataLines.join('\r\n');
          const targets = [...rcpts];
          dataLines = []; dataBytes = 0; rcpts = [];
          const up = loadUpstream();
          if (!up) { send('451 Upstream SMTP not configured'); return; }
          if (!targets.length) { send('503 No recipients'); return; }
          try {
            const parsed = classifyNewApiMail(raw);
            const rendered = renderPinkieMail(parsed);
            for (const rcpt of targets) {
              await sendImpl({
                host: up.host, port: up.port, account: up.account, password: up.password,
                from: up.from, fromName: rendered.fromName, to: rcpt,
                subject: rendered.subject, text: rendered.text, html: rendered.html,
              });
            }
            send('250 OK');
          } catch (error) {
            log('pinkie-mail forward failed:', error?.message || error);
            send('451 Failed to deliver upstream');
          }
          return;
        }
        const unstuffed = line.startsWith('..') ? line.slice(1) : line;
        dataBytes += Buffer.byteLength(unstuffed, 'utf8') + 2;
        if (dataBytes > MAX_BRIDGE_BYTES) {
          state = 'CMD'; dataLines = []; dataBytes = 0;
          send('552 Message too large');
          socket.end();
          return;
        }
        dataLines.push(unstuffed);
        return;
      }

      if (state === 'AUTH_USER') {
        state = 'AUTH_PASS';
        send(`334 ${b64('Password:')}`);
        return;
      }
      if (state === 'AUTH_PASS') {
        state = 'CMD';
        let pass = '';
        try { pass = Buffer.from(line.trim(), 'base64').toString('utf8'); } catch {}
        if (safeEqual(pass, bridgeToken)) { authed = true; send('235 Authentication succeeded'); }
        else { authed = false; send('535 Authentication failed'); }
        return;
      }

      const upper = line.toUpperCase();
      if (upper.startsWith('EHLO')) {
        send('250-pinkie-mail');
        send('250-SIZE 262144');
        send('250 AUTH LOGIN');
        return;
      }
      if (upper.startsWith('HELO')) { send('250 pinkie-mail'); return; }
      if (upper.startsWith('NOOP')) { send('250 OK'); return; }
      if (upper.startsWith('RSET')) { rcpts = []; dataLines = []; dataBytes = 0; send('250 OK'); return; }
      if (upper.startsWith('QUIT')) { send('221 Bye'); socket.end(); return; }
      if (upper.startsWith('AUTH LOGIN')) {
        const inline = line.slice(10).trim();
        if (inline) { state = 'AUTH_PASS'; send(`334 ${b64('Password:')}`); }
        else { state = 'AUTH_USER'; send(`334 ${b64('Username:')}`); }
        return;
      }
      if (upper.startsWith('AUTH PLAIN')) {
        const rawTok = line.slice(10).trim();
        let decoded = '';
        try { decoded = Buffer.from(rawTok, 'base64').toString('utf8'); } catch {}
        const parts = decoded.split('\0');
        if (parts.length >= 3 && safeEqual(parts[2], bridgeToken)) { authed = true; send('235 Authentication succeeded'); }
        else { authed = false; send('535 Authentication failed'); }
        return;
      }
      if (!authed) { send('530 Authentication required'); return; }
      if (upper.startsWith('MAIL FROM:')) { rcpts = []; send('250 OK'); return; }
      if (upper.startsWith('RCPT TO:')) {
        const addr = stripAddr(line);
        if (!addr || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(addr) || rcpts.length >= 20) { send('501 Bad recipient'); return; }
        rcpts.push(addr);
        send('250 OK');
        return;
      }
      if (upper === 'DATA') {
        if (!rcpts.length) { send('503 Need RCPT TO first'); return; }
        state = 'DATA'; dataLines = []; dataBytes = 0;
        send('354 End data with <CR><LF>.<CR><LF>');
        return;
      }
      send('502 Command not implemented');
    };

    const drain = async () => {
      if (busy) return;
      busy = true;
      try {
        while (true) {
          const idx = buf.indexOf('\r\n');
          if (idx < 0) break;
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          await processLine(line);
        }
      } finally { busy = false; }
    };

    socket.on('data', chunk => {
      buf += chunk.toString('utf8');
      if (buf.length > MAX_BRIDGE_BYTES + 8192) { socket.destroy(); return; }
      void drain();
    });
  });

  const listen = () => new Promise((resolve, reject) => {
    smtpServer.once('error', reject);
    smtpServer.listen(port, listenHost, () => {
      smtpServer.off('error', reject);
      resolve(smtpServer.address());
    });
  });
  const close = () => new Promise(resolve => {
    if (!smtpServer.listening) { resolve(); return; }
    smtpServer.close(resolve);
  });

  return {saveUpstream, loadUpstream, getPublicConfig, bridgeOptions, listen, close, address: () => smtpServer.address()};
}
