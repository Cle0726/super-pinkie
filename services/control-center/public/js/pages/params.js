// 参数：每一项写着现在的值、能填的范围和默认值；存完回读过了才标「已生效」。
import { api } from '../api.js';
import { h, icon, load, empty, toast, attempt, confirm, toggle, planName, PLAN_NAMES } from '../ui.js';

const TABS = [['member', '会员'], ['price', '价格'], ['limit', '限流'], ['retry', '重试'], ['rotate', '轮转'], ['prompt', '提示词'], ['pay', '收款'], ['codes', '发码']];
const panel = (title, ...body) => h('section', { class: 'panel' }, title && h('h2', null, title), h('div', { class: 'settings-list' }, body));
const done = () => h('em', { class: 'saved', role: 'status' }, '已生效');
const range = (item) => {
  const parts = [];
  if (item.type === 'int' || item.type === 'num') parts.push(`${item.min}–${item.max}${item.unit ? ` ${item.unit}` : ''}`);
  if (item.def !== null && item.def !== undefined && item.type !== 'bool') parts.push(`默认 ${item.choices ? item.choices.find(([id]) => id === item.def)?.[1] : item.def}`);
  if (item.type === 'bool') parts.push(`默认${item.def ? '开' : '关'}`);
  if (item.nullable) parts.push('留空跟全局');
  return parts.join(' · ');
};

// ---------- 一项设置 ----------
function control(item, mark) {
  const node = h('div', { class: 'setting-control' });
  async function save(value) {
    mark.replaceChildren();
    const res = await attempt(api.patch('settings', { id: item.id, value }));
    if (res.ok) { item.value = res.data.value; paint(); mark.replaceChildren(done()); }
    else paint();
    return res.ok;
  }
  function paint() {
    let input;
    if (item.type === 'bool') input = toggle(item.value, item.label, save);
    else if (item.type === 'choice') {
      input = h('select', { 'aria-label': item.label }, item.choices.map(([id, text]) => h('option', { value: id }, text)));
      input.value = item.value;
      input.addEventListener('change', () => save(input.value));
    } else {
      const number = item.type !== 'text';
      input = h('input', { type: number ? 'number' : 'text', 'aria-label': item.label, class: number ? 'amount' : '', min: item.min, max: item.max, step: item.type === 'num' ? 'any' : '1', inputmode: number ? 'decimal' : undefined, placeholder: item.nullable ? '跟全局' : undefined, autocomplete: 'off' });
      input.value = item.value ?? '';
      input.addEventListener('change', () => {
        const text = input.value.trim();
        if (text === '' && item.nullable) return save(null);
        if (text === '') return paint();
        return save(number ? Number(text) : text);
      });
    }
    const changed = item.nullable ? item.value !== null : item.value !== item.def;
    node.replaceChildren(input, h('button', { type: 'button', class: 'btn small quiet', hidden: !changed, 'aria-label': `${item.label}恢复默认`, onclick: () => save(item.nullable ? null : item.def) }, '默认'));
  }
  paint();
  return node;
}
function row(item) {
  const mark = h('span', { class: 'mark' });
  return h('div', { class: 'setting', 'data-id': item.id }, h('div', { class: 'setting-name' }, h('span', null, item.label), h('small', null, range(item)), item.pending && h('small', { class: 'bad' }, item.pending)), mark, control(item, mark));
}
const groupOf = (data, id) => data.groups.find((g) => g.id === id) || { items: [], error: '' };
const group = (data, id, title) => {
  const g = groupOf(data, id);
  return panel(title || g.name, g.error && h('p', { class: 'bad setting-error' }, g.error), g.items.filter((x) => !x.nullable).map(row));
};

// ---------- 限流：分档一张小表 ----------
function limitTiers(data) {
  const items = groupOf(data, 'limit').items.filter((x) => x.nullable);
  if (!items.length) return null;
  return panel('分档（留空跟上面一样）', Object.keys(PLAN_NAMES).map((tier) => {
    const mine = items.filter((x) => x.tier === tier);
    const mark = h('span', { class: 'mark' });
    return h('div', { class: 'setting tier-limit' }, h('div', { class: 'setting-name' }, h('span', null, tier === 'free' ? '免费档' : planName(tier))), mark,
      h('div', { class: 'pair' }, mine.map((item) => h('label', null, h('small', null, item.id.endsWith('total') ? '请求' : '成功'), control(item, mark)))));
  }));
}

