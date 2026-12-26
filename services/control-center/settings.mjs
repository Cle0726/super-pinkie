// 能调的参数：每一项有现在的值、允许的范围、默认值；保存后回读一遍，读到的和写的一样才算生效。
// 值各有归属：中转站（new-api 选项和套餐）、平台内核（CLIProxyAPI 管理接口）、中控台自己、连接服务（和它共用一个库）。
import {PLANS, readShared, writeShared} from '../cloud-link/membership.mjs';
import {HttpError, bad} from './relay.mjs';

const TIERS = PLANS.map(plan => plan.id);
const STRATEGIES = [['round-robin', '轮流'], ['fill-first', '用完一个再换']];
const bool = (id, label, def, more) => ({id, label, type: 'bool', def, ...more});
const int = (id, label, min, max, def, more) => ({id, label, type: 'int', min, max, def, ...more});

// opt = 中转站选项名；core = 内核管理接口路径；kv = 中控台自己存；shared = 和连接服务共用。
const GROUPS = [
  {id: 'limit', name: '限流', items: [
    bool('limit.on', '开启限流', false, {opt: 'ModelRequestRateLimitEnabled'}),
    int('limit.minutes', '按多少分钟算', 1, 1440, 1, {opt: 'ModelRequestRateLimitDurationMinutes', unit: '分钟'}),
    int('limit.total', '最多请求（含失败，0 不限）', 0, 100000, 0, {opt: 'ModelRequestRateLimitCount', unit: '次'}),
    int('limit.success', '最多成功请求', 1, 100000, 1000, {opt: 'ModelRequestRateLimitSuccessCount', unit: '次'}),
    ...PLANS.flatMap(plan => [['total', 0, '请求', 0], ['success', 1, '成功', 1]].map(([kind, at, word, min]) =>
      int(`limit.${plan.id}.${kind}`, `${plan.name === '免费' ? '免费档' : plan.name}最多${word}`, min, 100000, null, {tier: plan.id, at, unit: '次', nullable: true}))),
  ]},
  {id: 'retry', name: '重试和停线', items: [
    int('retry.times', '失败换线路重试', 0, 20, 0, {opt: 'RetryTimes', unit: '次'}),
    bool('retry.disable', '线路出错自动停用', false, {opt: 'AutomaticDisableChannelEnabled'}),
    {id: 'retry.codes', label: '哪些状态码算出错', type: 'text', def: '401', opt: 'AutomaticDisableStatusCodes', max: 100, pattern: /^\d{3}(-\d{3})?(,\s*\d{3}(-\d{3})?)*$/},
    {id: 'retry.slow', label: '测试超过多少秒算出错', type: 'num', min: 1, max: 600, def: 5, opt: 'ChannelDisableThreshold', unit: '秒'},
    bool('retry.enable', '恢复后自动启用', false, {opt: 'AutomaticEnableChannelEnabled'}),
    bool('retry.test', '定时自动测试线路', false, {opt: 'monitor_setting.auto_test_channel_enabled'}),
    int('retry.every', '多久测一次', 1, 1440, 10, {opt: 'monitor_setting.auto_test_channel_minutes', unit: '分钟'}),
    bool('retry.sticky', '同一对话固定走一条线路', true, {opt: 'channel_affinity_setting.enabled'}),
    int('retry.stickyFor', '固定多久', 60, 86400, 3600, {opt: 'channel_affinity_setting.default_ttl_seconds', unit: '秒'}),
  ]},
  {id: 'rotate', name: '账号轮转', items: [
    {id: 'rotate.strategy', label: '多个账号怎么用', type: 'choice', choices: STRATEGIES, def: 'round-robin', core: 'routing/strategy', key: 'strategy'},
    int('rotate.retry', '同一请求换账号重试', 0, 10, 3, {core: 'request-retry', unit: '次'}),
    int('rotate.accounts', '一次最多试几个账号（0 不限）', 0, 100, 0, {core: 'max-retry-credentials', unit: '个'}),
    int('rotate.wait', '冷却中最多等多久', 0, 3600, 30, {core: 'max-retry-interval', unit: '秒'}),
    bool('rotate.project', '额度用完换项目', true, {core: 'quota-exceeded/switch-project', key: 'switch-project'}),
    bool('rotate.preview', '额度用完换预览模型', true, {core: 'quota-exceeded/switch-preview-model', key: 'switch-preview-model'}),
  ]},
  {id: 'codes', name: '发码默认值', items: [
    {id: 'code.plan', label: '兑换码默认档位', type: 'choice', choices: PLANS.slice(1).map(plan => [plan.id, plan.name]), def: 'plus', kv: true},
    int('code.count', '兑换码默认张数', 1, 200, 1, {kv: true, unit: '张'}),
    int('invite.room', '邀请码默认可用人数', 1, 1000, 1, {kv: true, unit: '人'}),
  ]},
  {id: 'member', name: '会员', items: [
    bool('free.auto', '新账号自动开免费档', true, {shared: true}),
    int('alert.percent', '用量提醒线', 50, 99, 80, {kv: true, unit: '%'}),
  ]},
];
const ITEMS = new Map(GROUPS.flatMap(group => group.items.map(item => [item.id, item])));
const coreKey = item => item.key ?? item.core;

