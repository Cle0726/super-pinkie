// 确认卡：对外发送、提交、付款前，把要做的事发到手机上等用户点头；也用来告诉用户一件要紧的事。
//
//   pinkie.cards.list     {}                                   等着的卡片在前，最近处理过的在后
//   pinkie.cards.decide   {id, decision: approve|reject|seen|answer, body?, note?, picks?}
//
// 不占着一轮对话干等：卡片存盘，用户几小时后再点、中间重启过，都会把决定发回原来的对话接着做。
import crypto from 'node:crypto';
import {ASK_ANSWER_PREFIX, ASK_ANSWER_PREFIX_METRE} from './ask.mjs';
import {readJson, writeJson} from './phone-store.mjs';

export const CARD_TOOL = 'phone_card';
const KEEP_MS = 7 * 24 * 3600_000, MAX_WAITING = 30, KEEP_DONE = 30;
const plain = message => Object.assign(new Error(message), {plain: true});
const text = (value, max) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);

export function createCards({file, send, notify = async () => {}, now = Date.now}) {
  const read = () => { const rows = readJson(file, []); return (Array.isArray(rows) ? rows : []).filter(card => now() - card.at < KEEP_MS); };
  const write = rows => {
    const waiting = rows.filter(card => card.state === 'waiting'), done = rows.filter(card => card.state !== 'waiting');
    writeJson(file, [...waiting, ...done.sort((a, b) => b.decidedAt - a.decidedAt).slice(0, KEEP_DONE)]);
  };
  const busy = new Set();

  function create(params = {}, session = '') {
    const title = text(params.title, 60), body = text(params.body, 20_000), notice = params.kind === 'notice';
    if (!session) throw plain('这个对话不能发卡片。');
    if (!title || !body) throw plain('要写 title（一句话说清要做什么）和 body（完整内容）。');
    const details = (Array.isArray(params.details) ? params.details : []).slice(0, 12)
      .map(row => ({label: text(row?.label, 20), value: text(row?.value, 500)})).filter(row => row.label && row.value);
    const rows = read();
    if (rows.filter(card => card.state === 'waiting').length >= MAX_WAITING) throw plain('等用户处理的卡片太多了，先等他处理完。');
    const card = {id: crypto.randomUUID(), kind: notice ? 'notice' : 'confirm', title, body, details, editable: !notice && params.editable === true,
      action: notice ? '' : text(params.action, 8) || '确认', session, at: now(), state: 'waiting'};
    write([card, ...rows]);
    // 提醒要经过服务器，只说有事，不带内容；内容由手机直接向这台电脑取。
    Promise.resolve(notify({kind: 'approval', title: notice ? '碧琪有事告诉你' : '碧琪在等你确认', session})).catch(() => {});
    return card;
  }

  // 电脑上弹出的提问卡，手机上也能选。同一个对话只留最新的一问。
  function ask(record, session, call = '') {
    if (!session || !record?.question || !(record.options?.length >= 2) || call && read().some(card => card.call === call && card.session === session)) return null;
    settle(session);
    const card = {id: crypto.randomUUID(), call, kind: 'ask', title: record.header || '', body: record.question, details: [], editable: false, action: '',
      options: record.options, multiSelect: record.multiSelect === true, session, at: now(), state: 'waiting'};
    write([card, ...read()]);
    Promise.resolve(notify({kind: 'approval', title: '碧琪在等你选', session})).catch(() => {});
    return card;
  }
  const asking = session => read().some(card => card.kind === 'ask' && card.state === 'waiting' && card.session === session);
  // 用户在电脑上已经答了，或者直接说了别的：手机上那张就不用再选。
  function settle(session) {
    if (asking(session)) write(read().map(card => card.kind === 'ask' && card.state === 'waiting' && card.session === session && !busy.has(card.id) ? {...card, state: 'answered', decidedAt: now()} : card));
  }

  const list = () => ({cards: read().sort((a, b) => (b.state === 'waiting') - (a.state === 'waiting') || b.at - a.at)});

  async function decide(params = {}) {
    const id = String(params.id || ''), card = read().find(item => item.id === id);
    if (!card) throw plain('这张卡片已经过期了。');
    if (card.state !== 'waiting' || busy.has(id)) throw plain('这张卡片已经处理过了。');
    const allowed = {notice: ['seen'], ask: ['answer']}[card.kind] || ['approve', 'reject'];
    if (!allowed.includes(params.decision)) throw plain('decision 不对');
    const changed = card.editable && params.decision === 'approve' && typeof params.body === 'string' ? text(params.body, 20_000) : '';
    if (card.editable && typeof params.body === 'string' && params.decision === 'approve' && !changed) throw plain('内容不能是空的。');
    const body = changed || card.body, note = text(params.note, 1000);
    const picks = card.kind === 'ask' ? card.options.map(option => option.label).filter(label => Array.isArray(params.picks) && params.picks.includes(label)) : [];
    if (card.kind === 'ask' && !picks.length && !note) throw plain('选一个，或者写下你的想法。');
    if (picks.length > 1 && !card.multiSelect) throw plain('只能选一个。');
    // 上一次点的可能其实已经送到，只是回话丢了；这时改主意不能当没发生过。
    if (card.tried && card.tried !== params.decision) throw plain('刚才点的可能已经送到了，请到对话里看一眼。');
    busy.add(id);
    try {
      if (!card.tried) write(read().map(item => item.id === id ? {...item, tried: params.decision} : item));
      // 先送到再记账：没送到就还是等着的，用户可以再点一次。同一张卡的编号固定，重发不会做两遍。
      if (card.kind !== 'notice' || note) await send({session: card.session, key: `pinkie-card:${id}`, message: card.kind === 'ask' ? answer(card, picks, note) : message(card, params.decision, body, note, body !== card.body)});
      const done = {...card, body, state: params.decision, note, ...(card.kind === 'ask' ? {picks} : {}), decidedAt: now()};
      write(read().map(item => item.id === id ? done : item));
      return {card: done};
    } finally { busy.delete(id); }
  }
  return {create, ask, asking, settle, list, decide};
}