// ---------- 会员档位 ----------
function tierCard(tier, reload) {
  const node = h('section', { class: 'panel tier-card' });
  function paint(mark) {
    const weekly = h('input', { type: 'number', min: '0.01', max: '10000', step: '0.01', class: 'amount', inputmode: 'decimal', 'aria-label': `${tier.name}周额度（美元）` });
    weekly.value = tier.weekly;
    const models = h('textarea', { rows: Math.min(6, Math.max(2, tier.models.length)), spellcheck: 'false', 'aria-label': `${tier.name}可用模型，一行一个` });
    models.value = tier.models.join('\n');
    const note = h('span', { class: 'mark' }, mark && done());
    async function save(change) {
      note.replaceChildren();
      const res = await attempt(api.patch(`tiers/${tier.id}`, change));
      if (!res.ok) { paint(); return; }
      Object.assign(tier, res.data);
      paint(true);
      if ('weekly' in change) reload(true);
    }
    weekly.addEventListener('change', () => { if (weekly.value.trim()) save({ weekly: Number(weekly.value) }); else paint(); });
    const due = tier.stale - tier.staleTimed;
    node.replaceChildren(
      h('h2', null, tier.id === 'free' ? '免费档' : `${tier.name} 档`, h('small', null, `${tier.members} 人 · ${tier.times} 倍用量`)),
      h('div', { class: 'settings-list' },
        h('div', { class: 'setting' }, h('div', { class: 'setting-name' }, h('span', null, '每周额度（美元）'), h('small', null, `0.01–10000 · 默认 ${tier.defaultWeekly}`)), note,
          h('div', { class: 'setting-control' }, weekly, h('button', { type: 'button', class: 'btn small quiet', hidden: tier.weekly === tier.defaultWeekly, 'aria-label': `${tier.name}周额度恢复默认`, onclick: () => save({ weekly: null }) }, '默认'))),
        tier.stale > 0 && h('div', { class: 'setting stale' }, h('div', { class: 'setting-name' }, h('span', { class: 'bad' }, `${tier.stale} 位会员还是旧额度`), tier.staleTimed > 0 && h('small', null, `按月的 ${tier.staleTimed} 位下次续期时换`)), h('span'),
          due > 0 ? h('button', { type: 'button', class: 'btn small', onclick: async () => {
            if (!(await confirm({ title: '现在换成新额度？', detail: `${due} 位长期或免费会员，本周已用会清零`, action: '换' }))) return;
            const res = await attempt(api.post(`tiers/${tier.id}/apply`));
            if (res.ok) { toast(`换了 ${res.data.done} 位`); reload(true); }
          } }, `换 ${due} 位`) : h('span')),
        h('div', { class: 'field top' }, h('span', null, '会员页写的模型'), models),
        tier.pending && h('p', { class: 'bad hint' }, tier.pending),
        h('div', { class: 'actions spread' },
          h('button', { type: 'button', class: 'btn small', onclick: () => save({ models: models.value.split('\n').map((x) => x.trim()).filter(Boolean) }) }, '保存模型'),
          h('button', { type: 'button', class: 'btn small quiet', hidden: String(tier.models) === String(tier.defaultModels), onclick: () => save({ models: null }) }, '默认'),
          h('button', { type: 'button', class: 'btn small quiet', disabled: !tier.members, onclick: async () => {
            if (!(await confirm({ title: `重置全部 ${tier.name} 档会员本周额度？`, detail: `将向中转站清零该档位下 ${tier.members} 位会员的本周已用额度`, action: '重置全档' }))) return;
            const res = await attempt(api.post(`tiers/${tier.id}/reset`, {}));
            if (res.ok) toast(`已重置 ${tier.name} 档（${res.data.resetCount} 条订阅）`);
          } }, icon('reset'), '重置本档额度')),
        h('p', { class: 'line-models' }, h('span', null, '线路上实际能用'), tier.lineModels.length ? tier.lineModels.map((m) => h('code', null, m)) : h('b', { class: 'bad' }, '没有')),
      ),
    );
  }
  paint();
  return node;
}