const down = error => (error instanceof HttpError ? error.message : '没有回应。');

const PENDING = '连接服务更新后才起作用';

export function createSettings({relay, core = null, db, links, linkReady = async () => true}) {
  db.exec('CREATE TABLE IF NOT EXISTS kv (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const get = (name, fallback) => { const row = db.prepare('SELECT value FROM kv WHERE name = ?').get(name); try { return row ? JSON.parse(row.value) : fallback; } catch { return fallback; } };
  const set = (name, value) => { if (value === undefined || value === null) db.prepare('DELETE FROM kv WHERE name = ?').run(name); else db.prepare('INSERT OR REPLACE INTO kv (name, value) VALUES (?, ?)').run(name, JSON.stringify(value)); };

  const parseJson = (text, fallback) => { try { const out = JSON.parse(text || ''); return out && typeof out === 'object' ? out : fallback; } catch { return fallback; } };
  const tierLimits = options => parseJson(options.get('ModelRequestRateLimitGroup'), {});

  function fromOption(item, raw) {
    if (raw === undefined) return item.def;
    if (item.type === 'bool') return raw === 'true';
    if (item.type === 'int' || item.type === 'num') return Number(raw);
    return raw;
  }

  async function sources(wanted = ITEMS.values()) {
    const list = [...wanted], out = {options: null, optionsError: '', core: new Map(), coreError: ''};
    if (list.some(item => item.opt || item.tier)) try { out.options = await relay.options(); } catch (error) { out.optionsError = down(error); }
    const routes = [...new Set(list.map(item => item.core).filter(Boolean))];
    if (routes.length) {
      if (!core) out.coreError = '平台内核的管理接口没有打开。';
      else await Promise.all(routes.map(async route => { try { out.core.set(route, await core('GET', route)); } catch (error) { out.coreError = down(error); } }));
    }
    return out;
  }
  function valueOf(item, from) {
    if (item.opt) return from.options ? fromOption(item, from.options.get(item.opt)) : undefined;
    if (item.tier) return from.options ? tierLimits(from.options)[item.tier]?.[item.at] ?? null : undefined;
    if (item.core) return from.core.has(item.core) ? from.core.get(item.core)?.[coreKey(item)] ?? item.def : undefined;
    if (item.shared) return readShared(links, item.id, item.def);
    return get(item.id, item.def);
  }
  const shown = (item, value) => ({id: item.id, label: item.label, type: item.type, value: value ?? null, def: item.def,
    ...(item.min !== undefined ? {min: item.min} : {}), ...(item.max !== undefined ? {max: item.max} : {}), ...(item.unit ? {unit: item.unit} : {}), ...(item.choices ? {choices: item.choices} : {}), ...(item.nullable ? {nullable: true, tier: item.tier} : {})});

  // 和连接服务共用的那几项，连接服务没更新时存了也不起作用，要照实说。
  const pending = async () => (await linkReady().catch(() => false) ? '' : PENDING);
  const marked = async item => (ITEMS.get(item.id).shared ? {...item, pending: await pending()} : item);
  async function read() {
    const from = await sources();
    return {groups: await Promise.all(GROUPS.map(async group => {
      const error = group.items.some(item => item.core) ? from.coreError : group.items.some(item => item.opt || item.tier) ? from.optionsError : '';
      const items = group.items.map(item => shown(item, valueOf(item, from))).filter(item => !error || item.value !== null);
      return {id: group.id, name: group.name, error, items: await Promise.all(items.map(marked))};
    }))};
  }
  const valueById = id => valueOf(ITEMS.get(id), {options: null, core: new Map()});

  function check(item, value) {
    if (value === null && item.nullable) return null;
    if (item.type === 'bool') { if (typeof value !== 'boolean') throw bad(`${item.label}只能开或关。`); return value; }
    if (item.type === 'choice') { if (!item.choices.some(([id]) => id === value)) throw bad(`${item.label}没有这个选项。`); return value; }
    if (item.type === 'text') { const text = typeof value === 'string' ? value.trim() : ''; if (!text || text.length > item.max || (item.pattern && !item.pattern.test(text))) throw bad(`${item.label}格式不对。`); return text; }
    if (typeof value !== 'number' || !Number.isFinite(value) || (item.type === 'int' && !Number.isInteger(value)) || value < item.min || value > item.max) throw bad(`${item.label}要在 ${item.min} 到 ${item.max} 之间。`);
    return value;
  }

  async function write(id, input) {
    const item = ITEMS.get(String(id));
    if (!item) throw new HttpError(404, 'NOT_FOUND', '没有这个设置。');
    const value = check(item, input);
    if (item.opt) await relay.setOptions([[item.opt, String(value)]]);
    else if (item.tier) {
      const options = await relay.options(), table = tierLimits(options);
      if (value === null) delete table[item.tier];
      else {
        // 分档限流要成对给：没设过的另一半用全局值。
        const pair = table[item.tier] ?? [Number(options.get('ModelRequestRateLimitCount') ?? 0), Number(options.get('ModelRequestRateLimitSuccessCount') ?? 1000)];
        pair[item.at] = value;
        table[item.tier] = pair;
      }
      await relay.setOptions([['ModelRequestRateLimitGroup', JSON.stringify(table)]]);
    } else if (item.core) {
      if (!core) throw new HttpError(503, 'CORE_OFF', '平台内核的管理接口没有打开。');
      await core('PUT', item.core, {value});
    } else if (item.shared) writeShared(links, item.id, value);
    else set(item.id, value);
    const from = await sources([item]), after = valueOf(item, from);
    if (after === undefined || JSON.stringify(after) !== JSON.stringify(value)) throw new HttpError(502, 'NOT_APPLIED', `没有生效${from.optionsError || from.coreError ? `：${from.optionsError || from.coreError}` : '。'}`);
    return marked(shown(item, after));
  }

  // ── 会员档位 ──
  const tierModels = () => readShared(links, 'tier.models', {});
  async function tiers() {
    const [{weekly}, channels, members, waiting] = await Promise.all([relay.plans(), relay.channels(), relay.members(), pending()]), custom = tierModels(), free = weekly[TIERS[0]];
    return PLANS.map(plan => {
      const mine = members.filter(member => member.enabled && member.plan === plan.id);
      return {id: plan.id, name: plan.name, weekly: weekly[plan.id], defaultWeekly: plan.weekly, times: free > 0 ? Math.max(1, Math.round(weekly[plan.id] / free)) : plan.times,
        models: custom[plan.id] ?? plan.models, defaultModels: plan.models, pending: waiting,
        lineModels: [...new Set(channels.filter(channel => channel.enabled && channel.plans.includes(plan.id)).flatMap(channel => channel.models))].sort(),
        members: mine.length, stale: mine.filter(member => member.weekly !== weekly[plan.id]).length, staleTimed: mine.filter(member => member.weekly !== weekly[plan.id] && member.expiresAt !== null).length};
    });
  }
  const tier = async id => (await tiers()).find(item => item.id === id);
  const planOf = id => { const plan = PLANS.find(item => item.id === id); if (!plan) throw bad('档位不对。'); return plan; };
  async function setTier(id, {weekly, models}) {
    const plan = planOf(id);
    if (weekly === undefined && models === undefined) throw bad('没有要改的内容。');
    if (weekly !== undefined) {
      const value = weekly === null ? plan.weekly : weekly;
      if (typeof value !== 'number' || !(value >= 0.01 && value <= 10000)) throw bad('周额度要在 $0.01 到 $10000 之间。');
      await relay.setWeekly(id, Math.round(value * 100) / 100);
    }
    if (models !== undefined) {
      const custom = tierModels();
      if (models === null) delete custom[id];
      else {
        const list = Array.isArray(models) ? [...new Set(models.map(name => (typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '')).filter(Boolean))] : [];
        if (!list.length || list.length > 40 || list.some(name => name.length > 60)) throw bad('至少写一个模型，每个不超过 60 个字。');
        custom[id] = list;
      }
      writeShared(links, 'tier.models', custom);
    }
    const after = await tier(id);
    if (weekly !== undefined && after.weekly !== Math.round((weekly ?? plan.weekly) * 100) / 100) throw new HttpError(502, 'NOT_APPLIED', '没有生效。');
    return after;
  }
  // 让长期和免费会员马上换成新额度：重开一期（本周已用清零）。按月的会员不动，免得把到期日改了。
  async function applyTier(id) {
    planOf(id);
    const [{weekly}, members] = await Promise.all([relay.plans(), relay.members()]);
    const due = members.filter(member => member.enabled && member.plan === id && member.weekly !== weekly[id]);
    let done = 0;
    for (const member of due.filter(item => item.expiresAt === null)) { await relay.setPlan(member.id, id, true, {renew: true}); done++; }
    return {done, skipped: due.length - done};
  }

  // ── 价格 ──
  // 中转站倍率 1 = 每百万输入 $2；输出价 = 输入价 × 补全倍率。
  const money = value => Math.round(value * 1e6) / 1e6;
  async function priceTable() {
    const options = await relay.options(), read = key => parseJson(options.get(key), {});
    return {ratio: read('ModelRatio'), completion: read('CompletionRatio'), meta: read('CompletionRatioMeta'), mode: read('billing_setting.billing_mode'), fixed: read('ModelPrice')};
  }
  function priceOf(model, table, plans) {
    const tiered = table.mode[model] === 'tiered_expr', fixed = !tiered && table.fixed[model] !== undefined, ratio = table.ratio[model];
    const locked = table.meta[model]?.locked === true, multiple = locked ? table.meta[model].ratio : table.completion[model] ?? table.meta[model]?.ratio ?? 1;
    const mode = tiered ? 'tiered' : fixed ? 'fixed' : ratio === undefined ? 'unpriced' : 'ratio';
    return {model, plans, mode, input: mode === 'ratio' ? money(ratio * 2) : null, output: mode === 'ratio' ? money(ratio * 2 * multiple) : null, lockedOutput: locked, edited: get(`price.${model}`) !== undefined};
  }
  async function lineModels() {
    const channels = await relay.channels(), used = new Map();
    for (const channel of channels) if (channel.enabled) for (const model of channel.models) used.set(model, new Set([...(used.get(model) ?? []), ...channel.plans]));
    return used;
  }
  async function prices() {
    const [table, used] = await Promise.all([priceTable(), lineModels()]);
    return [...used].map(([model, plans]) => priceOf(model, table, TIERS.filter(id => plans.has(id))))
      .sort((a, b) => (b.plans.length > 0) - (a.plans.length > 0) || a.model.localeCompare(b.model));
  }
  async function setPrice({model, input, output, restore}) {
    const [table, used] = await Promise.all([priceTable(), lineModels()]);
    if (!used.has(model)) throw new HttpError(404, 'NOT_FOUND', '线路上没有这个模型。');
    const before = priceOf(model, table, []);
    if (before.mode === 'tiered' || before.mode === 'fixed') throw new HttpError(409, 'FIXED_PRICE', '这个模型按分时价或按次计价，这里改不了。');
    const ratio = {...table.ratio}, completion = {...table.completion};
    const put = (map, value) => { if (value === null || value === undefined) delete map[model]; else map[model] = value; };
    if (restore) {
      const first = get(`price.${model}`);
      if (!first) return before;
      put(ratio, first.ratio); put(completion, first.completion);
    } else {
      if (typeof input !== 'number' || !(input > 0 && input <= 1000)) throw bad('输入价要大于 0、不超过 $1000。');
      if (typeof output !== 'number' || !(output >= 0 && output <= 10000)) throw bad('输出价要在 $0 到 $10000 之间。');
      if (before.lockedOutput && Math.abs(output - input * table.meta[model].ratio) > 1e-6) throw bad(`这个模型的输出价固定是输入价的 ${table.meta[model].ratio} 倍。`);
      if (get(`price.${model}`) === undefined) set(`price.${model}`, {ratio: table.ratio[model] ?? null, completion: table.completion[model] ?? null});
      ratio[model] = money(input / 2);
      if (!before.lockedOutput) completion[model] = money(output / input);
    }
    await relay.setOptions([['ModelRatio', JSON.stringify(ratio)], ['CompletionRatio', JSON.stringify(completion)]]);
    if (restore) set(`price.${model}`, null);
    const after = priceOf(model, await priceTable(), TIERS.filter(id => used.get(model).has(id)));
    if (!restore && (Math.abs(after.input - input) > 1e-5 || Math.abs(after.output - output) > 1e-4)) throw new HttpError(502, 'NOT_APPLIED', '没有生效。');
    return after;
  }

  // ── 预设提示词（全局 + 按单个模型 + 按渠道/线路）──
  const saved = () => get('prompt', {enabled: false, text: ''});
  const override = id => get(`line.prompt.${id}`, null);
  const cleanPromptText = value => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '');
  const savedModelPrompts = () => {
    const raw = get('model.prompts', {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  };
  const channelCategoryOf = raw => {
    const n = String(raw.name || '');
    const b = String(raw.base_url || '');
    if (/dot/i.test(n) || /\/dot\b/i.test(b)) return 'ChatGPT · Dot';
    if (/gpt/i.test(n)) return 'GPT';
    if (/workbuddy/i.test(n) || /:8788\b/.test(b)) return 'WorkBuddy';
    if (/antigravity/i.test(n)) return 'Antigravity';
    if (/flow/i.test(n) || /\/flow\b/i.test(b)) return 'Google Flow';
    if (/豆包|doubao/i.test(n) || /\/doubao\b/i.test(b)) return '豆包';
    if (/grok/i.test(n)) return 'Grok';
    if (/muse/i.test(n) || /\/muse\b/i.test(b)) return 'Muse';
    if (/cue/i.test(n) || /\/cue\b/i.test(b)) return 'Cue';
    if (/hark/i.test(n) || /\/hark\b/i.test(b)) return 'Hark';
    if (/千问|qwen/i.test(n) || /:8686\b/.test(b)) return '千问办公';
    if (/codebuddy/i.test(n)) return 'CodeBuddy';
    if (/kiro/i.test(n)) return 'Kiro';
    if (/qoder/i.test(n) || /:8320\b/.test(b)) return 'Qoder';
    if (/免费|聚合|:8322/.test(n + b)) return '免费聚合';
    if (/aws/i.test(n) || /:18765\b/.test(b)) return 'AWS';
    if (/(?:^|-)free(?:-|$)|^zai-|TokenHub|讯飞|100milion|Malibu/i.test(n)) return '第三方免费站';
    return '其他渠道';
  };
  // 一条线路最后带什么提示词：单独写的优先，其次是给会员线路的总提示词。
  const wanted = (channel, plans) => override(channel.id) ?? (saved().enabled && plans.length ? saved().text : '');
  const plansOf = raw => String(raw.group || '').split(',').map(group => group.trim()).filter(group => TIERS.includes(group));
  function parseSetting(raw) { return parseJson(raw.setting, {}).system_prompt || ''; }
  // 只动我们写过的（或管理员明确屏蔽全局的）：别人在中转站后台手写的提示词留着。
  async function syncPrompt(raw) {
    const own = override(raw.id);
    const text = wanted(raw, plansOf(raw)), has = parseSetting(raw), mine = get(`line.applied.${raw.id}`, null);
    if (text === has) return true;
    if (!text && own !== '' && (mine === null || mine !== has)) return true;
    await relay.setChannel(raw.id, {prompt: text});
    set(`line.applied.${raw.id}`, text || null);
    return true;
  }
  async function syncAll(only) {
    const rows = await relay.rawChannels(), failed = [];
    for (const raw of rows.filter(row => only === undefined || row.id === only)) try { await syncPrompt(raw); } catch (error) { failed.push({id: raw.id, name: raw.name, message: down(error)}); }
    return failed;
  }
  async function prompt(failed = []) {
    const rows = await relay.rawChannels(), {enabled, text} = saved();
    const targets = rows.filter(row => plansOf(row).length && override(row.id) === null);
    const modelMap = savedModelPrompts();
    const modelPrompts = Object.entries(modelMap)
      .filter(([m, v]) => m && v && typeof v === 'object')
      .map(([model, v]) => ({
        model,
        text: String(v.text || ''),
        mode: v.mode === 'replace' ? 'replace' : 'prepend',
        enabled: v.enabled !== false,
        updatedAt: Number(v.updatedAt) || 0,
      }))
      .sort((a, b) => a.model.localeCompare(b.model));
    const availableModels = [...new Set(rows.flatMap(r => String(r.models || '').split(',').map(s => s.trim()).filter(Boolean)))].sort();
    const channels = rows.map(raw => {
      const plans = plansOf(raw);
      const ownPrompt = override(raw.id);
      const livePrompt = parseSetting(raw);
      const source = ownPrompt === '' ? 'off' : ownPrompt !== null ? 'custom' : (enabled && plans.length && text ? 'global' : livePrompt ? 'manual' : 'none');
      return {
        id: raw.id,
        name: raw.name,
        category: channelCategoryOf(raw),
        enabled: raw.status === 1,
        plans,
        models: String(raw.models || '').split(',').map(s => s.trim()).filter(Boolean),
        prompt: ownPrompt,
        effectivePrompt: livePrompt,
        source,
      };
    }).sort((a, b) => a.id - b.id);
    return {
      enabled, text,
      lines: targets.length,
      applied: enabled ? targets.filter(row => parseSetting(row) === text).length : 0,
      own: rows.filter(row => override(row.id) !== null).length,
      failed,
      modelPrompts,
      availableModels,
      channels,
    };
  }
  async function setPrompt({enabled, text}) {
    const value = cleanPromptText(text);
    if (typeof enabled !== 'boolean') throw bad('enabled 不对。');
    if (value.length > 8000) throw bad('提示词最多 8000 个字。');
    if (enabled && !value) throw bad('先写提示词再打开。');
    set('prompt', {enabled, text: value});
    return prompt(await syncAll());
  }
  async function setModelPrompt({model, text, mode = 'prepend', enabled = true}) {
    const name = String(model || '').trim();
    if (!name || name.length > 120 || /[\r\n\0]/.test(name)) throw bad('模型名称不对。');
    const value = cleanPromptText(text);
    if (value.length > 8000) throw bad('提示词最多 8000 个字。');
    if (!value) throw bad('先写模型提示词再保存。');
    const safeMode = mode === 'replace' ? 'replace' : 'prepend';
    const next = {...savedModelPrompts(), [name]: {text: value, mode: safeMode, enabled: enabled !== false, updatedAt: Date.now()}};
    if (Object.keys(next).length > 300) throw bad('单个模型提示词最多 300 条。');
    set('model.prompts', next);
    return prompt();
  }
  async function deleteModelPrompt(model) {
    const name = String(model || '').trim();
    if (!name) throw bad('模型名称不对。');
    const next = {...savedModelPrompts()};
    delete next[name];
    set('model.prompts', next);
    return prompt();
  }
  async function setChannelPrompts({ids, text}) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 200) throw bad('至少选择一条线路。');
    const cleanIds = [...new Set(ids.map(Number).filter(id => Number.isSafeInteger(id) && id > 0))];
    if (!cleanIds.length) throw bad('线路编号不对。');
    let value;
    if (text === null || text === undefined) value = null;
    else if (text === '') value = '';
    else {
      value = cleanPromptText(text);
      if (!value) throw bad('提示词不能只填空格；如需不带全局提示词请点「屏蔽全局」。');
      if (value.length > 8000) throw bad('提示词最多 8000 个字。');
    }
    const existing = new Set((await relay.rawChannels()).map(r => r.id));
    const targetIds = cleanIds.filter(id => existing.has(id));
    if (!targetIds.length) throw bad('没有找到对应的线路。');
    for (const id of targetIds) savePrompt(id, value);
    const failed = [];
    for (const id of targetIds) failed.push(...(await syncAll(id)));
    return prompt(failed);
  }

  // ── 单条线路 ──
  const lineExtra = view => ({...view, prompt: override(view.id)});
  async function line(id, change) {
    const out = {};
    if (change.priority !== undefined) { if (!Number.isInteger(change.priority) || Math.abs(change.priority) > 1000) throw bad('优先级要是 -1000 到 1000 的整数。'); out.priority = change.priority; }
    if (change.weight !== undefined) { if (!Number.isInteger(change.weight) || change.weight < 0 || change.weight > 1000) throw bad('权重要是 0 到 1000 的整数。'); out.weight = change.weight; }
    if (change.maxOutput !== undefined) { if (change.maxOutput !== null && (!Number.isInteger(change.maxOutput) || change.maxOutput < 16 || change.maxOutput > 1_000_000)) throw bad('回复长度上限要在 16 到 1000000 之间。'); out.maxOutput = change.maxOutput; }
    if (change.mapping !== undefined) {
      const models = new Set(change.models ?? (await relay.channels()).find(item => item.id === id)?.models ?? []);
      const rows = Array.isArray(change.mapping) ? change.mapping.map(row => ({from: String(row?.from ?? '').trim(), to: String(row?.to ?? '').trim()})) : null;
      if (!rows || rows.length > 100 || rows.some(row => !row.from || !row.to || row.to.length > 120 || /[\u0000-\u001f\u007f,]/.test(row.to))) throw bad('模型路由两边都要填。');
      if (new Set(rows.map(row => row.from)).size !== rows.length || rows.some(row => !models.has(row.from))) throw bad('左边要是这条线路上的模型，而且不能重复。');
      out.mapping = rows;
    }
    if (change.prompt !== undefined) {
      const value = change.prompt === null ? null : String(change.prompt).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
      if (value !== null && (!value || value.length > 8000)) throw bad('提示词最多 8000 个字。');
      out.savePrompt = value;
    }
    return out;
  }
  function savePrompt(id, value) { set(`line.prompt.${id}`, value); }

  // ── 收款方式 ──
  const emptyPay = {enabled: false, methods: []};
  const storedPay = () => readShared(links, 'payment', emptyPay);
  const payment = async () => ({...storedPay(), pending: await pending()});
  function setPayment({enabled, methods}) {
    if (typeof enabled !== 'boolean' || !Array.isArray(methods) || methods.length > 4) throw bad('收款方式最多 4 种。');
    const clean = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
    const list = methods.map(method => {
      const out = {name: clean(method?.name, 20), account: clean(method?.account, 100), note: clean(method?.note, 100), qr: typeof method?.qr === 'string' ? method.qr : ''};
      if (!out.name) throw bad('每种收款方式要有名字。');
      if (out.qr && (out.qr.length > 500_000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(out.qr))) throw bad('收款码要是 PNG、JPG 或 WebP，不超过 350 KB。');
      if (!out.account && !out.qr) throw bad(`${out.name}：账号和收款码至少给一个。`);
      return out;
    });
    if (enabled && !list.length) throw bad('先加一种收款方式。');
    writeShared(links, 'payment', {enabled, methods: list});
    return payment();
  }

  return {read, write, valueById, tiers, setTier, applyTier, prices, setPrice, prompt, setPrompt, setModelPrompt, deleteModelPrompt, setChannelPrompts, syncAll, line, lineExtra, savePrompt, payment, setPayment};
}
