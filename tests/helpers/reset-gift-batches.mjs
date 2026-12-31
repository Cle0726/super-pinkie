import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

import {createMembership} from '../../services/cloud-link/membership.mjs';
import {HttpError} from '../../services/control-center/relay.mjs';
import {buildMimeMessage, renderPinkieMail, renderResetGiftMail, sendResetGiftMail} from '../../services/control-center/mail.mjs';

export async function testGiftBatches(t, rig, token) {
  const r = await rig(t), url = 'reset-gifts';
  const send = (extra = {}) => r.call('POST', url, {scope: 'all', title: '新年', message: '你好\n新年见', ...extra});
  assert.equal((await send()).status, 401);
  await r.enter();
  for (const bad of [{title: ''}, {message: '啊'.repeat(601)}, {scope: 'users', userIds: [0]}, {scope: 'plans', plans: []}, {scope: 'bad'}]) {
    assert.equal((await send(bad)).status, 400);
  }
  r.users.push({...r.users[1], id: 3, status: 2}, {...r.users[1], id: 4}, {...r.users[1], id: 5});
  r.subs.push({id: 123, user_id: 2, plan_id: 1, status: 'active', amount_used: 85, amount_total: 100,
    end_time: r.clock.now / 1000 + 3600, next_reset_time: r.clock.now / 1000 + 1800});
  const all = (await send()).body;
  assert.deepEqual([all.sentCount, all.skippedCount], [3, 1]);
  const plans = (await send({scope: 'plans', plans: ['free']})).body;
  assert.equal(plans.sentCount, 1);
  const users = (await send({scope: 'users', userIds: [1, 2, 2, 3, 999], sender: '小碧琪'})).body;
  assert.deepEqual([users.sentCount, users.skippedCount], [1, 3]);
  const history = async () => (await r.call('GET', url)).body;
  assert.deepEqual((await history()).map(x => x.scope), ['users', 'plans', 'all']);
  assert.deepEqual((await history()).map(x => x.sender), ['小碧琪', 'Super Pinkie · 碧琪', 'Super Pinkie · 碧琪']);
  // The link service reads the very same SQLite file; no copying codes or receipt counts.
  const membership = createMembership({
    db: r.links, HttpError, now: () => r.clock.now,
    request: async (route, {method = 'GET', body} = {}) => {
      const res = await r.fetchImpl('http://relay' + route, {method, body: JSON.stringify(body), headers: {Authorization: 'Bearer ' + token}});
      const json = JSON.parse(await res.text());
      return {ok: json.success, data: json.data};
    },
  });
  const member = await membership.status(2);
  assert.equal(member.gifts.length, 3);
  const gift = member.gifts.at(-1);
  assert.equal(membership.ackGift(2, gift.id, 'seen').first, true);
  const reset = await membership.useGift(2, gift.id);
  assert.deepEqual([reset.used_percent, reset.gift_id, reset.gifts.length, reset.resets_at], [0, gift.id, 2, member.resets_at]);
  r.links.prepare("UPDATE reset_gifts SET reset_pending='{}' WHERE batch_id=? AND user_id=4").run(all.batchId);
  const revoke = () => r.call('DELETE', url + '/' + all.batchId);
  assert.deepEqual((await revoke()).body, {revokedCount: 1, pendingCount: 1});
  r.links.prepare('UPDATE reset_gifts SET reset_pending=NULL WHERE batch_id=?').run(all.batchId);
  assert.equal((await revoke()).body.revokedCount, 1);
  const row = (await history()).at(-1);
  assert.deepEqual([row.message, row.seenCount, row.usedCount, row.remainingCount, row.revokedCount, row.revoked], ['你好\n新年见', 1, 1, 0, 2, true]);
  const acts = (await r.call('GET', 'logs?kind=admin')).body.items.map(x => x.what).join(' ');
  assert.match(acts, /推送重置卡/);
  assert.match(acts, /撤回重置卡/);
}

const url = 'reset-gifts';
const gift = {scope: 'all', title: '给你一份小礼物', message: '你好\n又见面了！\n\n送你一张卡。', sender: '小碧琪'};
const config = {host: 'mail.pinkie.test', port: 465, account: 'sender@pinkie.test', password: 'mail-pass'};

