// 1 + 2 免费模型聚合管理视图（#/pools/free-router）：
// - Tier 1 官方免费 Key 池（填免费 Key 自动提权、强锁免费不扣费、多 Key 轮询）
// - Tier 2 免 Key 零配置通道（Kilo / OVH / Pollinations / LLM7 开箱即用兜底）
// - 存活模型实时列表（含 4 个虚拟智能入口：free/auto / free/fast / free/reasoning / free/code）
// - 一键同步到中转站单条「免费聚合」线路。
import { api } from '../api.js';
import { h, icon, empty, failed, loading, toast, confirm, attempt, modal, toggle, segmented } from '../ui.js';
import { ago, int } from '../fmt.js';

export function freeRouterView(host, initial, ctx) {
  let state = null;
  let subtab = 'providers';
  let modelFilter = 'all';
  let text = '';
  let dead = false;
  let busy = false;

  const searchInput = h('input', { type: 'search', placeholder: '找免费源或模型  /', 'aria-label': '搜索免费源或模型', autocomplete: 'off' });
  searchInput.addEventListener('input', () => { text = searchInput.value.trim().toLowerCase(); paint(); });
  const search = h('div', { class: 'search' }, icon('search'), searchInput);

  async function fetchState(silent) {
    if (!silent) host.replaceChildren(loading());
    try {
      const data = await api.get('free-router');
      if (dead || !ctx.alive()) return;
      state = data;
      paint();
    } catch (error) {
      if (dead || error.status === 401) return;
      if (!silent) host.replaceChildren(failed(error, () => fetchState(false)));
    }
  }

  async function runBusy(fn, doneMsg) {
    if (busy) return;
    busy = true; paint();
    const res = await attempt(fn());
    busy = false;
    if (res.ok) {
      if (typeof doneMsg === 'function') toast(doneMsg(res.data));
      else if (doneMsg) toast(doneMsg);
      await fetchState(true);
      ctx.reload();
    } else paint();
  }

  function addKeysModal(p) {
    const area = h('textarea', {
      rows: '4', class: 'masked', required: true, spellcheck: 'false', autocapitalize: 'none', autocomplete: 'off', autofocus: true,
      'aria-label': `${p.name} 免费 API Key`, placeholder: '一行一把免费 API Key（多把自动轮询，加密保存不回传）',
    });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存并发现模型');
    let m;
    m = modal({
      title: `为 ${p.name} 添加免费 Key`,
      body: h('form', { onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        const keys = [...new Set(area.value.split('\n').map((x) => x.trim()).filter(Boolean))];
        if (!keys.length) { error.textContent = '至少贴一把 Key'; return; }
        submit.disabled = true;
        const res = await attempt(api.post(`free-router/providers/${encodeURIComponent(p.id)}/keys`, { keys }));
        submit.disabled = false;
        if (!res.ok) { error.textContent = res.error.message; return; }
        m.close();
        const { added, skipped } = res.data;
        toast(added.length ? `已添加 ${added.length} 把 Key${skipped.length ? `（跳过重复 ${skipped.length} 把）` : ''}` : '这些 Key 已经添加过了');
        await fetchState(true);
        ctx.reload();
      } },
        h('p', { class: 'faint hint' }, p.hint, p.signupUrl && ' · ', p.signupUrl && h('a', { class: 'plugin-link', href: p.signupUrl, target: '_blank', rel: 'noopener noreferrer' }, '去免费申请')),
        area, error,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => m.close() }, '取消'), submit)),
    });
  }

  function providerRow(p) {
    const isByok = p.tier === 'byok';
    const keyChips = isByok && p.keys?.length > 0 && h('div', { class: 'fr-keys' }, p.keys.map((k) =>
      h('span', { class: `fr-key-chip${k.invalid ? ' bad' : ''}`, title: k.lastError || `请求 ${k.requests} · 失败 ${k.failures}` },
        h('code', null, k.mask),
        k.invalid && h('small', null, '失效'),
        h('button', {
          type: 'button', class: 'fr-key-del', 'aria-label': `删除 ${k.mask}`,
          onclick: async () => {
            if (!(await confirm({ title: `删除 ${p.name} 的这把 Key？`, detail: k.mask, action: '删除' }))) return;
            await runBusy(() => api.del(`free-router/providers/${encodeURIComponent(p.id)}/keys/${encodeURIComponent(k.id)}`), '已删除 Key');
          },
        }, '×'),
      )));
    const statusText = isByok
      ? (p.activeKeyCount ? `${p.activeKeyCount} 把 Key · ${p.healthyCount} 个可用模型` : '未填免费 Key')
      : (p.enabled ? `${p.healthyCount} 个免 Key 模型` : '已停用');
    return h('li', { class: `fr-row${p.enabled ? '' : ' is-off'}` },
      h('div', { class: 'fr-info' },
        h('div', { class: 'fr-title' },
          h('strong', null, p.name),
          h('span', { class: `badge${isByok ? (p.activeKeyCount ? '' : '') : ''}` }, statusText),
          p.signupUrl && h('a', { class: 'faint plugin-link', href: p.signupUrl, target: '_blank', rel: 'noopener noreferrer' }, isByok ? '申请免费 Key' : '官网'),
        ),
        h('p', { class: 'faint' }, p.hint),
        p.lastError && h('p', { class: 'bad fr-err' }, p.lastError),
        keyChips,
      ),
      h('div', { class: 'fr-acts' },
        isByok && h('button', { type: 'button', class: 'btn small', 'data-key': `key-${p.id}`, onclick: () => addKeysModal(p) }, icon('plus'), '填 Key'),
        (!isByok || p.activeKeyCount > 0) && h('button', {
          type: 'button', class: 'btn small quiet', disabled: busy,
          onclick: () => runBusy(() => api.post('free-router/discover', { provider: p.id }), (d) => `${p.name} 已更新（共 ${d.models} 个模型）`),
        }, '刷新'),
        toggle(p.enabled, `启用 ${p.name}`, async (next) => {
          const res = await attempt(api.patch(`free-router/providers/${encodeURIComponent(p.id)}`, { enabled: next }));
          if (!res.ok) return false;
          await fetchState(true);
          ctx.reload();
          return false;
        }),
      ),
    );
  }

  function renderProviders() {
    const match = (p) => !text || `${p.id} ${p.name} ${p.hint}`.toLowerCase().includes(text);
    const byok = state.providers.filter((p) => p.tier === 'byok' && match(p));
    const keyless = state.providers.filter((p) => p.tier === 'keyless' && match(p));
    return [
      h('section', { class: 'panel fr-group' },
        h('h2', null, 'Tier 1 · 官方免费 Key 池（高优先 · 强锁免费不扣费）'),
        byok.length ? h('ul', null, byok.map(providerRow)) : empty('没有匹配的官方源'),
      ),
      h('section', { class: 'panel fr-group' },
        h('h2', null, 'Tier 2 · 免 Key 零配置通道（无需账号 · 429 自动兜底）'),
        !state.settings.keylessEnabled && h('p', { class: 'notice' }, '全局免 Key 兜底当前已关闭，可在上方一键重新打开。'),
        keyless.length ? h('ul', null, keyless.map(providerRow)) : empty('没有匹配的免 Key 通道'),
      ),
    ];
  }

  function renderModels() {
    const all = state.models || [];
    const tiers = [['all', '全部'], ['virtual', '智能入口'], ['byok', '官方 Key'], ['keyless', '免 Key']];
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '模型来源' }, tiers.map(([id, label]) =>
      h('button', { type: 'button', class: 'chip', 'aria-pressed': String(modelFilter === id), onclick: () => { modelFilter = id; paint(); } }, label)));
    const shown = all.filter((m) => (modelFilter === 'all' || m.tier === modelFilter)
      && (!text || `${m.id} ${m.name || ''} ${m.providerName || ''} ${(m.tags || []).join(' ')}`.toLowerCase().includes(text)));
    return [
      h('div', { class: 'toolbar' }, chips, h('span', { class: 'faint' }, `${shown.length} 个模型`)),
      shown.length ? h('section', { class: 'panel' },
        h('table', { class: 'table fr-models' },
          h('thead', null, h('tr', null, ['模型名（可直接调用）', '来源', '状态', '延迟'].map((t, i) => h('th', { scope: 'col', class: i === 3 ? 'num' : '' }, t)))),
          h('tbody', null, shown.map((m) => h('tr', { class: m.virtual ? 'fr-virtual' : '' },
            h('td', null, h('span', { class: 'mono' }, m.id), m.desc && h('small', { class: 'faint fr-sub' }, m.desc)),
            h('td', null, h('span', { class: 'badge' }, m.tier === 'virtual' ? '智能聚合' : m.tier === 'keyless' ? `免Key · ${m.providerName.replace('（免 Key）', '')}` : m.providerName)),
            h('td', null, h('span', { class: `state-dot ${m.healthy ? (m.cooldownUntil > Date.now() ? 'cooling' : 'ready') : 'expired'}` }, m.healthy ? (m.cooldownUntil > Date.now() ? '冷却中' : '可用') : '异常'), m.lastError && h('small', { class: 'bad fr-sub' }, m.lastError)),
            h('td', { class: 'num faint' }, m.latencyMs ? `${m.latencyMs} ms` : '—'),
          )))),
      ) : empty('没有匹配的免费模型'),
    ];
  }

  function paint() {
    if (!state) return;
    const s = state.summary;
    const stat = (label, value) => h('div', null, h('dt', null, label), h('dd', null, String(value)));
    const tabs = segmented([['providers', '免费源 (1+2)'], ['models', `免费模型 (${s.totalModels + s.virtualModels})`]], subtab, '免费聚合视图', (v) => { subtab = v; paint(); });
    host.replaceChildren(
      h('div', { class: 'fr-cockpit' },
        h('dl', { class: 'stats fr-stats' },
          stat('可用免费模型', int(s.totalModels)),
          stat('官方免费源', `${s.byokProviders} 家 (${s.totalKeys} Key)`),
          stat('免 Key 通道', `${s.keylessProviders} 家`),
          stat('累计请求', int(s.totalRequests)),
          stat('自动切线兜底', int(s.totalFailovers)),
        ),
        h('div', { class: 'panel fr-bar' },
          h('div', { class: 'fr-bar-left' },
            toggle(state.settings.keylessEnabled, '免 Key 零配置兜底', async (next) => {
              const res = await attempt(api.patch('free-router/settings', { keylessEnabled: next }));
              if (!res.ok) return false;
              toast(next ? '已开启免 Key 通道兜底' : '已关闭免 Key 通道（仅用官方免费 Key）');
              await fetchState(true);
              ctx.reload();
              return false;
            }),
            h('span', null, h('strong', null, '免 Key 零配置兜底'), h('small', { class: 'faint' }, s.lastDiscoverAt ? ` · 上次发现 ${ago(s.lastDiscoverAt)}` : ' · 开箱即用')),
          ),
          h('div', { class: 'fr-bar-acts' },
            h('button', { type: 'button', class: 'btn small', disabled: busy, 'data-key': 'fr-discover', onclick: () => runBusy(() => api.post('free-router/discover', {}), (d) => `已发现 ${d.models} 个可用免费模型`) }, icon('refresh'), '发现模型'),
            h('button', { type: 'button', class: 'btn small', disabled: busy, 'data-key': 'fr-probe', onclick: () => runBusy(() => api.post('free-router/probe', {}), (d) => `探活完成：${d.healthy}/${d.probed} 正常`) }, '立即探活'),
            h('button', { type: 'button', class: 'btn small solid', disabled: busy, 'data-key': 'fr-sync', onclick: () => runBusy(() => api.post('free-router/sync-channel', {}), (d) => `${d.created ? '已新建' : '已同步'}「免费聚合」单条线路（${d.channel.models.length} 个模型）`) }, icon('link'), '一键同步到线路'),
          ),
        ),
        tabs,
        ...(subtab === 'providers' ? renderProviders() : renderModels()),
      ),
    );
  }

  fetchState(false);
  return {
    search,
    update: () => fetchState(true),
    dispose: () => { dead = true; },
  };
}
