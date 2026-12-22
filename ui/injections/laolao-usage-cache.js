/* 缓存统计：复用原生用量页的数据，不发网关请求。 */
(() => {
  "use strict";
// Pure calculations for the sessions.usage per-model totals (no gateway requests).
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;

function cacheMetrics(totals = {}) {
  const input = count(totals?.input);
  const read = count(totals?.cacheRead);
  const write = count(totals?.cacheWrite);
  const totalInput = input === null || read === null || write === null
    ? null : input + read + write;
  const validTotal = Number.isSafeInteger(totalInput) ? totalInput : null;
  return {
    totalInput: validTotal,
    cacheRead: read,
    cacheWrite: write,
    rate: validTotal > 0 ? read / validTotal : null,
  };
}

function aggregateCacheMetrics(models = []) {
  if (!Array.isArray(models) || !models.length) return cacheMetrics();
  const totals = {input: 0, cacheRead: 0, cacheWrite: 0};
  for (const model of models) {
    for (const key of Object.keys(totals)) {
      const value = count(model?.totals?.[key]);
      if (value === null || totals[key] === null) totals[key] = null;
      else totals[key] += value;
    }
  }
  return cacheMetrics(totals);
}

  const api = {cacheMetrics, aggregateCacheMetrics};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window === "undefined") return;
  const ns = window.Pinkie = window.Pinkie || {};
  if (ns.usageCache) return;
  const fmt = (n) => n == null ? "—" : n.toLocaleString();
  const pct = (n) => n == null ? "—" : (n * 100).toFixed(1) + "%";
  // 原生页只在进入或手动刷新时取一次数据；缓存仍在后台重建时，稍后再取，离开页面即停止。
  const refreshTimers = new WeakMap(), refreshAttempts = new WeakMap();
  function scheduleRefresh(page) {
    const pending = [page.usageResult?.cacheStatus, page.usageCostSummary?.cacheStatus]
      .some(status => ['refreshing', 'stale', 'partial'].includes(status?.status));
    if (!pending || !page.isConnected || typeof page.reloadUsage !== 'function') {
      if (refreshTimers.has(page)) window.clearTimeout(refreshTimers.get(page));
      refreshTimers.delete(page);
      refreshAttempts.delete(page);
      return;
    }
    if (refreshTimers.has(page)) return;
    refreshTimers.set(page, window.setTimeout(() => {
      refreshTimers.delete(page);
      if (page.isConnected && !page.usageLoading) {
        refreshAttempts.set(page, (refreshAttempts.get(page) || 0) + 1);
        page.reloadUsage();
      }
    }, (refreshAttempts.get(page) || 0) >= 12 ? 30000 : 5000));
  }
  function polish(page) {
    for (const card of page.querySelectorAll?.('.usage-summary-card') || []) {
      const title = card.querySelector('.usage-summary-title')?.textContent || '';
      const value = card.querySelector('.usage-summary-value');
      card.classList.toggle('pk-usage-no-cache', title.includes('缓存命中率') && value?.textContent.trim() === '—');
    }
    if (typeof document.createTreeWalker !== 'function') return;
    // Only translate UI copy: provider/model IDs, session labels and search suggestions are caller data.
    const labels = page.querySelectorAll('.content-header .page-sub, .usage-presets button, .usage-summary-card--throughput .usage-summary-value');
    for (const root of [...labels, document.querySelector('.dashboard-header__breadcrumb-current')].filter(Boolean)) {
      const walker = document.createTreeWalker(root, 4);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const translated = node.data.replace(/API 使用情况和成本/g, '接口用量和费用').replace(/\b90d\b/g, '90 天').replace(/\b1y\b/g, '1 年').replace(/\btok\/min\b/g, '词元/分钟');
        if (translated !== node.data) node.data = translated;
      }
    }
  }
  function element(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }
  function row(name, m) {
    const item = element("div", "pk-cache__row");
    const heading = element("div", "pk-cache__heading");
    heading.append(element("strong", "pk-cache__model", name), element("strong", "pk-cache__rate", pct(m.rate)));
    item.append(heading, element("div", "pk-cache__numbers", `总输入 ${fmt(m.totalInput)} · 缓存命中 ${fmt(m.cacheRead)} · 缓存写入 ${fmt(m.cacheWrite)}`));
    if (m.rate != null) {
      const bar = element("div", "pk-cache__bar");
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", `缓存命中率 ${pct(m.rate)}`);
      const fill = element("span", "pk-cache__fill");
      fill.style.width = `${m.rate * 100}%`;
      bar.append(fill); item.append(bar);
      if (m.rate < 0.05) item.append(element("p", "pk-cache__note", "这个模型几乎没命中缓存"));
    }
    return item;
  }
  function render(page) {
    let panel = page.querySelector(".pk-cache");
    if (!panel) { panel = element("section", "pk-cache"); page.append(panel); }
    const models = Array.isArray(page.usageResult?.aggregates?.byModel) ? page.usageResult.aggregates.byModel : [];
    const title = element("div", "pk-cache__title");
    title.append(element("h2", "pk-cache__heading-title", "缓存命中"), element("strong", "pk-cache__total", `合计命中率 ${pct(aggregateCacheMetrics(models).rate)}`));
    const children = [title];
    if (document.documentElement?.getAttribute("data-laolao-mode") !== "metre") children.push(element("p", "pk-cache__note", "按有缓存记录的调用计算；极少数旧记录缺字段时，网关按 0 计入。"));
    if (!models.length) children.push(element("p", "pk-cache__empty", "暂无缓存用量数据"));
    for (const model of models) children.push(row([model.provider, model.model].filter(Boolean).join(" / ") || "未知模型", cacheMetrics(model.totals)));
    panel.replaceChildren(...children);
  }
  function install(Cls) {
    if (!Cls?.prototype) return;
    const original = Cls.prototype.updated;
    Cls.prototype.updated = function (...args) {
      const result = original?.apply(this, args);
      render(this);
      polish(this);
      scheduleRefresh(this);
      return result;
    };
  }
  window.addEventListener?.('laolao:modechange', () => {
    const page = document.querySelector('openclaw-usage-page');
    if (page) render(page);
  });
  ns.usageCache = Object.freeze({...api, render, install, scheduleRefresh});
  window.customElements?.whenDefined?.("openclaw-usage-page").then(install, () => {});
})();