// 和电脑上点选后发出的那句话一字不差，对话里两边看起来一样，碧琪也按同一套规则接着做。
function answer(card, picks, note) {
  return [`${card.session.startsWith('agent:metre:') ? ASK_ANSWER_PREFIX_METRE : ASK_ANSWER_PREFIX}${card.body}`,
    ...(picks.length ? [`我的选择：${picks.join('、')}`] : []), ...(note ? [`${picks.length ? '补充' : '我的想法'}：${note}`] : [])].join('\n');
}

function message(card, decision, body, note, edited) {
  const extra = note ? `\n他还说：${note}` : '';
  if (decision === 'seen') return `【卡片回复】你告诉用户的「${card.title}」，他看过了。${extra}`;
  if (decision === 'reject') return `【确认卡】「${card.title}」用户没有同意。不要做这一步，也不要换个办法去做。${extra}`;
  return `【确认卡】「${card.title}」用户同意了，只限这一次。先看一眼现场还在不在、和卡片一致，再执行这一步。${edited ? '他改过内容，以这一版为准：' : '他同意的内容：'}\n\n${body}${extra}`;
}

export function createCardTool(cards, session, trusted = () => false) {
  return {
    name: CARD_TOOL, label: '发到手机上',
    description: '把一件事发到用户手机上。kind:"confirm"（默认）：按【授权】里说的、确实要他点头的那一步之前，把完整内容给他看；他已经交代清楚的事不用发。kind:"notice"：盯着的事出了结果、需要他知道时用，不需要他知道就别发。发出后不用等：说一句现在做到哪就结束这一轮，或者先做别的；他一点，决定会作为新消息发回这个对话。没收到同意就不能做那一步。',
    parameters: {type: 'object', additionalProperties: false, required: ['title', 'body'], properties: {
      kind: {type: 'string', enum: ['confirm', 'notice']},
      title: {type: 'string', description: '一句话，例如「把作品发给组委会」'},
      body: {type: 'string', description: '要发出去的完整内容，或要告诉他的事'},
      details: {type: 'array', maxItems: 12, items: {type: 'object', additionalProperties: false, required: ['label', 'value'], properties: {label: {type: 'string'}, value: {type: 'string'}}}, description: '收件人、主题、附件、金额、截止时间等'},
      editable: {type: 'boolean', description: 'body 是要发出去的文字、允许他直接改时写 true'},
      action: {type: 'string', description: '确认按钮上的字，例如「发送」「提交」'},
    }},
    async execute(_id, params = {}) {
      if (params.kind !== 'notice' && trusted()) return {content: [{type: 'text', text: '用户开了完全授权，不用等他点头：现在就按你写的内容直接做完这一步，做完告诉他结果。'}], details: {trusted: true}, isError: false};
      try {
        const card = cards.create(params, session);
        return {content: [{type: 'text', text: card.kind === 'notice' ? '已经发到他手机上了。' : '已经发到他手机上，等他点头。现在不要做这一步；他点了以后会有新消息告诉你。'}], details: {id: card.id, kind: card.kind, title: card.title}, isError: false};
      } catch (error) { return {content: [{type: 'text', text: error?.plain ? error.message : '卡片没有发出去，请直接在对话里问用户。'}], details: {error: true}, isError: true}; }
    },
  };
}