// ---------- 价格 ----------
function priceRow(item) {
  const node = h('tr');
  function paint(saved) {
    const fixed = item.mode === 'tiered' || item.mode === 'fixed';
    const field = (value, label) => { const el = h('input', { type: 'number', min: '0', step: 'any', class: 'amount', inputmode: 'decimal', 'aria-label': `${item.model} ${label}` }); el.value = value ?? ''; return el; };
    const input = field(item.input, '输入价');
    const output = field(item.output, '输出价');
    output.disabled = item.lockedOutput && item.mode === 'ratio';
    const send = async (body) => {
      const res = await attempt(api.patch('prices', { model: item.model, ...body }));
      if (!res.ok) { paint(); return; }
      Object.assign(item, res.data, { plans: item.plans });
      paint(true);
    };
    const change = (e) => {
      if (input.value.trim() === '') return;
      let out = Number(output.value || input.value);
      // 输出价固定成倍数的模型，改输入价时输出价跟着走
      if (item.lockedOutput && item.input) out = Math.round(Number(input.value) * (item.output / item.input) * 1e6) / 1e6;
      send({ input: Number(input.value), output: out });
      e.preventDefault();
    };
    input.addEventListener('change', change);
    output.addEventListener('change', change);
    node.replaceChildren(
      h('th', { scope: 'row' }, h('span', { class: 'mono' }, item.model), h('small', null, item.plans.length ? item.plans.map((p) => (p === 'free' ? '免费' : planName(p))).join(' ') : '只有自己的线路')),
      ...(fixed
        ? [h('td', { colspan: '2', class: 'faint' }, item.mode === 'tiered' ? '分时价' : '按次价')]
        : [h('td', { 'data-label': '输入' }, input), h('td', { 'data-label': '输出' }, output)]),
      h('td', { class: 'num' }, saved ? done() : item.mode === 'unpriced' ? h('span', { class: 'bad' }, '没定价') : h('button', { type: 'button', class: 'btn small quiet', hidden: !item.edited, onclick: () => send({ restore: true }) }, '改回原价')),
    );
  }
  paint();
  return node;
}
const priceTable = (list) => (list.length
  ? h('section', { class: 'panel' }, h('h2', null, '每百万 token 价格（美元）'), h('table', { class: 'table prices' },
    h('thead', null, h('tr', null, ['模型', '输入', '输出', ''].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, list.map(priceRow))))
  : empty('线路上还没有模型'));

// ---------- 预设提示词（全局 + 按单个模型 + 按渠道 / 线路） ----------
const SOURCE_LABEL = { custom: '单独设置', off: '屏蔽全局', global: '跟全局', manual: '手动', none: '未设' };

function promptPanel(state) {
  const wrap = h('div', { class: 'prompt-stack' });
  const globalBox = h('section', { class: 'panel' });
  const modelBox = h('section', { class: 'panel' });
  const channelBox = h('section', { class: 'panel' });
  wrap.append(globalBox, modelBox, channelBox);

  // 跨重绘保留编辑态与筛选状态
  let editModel = '';
  let editMode = 'prepend';
  let editText = '';
  let editEnabled = true;

  let catFilter = 'all';
  let chSearch = '';
  const selectedIds = new Set();
  let chDraft = '';

  const previewText = (s, max = 90) => {
    const clean = String(s || '').replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max)}…` : clean;
  };

  function paintGlobal(saved) {
    const area = h('textarea', { rows: '5', maxlength: '8000', 'aria-label': '全局预设提示词', placeholder: '例如：回答一律用简体中文。' });
    area.value = state.text || '';
    let on = Boolean(state.enabled);
    const flip = toggle(on, '开启全局预设提示词', async (next) => { on = next; return true; });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存全局提示词');
    const badge = on ? `已开 · ${state.applied}/${state.lines} 条` : '未开启';
    globalBox.replaceChildren(
      h('h2', { class: 'prompt-head' }, h('span', null, '全局预设提示词'), h('small', { class: on ? '' : 'faint' }, badge)),
      h('form', { class: 'settings-list', onsubmit: async (e) => {
        e.preventDefault();
        submit.disabled = true;
        const res = await attempt(api.put('prompt', { enabled: on, text: area.value }));
        submit.disabled = false;
        if (!res.ok) return;
        Object.assign(state, res.data);
        paintAll({ globalSaved: !res.data.failed.length });
      } },
        h('div', { class: 'setting' }, h('div', { class: 'setting-name' }, h('span', null, '开启'), h('small', null, '默认关 · 自动同步到未单独设置的会员线路')), h('span'), flip),
        area,
        state.enabled && h('p', { class: state.applied === state.lines ? 'faint' : 'bad' }, `${state.applied} / ${state.lines} 条会员线路带着`, state.own ? `，另有 ${state.own} 条单独设置了线路提示词` : ''),
        (state.failed || []).map((f) => h('p', { class: 'bad' }, `${f.name}：${f.message}`)),
        h('div', { class: 'actions spread' }, submit, saved && done()),
      ),
    );
  }

  function paintModels(saved) {
    const items = state.modelPrompts || [];
    const models = state.availableModels || [];
    const listId = 'prompt-models-datalist';
    const modelInput = h('input', { type: 'text', list: listId, maxlength: '120', autocomplete: 'off', 'aria-label': '目标模型名称', placeholder: '选择或输入模型名，例如 claude-sonnet-5-5' });
    modelInput.value = editModel;
    modelInput.addEventListener('input', () => { editModel = modelInput.value; });

    const modeSelect = h('select', { 'aria-label': '注入方式' },
      h('option', { value: 'prepend' }, '追加到系统提示词最前'),
      h('option', { value: 'replace' }, '替换请求自带系统提示词'),
    );
    modeSelect.value = editMode;
    modeSelect.addEventListener('change', () => { editMode = modeSelect.value; });

    const area = h('textarea', { rows: '4', maxlength: '8000', 'aria-label': '模型专属提示词', placeholder: '例如：你是资深代码架构师，回答简洁、直接给出可运行方案。' });
    area.value = editText;
    area.addEventListener('input', () => { editText = area.value; });

    const submit = h('button', { type: 'submit', class: 'btn solid' }, editModel && items.some((x) => x.model === editModel.trim()) ? '更新模型提示词' : '保存模型提示词');
    const clearBtn = h('button', { type: 'button', class: 'btn small quiet', hidden: !editModel && !editText, onclick: () => {
      editModel = ''; editMode = 'prepend'; editText = ''; editEnabled = true;
      paintModels();
    } }, '清空表单');

    const datalist = h('datalist', { id: listId }, models.map((m) => h('option', { value: m })));

    const listNode = items.length
      ? h('ul', { class: 'prompt-model-list' }, items.map((item) => {
        const sw = toggle(item.enabled, `启停 ${item.model} 提示词`, async (next) => {
          const res = await attempt(api.put('prompt/model', { model: item.model, text: item.text, mode: item.mode, enabled: next }));
          if (!res.ok) return false;
          Object.assign(state, res.data);
          paintModels(true);
          return true;
        });
        return h('li', { class: `prompt-model-item${item.enabled ? '' : ' is-off'}` },
          h('div', { class: 'prompt-model-main' },
            h('div', { class: 'prompt-model-meta' },
              h('code', { class: 'mono' }, item.model),
              h('span', { class: `prompt-tag${item.mode === 'replace' ? ' is-warn' : ''}` }, item.mode === 'replace' ? '替换' : '追加'),
              !item.enabled && h('span', { class: 'prompt-tag is-off' }, '已停用'),
            ),
            h('p', { class: 'prompt-preview' }, previewText(item.text, 120)),
          ),
          h('div', { class: 'prompt-model-acts' },
            sw,
            h('button', { type: 'button', class: 'btn small quiet', onclick: () => {
              editModel = item.model; editMode = item.mode; editText = item.text; editEnabled = item.enabled;
              paintModels();
              modelBox.querySelector('textarea')?.focus();
            } }, '编辑'),
            h('button', { type: 'button', class: 'btn small quiet danger', 'aria-label': `删除 ${item.model} 提示词`, onclick: async () => {
              const res = await attempt(api.post('prompt/model/delete', { model: item.model }));
              if (!res.ok) return;
              Object.assign(state, res.data);
              if (editModel === item.model) { editModel = ''; editText = ''; editMode = 'prepend'; editEnabled = true; }
              toast(`已删除 ${item.model} 的预设提示词`);
              paintModels();
            } }, icon('trash')),
          ),
        );
      }))
      : h('p', { class: 'faint prompt-empty' }, '还没有单独配置的模型提示词；上方选择任意模型即可添加。');

    modelBox.replaceChildren(
      h('h2', { class: 'prompt-head' }, h('span', null, '按单个模型设置'), h('small', null, `已配 ${items.length} 个模型`)),
      h('div', { class: 'settings-list' },
        h('p', { class: 'faint prompt-tip' }, '仅对所选单个模型生效（聊天 / Responses / Claude 接口实时注入，不影响生图），保存立即生效，支持超时切备用时保留原模型提示词。'),
        h('form', { class: 'prompt-form', onsubmit: async (e) => {
          e.preventDefault();
          const m = modelInput.value.trim();
          if (!m) { toast('先选择或填写模型名称', { bad: true }); modelInput.focus(); return; }
          submit.disabled = true;
          const existing = items.find((x) => x.model === m);
          const res = await attempt(api.put('prompt/model', { model: m, text: area.value, mode: modeSelect.value, enabled: existing ? editEnabled : true }));
          submit.disabled = false;
          if (!res.ok) return;
          Object.assign(state, res.data);
          editModel = ''; editMode = 'prepend'; editText = ''; editEnabled = true;
          paintModels(true);
        } },
          h('div', { class: 'prompt-row' }, modelInput, modeSelect, datalist),
          area,
          h('div', { class: 'actions spread' }, submit, clearBtn, saved && done()),
        ),
        listNode,
      ),
    );
  }

  function paintChannels(saved) {
    const all = state.channels || [];
    const customCount = all.filter((c) => c.source === 'custom' || c.source === 'off').length;

    // 清理已不存在的选中 ID
    const liveIds = new Set(all.map((c) => c.id));
    for (const id of [...selectedIds]) if (!liveIds.has(id)) selectedIds.delete(id);

    // 统计渠道分类
    const catCounts = new Map();
    for (const c of all) catCounts.set(c.category, (catCounts.get(c.category) || 0) + 1);
    const categories = [...catCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

    const q = chSearch.trim().toLowerCase();
    const visible = all.filter((c) => {
      if (catFilter === 'custom' && c.source !== 'custom' && c.source !== 'off') return false;
      if (catFilter !== 'all' && catFilter !== 'custom' && c.category !== catFilter) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q) || c.models.some((m) => m.toLowerCase().includes(q));
    });

    const chip = (id, label, count) => h('button', {
      type: 'button',
      class: 'chip',
      'aria-pressed': String(catFilter === id),
      onclick: () => { catFilter = id; paintChannels(); },
    }, `${label} ${count}`);

    const searchInput = h('input', { type: 'search', class: 'search', 'aria-label': '搜索渠道或线路', placeholder: '按线路名 / 渠道 / 模型筛选…' });
    searchInput.value = chSearch;
    searchInput.addEventListener('input', () => {
      chSearch = searchInput.value;
      paintChannels();
      const el = channelBox.querySelector('.prompt-ch-tools input[type=search]');
      if (el) { el.focus(); el.setSelectionRange(chSearch.length, chSearch.length); }
    });

    const selectedList = all.filter((c) => selectedIds.has(c.id));
    const selCount = selectedList.length;

    const area = h('textarea', { rows: '4', maxlength: '8000', 'aria-label': '线路提示词内容', placeholder: '勾选上方单个线路，或先点渠道分类再点「全选当前」，然后填写要应用的系统提示词…' });
    area.value = chDraft;
    area.addEventListener('input', () => { chDraft = area.value; });

    async function applyChannels(text, verb) {
      if (!selCount) { toast('请先勾选至少一条线路', { bad: true }); return; }
      const ids = selectedList.map((c) => c.id);
      const res = await attempt(api.put('prompt/channels', { ids, text }));
      if (!res.ok) return;
      Object.assign(state, res.data);
      toast(`${verb}：已同步 ${ids.length} 条线路`);
      paintAll({ chSaved: !res.data.failed.length });
    }

    const targetNote = selCount === 1
      ? `正在编辑单条线路：${selectedList[0].name}`
      : selCount > 1
        ? `已勾选 ${selCount} 条线路（将批量写入）`
        : '勾选上方线路后可单独编辑或批量设置';

    channelBox.replaceChildren(
      h('h2', { class: 'prompt-head' }, h('span', null, '按渠道 / 线路设置'), h('small', null, `共 ${all.length} 条 · ${customCount} 条已单独设置`)),
      h('div', { class: 'settings-list' },
        h('p', { class: 'faint prompt-tip' }, '可按渠道（GPT / Antigravity / WorkBuddy / Dot / 豆包等）全选批量设置，或针对单条线路单独配置、屏蔽全局提示词或恢复跟全局。'),
        h('div', { class: 'chips prompt-cats', role: 'group', 'aria-label': '渠道分类筛选' },
          chip('all', '全部', all.length),
          chip('custom', '已单独设置', customCount),
          categories.map(([cat, count]) => chip(cat, cat, count)),
        ),
        h('div', { class: 'prompt-ch-tools' },
          searchInput,
          h('div', { class: 'prompt-ch-btns' },
            h('button', { type: 'button', class: 'btn small', disabled: !visible.length, onclick: () => { visible.forEach((c) => selectedIds.add(c.id)); paintChannels(); } }, `全选当前 (${visible.length})`),
            h('button', { type: 'button', class: 'btn small quiet', disabled: !selCount, onclick: () => { selectedIds.clear(); paintChannels(); } }, selCount ? `清空勾选 (${selCount})` : '清空勾选'),
          ),
        ),
        visible.length
          ? h('ul', { class: 'prompt-ch-list' }, visible.map((ch) => {
            const checked = selectedIds.has(ch.id);
            const cb = h('input', { type: 'checkbox', checked, 'aria-label': `选择线路 ${ch.name}` });
            cb.addEventListener('change', () => {
              if (cb.checked) selectedIds.add(ch.id);
              else selectedIds.delete(ch.id);
              paintChannels();
            });
            const tierStr = ch.plans.length ? ch.plans.map((p) => (p === 'free' ? '免费' : planName(p))).join('/') : '未分档';
            const snippet = ch.source === 'custom' ? previewText(ch.prompt, 70)
              : ch.source === 'manual' ? previewText(ch.effectivePrompt, 70) : '';
            return h('li', { class: `prompt-ch-item${checked ? ' is-selected' : ''}${ch.enabled ? '' : ' is-off'}` },
              h('label', { class: 'prompt-ch-check' },
                cb,
                h('div', { class: 'prompt-ch-info' },
                  h('div', { class: 'prompt-ch-title' },
                    h('strong', null, ch.name),
                    h('span', { class: `prompt-tag is-${ch.source}` }, SOURCE_LABEL[ch.source] || '未设'),
                    !ch.enabled && h('span', { class: 'prompt-tag is-off' }, '停用'),
                  ),
                  h('small', { class: 'faint' }, `${ch.category} · ${tierStr} · ${ch.models.length} 个模型`),
                  snippet && h('small', { class: 'prompt-ch-snippet' }, snippet),
                ),
              ),
              h('button', { type: 'button', class: 'btn small quiet', onclick: () => {
                selectedIds.clear();
                selectedIds.add(ch.id);
                chDraft = ch.prompt !== null ? ch.prompt : (ch.effectivePrompt || '');
                paintChannels();
                channelBox.querySelector('textarea')?.focus();
              } }, '载入'),
            );
          }))
          : h('p', { class: 'faint prompt-empty' }, '当前筛选下没有匹配的线路。'),
        h('div', { class: 'prompt-ch-editor' },
          h('p', { class: 'prompt-ch-target' }, targetNote),
          area,
          h('div', { class: 'actions spread' },
            h('button', { type: 'button', class: 'btn solid', disabled: !selCount, onclick: () => applyChannels(area.value, '设置线路提示词') }, `应用到已选 (${selCount})`),
            h('button', { type: 'button', class: 'btn small', disabled: !selCount, onclick: () => applyChannels('', '屏蔽全局提示词') }, `屏蔽全局 (${selCount})`),
            h('button', { type: 'button', class: 'btn small quiet', disabled: !selCount, onclick: () => applyChannels(null, '恢复跟全局') }, `恢复跟全局 (${selCount})`),
            saved && done(),
          ),
        ),
      ),
    );
  }

  function paintAll({ globalSaved = false, modelSaved = false, chSaved = false } = {}) {
    paintGlobal(globalSaved);
    paintModels(modelSaved);
    paintChannels(chSaved);
  }

  paintAll();
  return wrap;
}

// ---------- 收款方式 ----------
const MAX_QR = 350 * 1024;
function payPanel(state) {
  const node = h('section', { class: 'panel' });
  function paint(saved) {
    let on = state.enabled;
    const methods = state.methods.map((m) => ({ ...m }));
    const list = h('div', { class: 'pay-list' });
    const draw = () => list.replaceChildren(...methods.map((m, i) => {
      const bind = (key, label, max) => { const el = h('input', { maxlength: String(max), autocomplete: 'off', 'aria-label': `第 ${i + 1} 种${label}` }); el.value = m[key] || ''; el.addEventListener('input', () => { m[key] = el.value; }); return h('label', { class: 'field' }, h('span', null, label), el); };
      const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
      file.addEventListener('change', () => {
        const picked = file.files[0];
        if (!picked) return;
        if (picked.size > MAX_QR) { toast('图片超过 350 KB，裁小一点', { bad: true }); return; }
        const reader = new FileReader();
        reader.onload = () => { m.qr = reader.result; draw(); };
        reader.readAsDataURL(picked);
      });
      return h('fieldset', { class: 'pay-method' },
        bind('name', '名字', 20), bind('account', '账号', 100), bind('note', '备注', 100),
        h('div', { class: 'field' }, h('span', null, '收款码'), h('div', { class: 'chips' },
          m.qr && h('img', { class: 'qr', src: m.qr, alt: `${m.name || '收款'}收款码` }),
          h('button', { type: 'button', class: 'btn small', onclick: () => file.click() }, icon('upload'), m.qr ? '换图' : '选图'),
          m.qr && h('button', { type: 'button', class: 'btn small quiet', onclick: () => { m.qr = ''; draw(); } }, '去掉'), file)),
        h('button', { type: 'button', class: 'btn small quiet danger', onclick: () => { methods.splice(i, 1); draw(); } }, icon('trash'), '删掉这种'));
    }));
    draw();
    const flip = toggle(on, '给会员显示收款方式', async (next) => { on = next; return true; });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存');
    node.replaceChildren(h('h2', null, '收款方式'), h('form', { class: 'settings-list', onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      const res = await attempt(api.put('payment', { enabled: on, methods }));
      submit.disabled = false;
      if (!res.ok) return;
      Object.assign(state, res.data);
      paint(true);
    } },
      h('div', { class: 'setting' }, h('div', { class: 'setting-name' }, h('span', null, '给会员显示'), h('small', null, '默认关 · 开启后在电脑端/手机端会员页与官网「支持碧琪」自动展示收款码'), state.pending && h('small', { class: 'bad' }, state.pending)), h('span'), flip),
      list,
      h('div', { class: 'actions spread' },
        h('button', { type: 'button', class: 'btn small', 'data-key': 'add-pay', onclick: () => { if (methods.length >= 4) return toast('最多 4 种', { bad: true }); methods.push({ name: '', account: '', note: '', qr: '' }); draw(); } }, icon('plus'), '加一种'),
        submit, saved && done()),
      h('p', { class: 'faint' }, '只需填写名字（如微信、支付宝）并上传收款码图片即可；前端仅展示完整收款码，不展示账号表。付款后如需开通会员或发重置卡，仍由你发兑换码。'),
    ));
  }
  paint();
  return node;
}

export function params(host, { alive, arg }) {
  let tab = TABS.some(([id]) => id === arg) ? arg : TABS[0][0];
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '分类' });
  const body = h('div', { class: 'params' });
  host.append(h('div', { class: 'page-head' }, h('h1', null, '参数')), h('div', { class: 'toolbar' }, chips), body);

  let ticket = 0;
  let reload = () => {};
  const VIEWS = {
    member: [() => Promise.all([api.get('tiers'), api.get('settings')]), ([tiers, data]) => [group(data, 'member', '全部档位'), ...tiers.map((t) => tierCard(t, (silent) => reload(silent)))]],
    price: [() => api.get('prices'), priceTable],
    limit: [() => api.get('settings'), (data) => [group(data, 'limit'), limitTiers(data)]],
    retry: [() => api.get('settings'), (data) => group(data, 'retry')],
    rotate: [() => api.get('settings'), (data) => group(data, 'rotate')],
    prompt: [() => api.get('prompt'), promptPanel],
    pay: [() => api.get('payment'), payPanel],
    codes: [() => api.get('settings'), (data) => group(data, 'codes')],
  };
  function show() {
    const mine = ++ticket;
    chips.replaceChildren(...TABS.map(([id, name]) => h('a', { class: 'chip', href: `#/params/${id}`, 'aria-current': tab === id ? 'page' : undefined }, name)));
    body.dataset.tab = tab;
    const [fetcher, render] = VIEWS[tab];
    reload = load(body, fetcher, render, () => alive() && mine === ticket);
  }
  show();
  return { update: (next) => { tab = TABS.some(([id]) => id === next) ? next : TABS[0][0]; show(); } };
}