export function testGiftMailRender(t) {
  const title = '<script>x</script>', message = '一 & 二\n<img onerror="x">\n\n下一段', recipientName = '<b>安</b>', sender = '—— <i>碧琪</i>';
  const {fromName, subject, text, html} = renderResetGiftMail({title, message, recipientName, sender});
  assert.deepEqual([fromName, subject], ['Super Pinkie', title]);
  for (const part of ['#fffcf5', '4px double #c6ae89', 'cid:pinkie-gift-vignette', 'cid:pinkie-gift-emblem', 'cid:pinkie-rule',
    'SPECIAL LETTER · 碧琪寄来的信', '周额度重置卡 · 已放进你的卡包', '档位、到期日与自然重置时间均保持不变。',
    '&lt;script&gt;x&lt;/script&gt;', '&lt;b&gt;安&lt;/b&gt;，见字如晤：', '—— &lt;i&gt;碧琪&lt;/i&gt;']) assert.ok(html.includes(part), part);
  assert.doesNotMatch(html, /<script|<img onerror|<b>安|<i>碧琪|起点|新年|20\d\d年|cid:pinkie-seal/);
  assert.match(html, /一 &amp; 二<br>&lt;img onerror=&quot;x&quot;&gt;<\/p><p [^>]*>下一段<\/p>/);
  const companion = '这张重置卡已放入你的 Super Pinkie 账号卡包，打开电脑端或手机端即可查看与使用。';
  assert.ok(html.includes(companion));
  assert.equal(text, [title, recipientName + '，见字如晤：', message, companion, sender].join('\n\n'));
  assert.equal(renderResetGiftMail({title, message}).text, [title, message, companion, '—— Super Pinkie · 碧琪'].join('\n\n'));
  assert.doesNotMatch(renderResetGiftMail({title, message}).html, /见字如晤/);
  return t.test('buildMimeMessage: only referenced images, correct types and bytes', () => {
    const build = mail => buildMimeMessage({from: config.account, to: 'ann@pinkie.test', ...mail});
    const mime = build({subject, text, html});
    assert.match(mime, /multipart\/related/);
    assert.match(mime, /multipart\/alternative/);
    for (const [type, expected] of [['plain', text], ['html', html]]) {
      const part = mime.split(`Content-Type: text/${type}; charset=utf-8`)[1].split('\r\n\r\n')[1].split('\r\n--')[0];
      assert.equal(Buffer.from(part, 'base64').toString(), expected);
    }
    const images = mime.split(/\r\n--pinkie_rel_\w+\r\n/).slice(2);
    assert.equal(images.length, 3);
    for (const [id, file, type] of [['rule', 'rule.png', 'png'], ['gift-vignette', 'gift-vignette.jpg', 'jpeg'], ['gift-emblem', 'gift-emblem.png', 'png']]) {
      const part = images.find(image => image.includes(`Content-ID: <pinkie-${id}>`));
      assert.ok(part?.startsWith(`Content-Type: image/${type}; name="${file}"\r\n`), file);
      assert.ok(part.includes(`Content-Disposition: inline; filename="${file}"`));
      const bytes = Buffer.from(part.split('\r\n\r\n')[1].split('\r\n--')[0], 'base64');
      assert.deepEqual(bytes, readFileSync(new URL(`../../services/control-center/public/assets/mail-${file}`, import.meta.url)));
    }
    const ordinary = build(renderPinkieMail({kind: 'test'}));
    assert.match(ordinary, /Content-ID: <pinkie-seal>/);
    assert.doesNotMatch(ordinary, /Content-ID: <pinkie-gift-/);
    assert.doesNotMatch(build(renderResetGiftMail({...gift, assetBaseUrl: 'assets/'})), /multipart\/related|Content-ID:/);
  });
}

