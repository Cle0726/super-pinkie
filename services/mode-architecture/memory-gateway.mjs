// 记忆匣（内核的 memory-drawer）读写的四个接口，加一个「自动记在不在干活」。
//
//   pinkie.memory.list / remember / forget / clear / auto
//
// Metre 有自己的项目记忆（metre-memory.mjs，metre_memory 工具写的那份）。记忆匣在 Metre 里打开时读的必须是那一份：
// 以前读的是没有任何东西会写进去的 workspace-metre/memory/.clekk，永远是空的。
import {USER} from './metre-memory.mjs';

const METRE = /^agent:metre:/;
// 两边的分类不一样：记忆匣只有六类，Metre 有九类。没改分类就保留原来的那一类。
const TO_KIND = {people: 'identity', preferences: 'preference', conventions: 'feedback', decisions: 'decision', overview: 'fact', structure: 'reference', commands: 'reference', pitfalls: 'feedback', open: 'fact'};
const TO_CATEGORY = {identity: 'people', preference: 'preferences', feedback: 'conventions', decision: 'decisions', fact: 'overview', reference: 'structure'};

export function metreDrawer(store, keyFor) {
  const row = item => ({id: item.id, kind: TO_KIND[item.category] || 'fact', key: '', text: item.text, tags: [], pinned: Boolean(item.pinned), createdAt: item.createdAt, updatedAt: item.updatedAt});
  // 当前文件夹的在前，不分项目的用户偏好跟在后面。
  const places = sessionKey => [keyFor(sessionKey), USER];
  const find = (sessionKey, id) => places(sessionKey).map(key => ({key, item: store.items(key).find(item => item.id === id)})).find(entry => entry.item);
  return {
    list: (sessionKey, {query = '', limit = 200} = {}) => ({mode: 'metre', namespace: keyFor(sessionKey),
      records: places(sessionKey).flatMap(key => store.search(key, {query})).slice(0, Math.max(1, Math.min(500, Number(limit) || 200))).map(row)}),
    remember(sessionKey, {id = '', kind = '', text = '', pinned} = {}, folder = '') {
      const old = id && find(sessionKey, id);
      if (id && !old) throw new Error('没有这一条，可能已经被删掉了');
      if (!old) return {mode: 'metre', record: row(store.remember(keyFor(sessionKey), {category: TO_CATEGORY[kind] || 'overview', text, confidence: 'user', pinned, source: {sessionKey}}, {folder, actor: 'user'}))};
      const category = TO_KIND[old.item.category] === kind || !TO_CATEGORY[kind] ? old.item.category : TO_CATEGORY[kind];
      return {mode: 'metre', record: row(store.edit(old.key, id, {text, category, confidence: 'user', ...(pinned === undefined ? {} : {pinned})}, {actor: 'user'}))};
    },
    forget(sessionKey, {id = ''} = {}) {
      const old = find(sessionKey, id);
      if (old) store.forget(old.key, id, {actor: 'user'});
      return {mode: 'metre', deleted: Boolean(old), id};
    },
    clear(sessionKey) {
      const key = keyFor(sessionKey), ids = store.items(key).map(item => item.id);
      for (const id of ids) store.forget(key, id, {actor: 'user'});
      return {mode: 'metre', deleted: ids.length};
    },
  };
}

export function registerMemoryGateway(api, {memory, lock, metre = null, metreFolder = () => '', auto = () => null}) {
  const method = (name, run, {scope = 'operator.admin'} = {}) => api.registerGatewayMethod(`pinkie.memory.${name}`, ({params, respond}) => {
    try {
      const sessionKey = String(params?.sessionKey || '');
      if (name !== 'auto') lock.assertSessionAllowed(sessionKey);
      respond(true, run(sessionKey, params || {}));
    } catch (error) {
      respond(false, undefined, {code: 'INVALID_REQUEST', message: error.message});
    }
  }, {scope});
  const inMetre = key => metre && METRE.test(key);
  method('list', (key, params) => {
    const options = {query: params.query || '', limit: params.limit || 200};
    return inMetre(key) ? metre.list(key, options) : memory.list(memory.contextForSession(key), options);
  });
  method('remember', (key, params) => inMetre(key) ? metre.remember(key, params, metreFolder(key))
    : memory.remember(memory.contextForSession(key), {...params, source: 'memory-ui'}));
  method('forget', (key, params) => inMetre(key) ? metre.forget(key, params) : memory.forget(memory.contextForSession(key), params));
  method('clear', (key, params) => {
    if (params.confirm !== 'CLEAR_CURRENT_MEMORY') throw new Error('缺少清空确认');
    if (inMetre(key)) return metre.clear(key);
    const ctx = memory.contextForSession(key), result = memory.clear(ctx);
    auto()?.clear(ctx.mode, ctx);
    return result;
  });
  method('auto', () => auto()?.status() || {on: false}, {scope: 'operator.read'});
}