export async function testGiftMailPreview(t, rig) {
  const send = t.mock.fn(), loadUpstream = t.mock.fn(() => config);
  const r = await rig(t, {sendGiftMail: send, sendMail: send, mailBridge: {loadUpstream}});
  const draft = {...gift, title: '<script>x</script>', message: '来信\r\n<img onerror="x">', sender: '<i>琪</i>', recipientName: "安'&<b>"};
  const preview = (extra, headers) => r.call('POST', 'reset-gifts/preview-mail',
    {...draft, sendEmail: true, assetBaseUrl: 'https://invalid.test/', ...extra}, headers);
  assert.equal((await preview()).status, 401);
  await r.enter();
  const changes = () => r.db.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  const members = t.mock.method(r.relay, 'members');
  const prepare = t.mock.method(r.links, 'prepare'), exec = t.mock.method(r.links, 'exec');
  assert.equal((await preview({}, {'X-Pinkie-Console': ''})).status, 403);
  assert.equal((await preview({message: '啊'.repeat(601)})).status, 400);
  const {body, status} = await preview();
  assert.equal(status, 200);
  assert.deepEqual(body, {html: renderResetGiftMail({...draft, assetBaseUrl: 'assets/'}).html});
  assert.doesNotMatch(body.html, /cid:|invalid\.test|<script|<img onerror|<i>琪|<b>/);
  assert.match(body.html, /安&#39;&amp;&lt;b&gt;，见字如晤：/);
  for (const file of ['gift-vignette.jpg', 'gift-emblem.png', 'rule.png']) assert.ok(body.html.includes(`src="assets/mail-${file}"`));
  assert.equal(changes(), before, 'no console writes, including audit entries');
  for (const fn of [members, prepare, exec, send, loadUpstream]) assert.equal(fn.mock.callCount(), 0);
}

export async function testGiftMailOff(t, rig) {
  const sent = [];
  const r = await rig(t, {sendGiftMail: async mail => sent.push(mail)});
  await r.enter();
  r.users[1].email = 'ann@pinkie.test';
  for (const extra of [{}, {sendEmail: false}, {sendEmail: 'true'}]) {
    const result = await r.call('POST', url, {...gift, ...extra});
    assert.equal(result.status, 200);
    assert.equal(result.body.sentCount, 1);
    assert.deepEqual(result.body.mail, {enabled: false, sent: 0, skipped: 0, failed: 0});
  }
  assert.equal(sent.length, 0);
  r.links.exec("UPDATE reset_gifts SET note = '旧版备注' WHERE rowid = 1");
  const history = (await r.call('GET', url)).body;
  assert.deepEqual(history.map(row => row.mail), [null, null, null]);
  assert.equal(history.at(-1).target, '旧版备注');
}

export async function testGiftMailBatch(t, rig) {
  const attempts = [];
  const r = await rig(t, {sendGiftMail: async mail => {
    attempts.push({mail, inTransaction: r.links.isTransaction, cards: r.links.prepare('SELECT count(*) AS n FROM reset_gifts').get().n});
    if (mail.to === 'fail@pinkie.test') throw new Error('mail-pass for fail@pinkie.test');
  }});
  await r.enter();
  const ann = r.users[1];
  ann.email = '  fail@pinkie.test ';
  r.users.push({...ann, id: 3, email: ''}, {...ann, id: 4, email: 'bad@address'},
    {...ann, id: 5, display_name: '小雪', email: ' snow@pinkie.test '},
    {...ann, id: 6, status: 2, email: 'disabled@pinkie.test'}, {...ann, id: 7, email: 'outside@pinkie.test'});
  const result = await r.call('POST', url, {...gift, scope: 'users', userIds: [2, 3, 4, 5, 5, 6], sendEmail: true});
  const mail = {enabled: true, sent: 1, skipped: 2, failed: 1};
  assert.equal(result.status, 200);
  assert.deepEqual([result.body.sentCount, result.body.skippedCount, result.body.mail], [4, 1, mail]);
  assert.deepEqual(attempts.map(a => [a.mail.to, a.mail.recipientName, a.inTransaction, a.cards]), [
    ['fail@pinkie.test', '安安', false, 4], ['snow@pinkie.test', '小雪', false, 4],
  ]);
  assert.equal(attempts[0].mail.config.host, 'mock');
  const cards = r.links.prepare('SELECT user_id, note FROM reset_gifts WHERE batch_id = ? ORDER BY user_id').all(result.body.batchId);
  assert.deepEqual(cards.map(card => card.user_id), [2, 3, 4, 5]);
  for (const card of cards) assert.deepEqual(JSON.parse(card.note).mail, mail);
  const [row] = (await r.call('GET', url)).body;
  assert.deepEqual([row.scope, row.target, row.remainingCount, row.mail], ['users', '指定会员（5 人）', 4, mail]);
  const acts = (await r.call('GET', 'logs?kind=admin')).body.items.map(x => x.what).join(' ');
  assert.match(acts, /邮件已发 1，跳过 2，失败 1/);
  assert.match(JSON.stringify(r.logged), /reset-gift mail failed:/);
  assert.doesNotMatch(JSON.stringify([cards, row, acts, r.logged]), /mail-pass|@pinkie\.test/);
}

export async function testGiftNoMail(t, rig) {
  const bridges = [{loadUpstream: () => null}, {loadUpstream: () => ({...config, password: ''})},
    {loadUpstream: async () => { throw new Error('mail-pass'); }}];
  for (const options of [{}, ...bridges.map(mailBridge => ({mailBridge, sendGiftMail: async () => {}}))]) {
    const r = await rig(t, options);
    await r.enter();
    const result = await r.call('POST', url, {...gift, sendEmail: true});
    assert.equal(result.status, 409);
    assert.equal(result.body.error.code, 'NO_MAIL');
    assert.equal(result.body.error.message, '先在注册页填好发信设置，才能同时发送邮箱贺卡。');
    assert.equal(r.links.prepare('SELECT count(*) AS n FROM reset_gifts').get().n, 0);
    assert.doesNotMatch(JSON.stringify(r.logged), /mail-pass/);
  }
}

export async function testGiftMailBridge(t, rig) {
  const sent = [];
  const mailBridge = {loadUpstream: () => config};
  const r = await rig(t, {mailBridge, sendGiftMail: mail => sendResetGiftMail({...mail, sendImpl: async item => sent.push(item)})});
  await r.enter();
  const to = 'ann@pinkie.test';
  r.users[1].email = to;
  const result = await r.call('POST', url, {...gift, sendEmail: true});
  assert.deepEqual(result.body.mail, {enabled: true, sent: 1, skipped: 0, failed: 0});
  assert.deepEqual(sent, [{...config, from: config.account, to, ...renderResetGiftMail({...gift, recipientName: '安安'})}]);
  assert.match(sent[0].text, /—— 小碧琪$/);
  const empty = await r.call('POST', url, {...gift, scope: 'users', userIds: [999], sendEmail: true});
  assert.deepEqual(empty.body.mail, {enabled: true, sent: 0, skipped: 0, failed: 0});
  assert.equal(sent.length, 1);
  assert.equal((await r.call('GET', url)).body.length, 1);
}
