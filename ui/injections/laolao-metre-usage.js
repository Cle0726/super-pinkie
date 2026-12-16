/* laolao-metre-usage —— 界面吸收计划第 27 项「用量页入口」（#96 L39），只在 Metre 生效。
 *
 * 原生控制台本来就有用量页（路由 /usage，openclaw-usage-page：按天 / 按模型的令牌和估算花费），
 * 但 Metre 侧栏展开时整条原生导航被 laolao-metre-skin.css 藏掉，命令面板的原生导航也没有它，Metre 里就没有入口。
 * 这里只在侧栏顶上加一颗「用量」，和「总谱」「筛选」同一排；点了走原生路由打开那一页，不另画一份用量页、不另取数据。
 * 路由：原生 openclaw-app-shell 的 navigate 优先（不重载页面、不断网关），老版本退回 history + popstate，
 * 和 laolao-metre-prefs.js 的「打开技能」、laolao-mode-switcher.js 一样。
 * 按键带 pk-metre-nav 类：会话列表重画时和「总谱」一样被留住；其他五个模式里 laolao-metre-board.css 统一藏掉 pk-metre-nav。
 * 不自己开定时器、不自己开 DOM 观察器、不加新的全局名：刷新只挂在 Pinkie.domWatch、会话列表事件和 popstate 上。 */
(() => {
  'use strict';
  const ns = (window.Pinkie = window.Pinkie || {});
  if (ns.metreUsage) return;

  const root = document.documentElement;
  const isMetre = () => root.getAttribute('data-laolao-mode') === 'metre';
  const CONTROLS = 'aside.sidebar .laolao-session-controls';
  const CLS = 'pk-metre-nav--usage';
  const ROUTE = 'usage';
  const onUsage = () => /^\/usage(?:[/?#]|$)/.test(String(window.location?.pathname || ''));

  function openUsage() {
    const shell = document.querySelector('openclaw-app-shell');
    const nav = [shell, shell?.context].find((o) => typeof o?.navigate === 'function');
    if (nav) { nav.navigate(ROUTE); return 'navigate'; }
    window.history.pushState({}, '', '/' + ROUTE);
    window.dispatchEvent(new PopStateEvent('popstate'));
    return 'history';
  }

  // 在用量页上时按键标成当前页（aria-current），样子和「总谱」打开态一样由 css 管。
  function paint(btn) {
    if (!btn) return;
    if (onUsage()) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }

  const placeholders = new WeakMap();
  function localizeUsage() {
    const page = document.querySelector('openclaw-usage-page');
    if (!page) return;
    const translate = value => value.replace(/openclaw/gi, '本机网关').replace(/gateway-injected/gi, '本机网关')
      .replace(/平均\s*TOKEN\s*\/\s*消息/gi, '平均词元 / 消息').replace(/\b(\d+(?:\.\d+)?)\s+tok\b/gi, '$1 词元');
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const value = translate(node.nodeValue);
      if (value !== node.nodeValue) node.nodeValue = value;
      if (isMetre() && /估算需要会话时间戳/.test(value)) node.parentElement?.setAttribute('data-pinkie-usage-explanation', '');
    }
    for (const el of page.querySelectorAll('[title],[aria-label],[placeholder]')) for (const attr of ['title', 'aria-label', 'placeholder']) {
      const old = el.getAttribute(attr); if (old != null) { const value = translate(old); if (value !== old) el.setAttribute(attr, value); }
    }
  }
  function polishPlaceholder() {
    const input = document.querySelector('openclaw-usage-page .usage-query-input');
    if (!input) return;
    const value = input.getAttribute('placeholder');
    if (isMetre()) {
      if (value && value !== '筛选会话') { placeholders.set(input, value); input.setAttribute('placeholder', '筛选会话'); }
    } else if (value === '筛选会话' && placeholders.has(input)) {
      input.setAttribute('placeholder', placeholders.get(input)); placeholders.delete(input);
    }
  }
  function ensure() {
    localizeUsage();
    polishPlaceholder();
    if (!isMetre()) return;
    const controls = document.querySelector(CONTROLS);
    if (!controls) return;
    let btn = controls.querySelector('.' + CLS);
    if (!btn) {
      btn = document.createElement('button');
      btn.className = 'pinkie-sidebar-entry pk-metre-nav ' + CLS;
      btn.type = 'button';
      btn.setAttribute('aria-label', '打开用量页：按天、按模型看令牌和估算花费');
      const label = document.createElement('span');
      label.textContent = '用量';
      btn.append(label);
      btn.addEventListener('click', () => { openUsage(); paint(btn); });
      controls.append(btn);
    }
    paint(btn);
  }

  // 原生用量页 render 里读 this.usageResult?.sessions.length，可选链只护到 usageResult：网关回的 sessions.usage 缺 sessions
  // （老网关、隔离 / 假网关回 {}）就 TypeError，页面停在「加载中」。这里在原生 willUpdate 之后（applyRouteData 会换 usageResult）
  // 把缺的 sessions 补成 []，页面就走它自己的空状态。只补这一个字段，不改别的数据；六个模式都要，不看 isMetre。
  // 页面载入前设 Pinkie.metreUsageGuardOff = true 只关这道护栏（测试反例用），侧栏「用量」入口照旧。
  function guardUsagePage(Cls) {
    if (ns.metreUsageGuardOff === true || !Cls?.prototype || Object.prototype.hasOwnProperty.call(Cls.prototype, '__pkUsageGuard')) return;
    const orig = Cls.prototype.willUpdate;
    Object.defineProperty(Cls.prototype, '__pkUsageGuard', {value: true});
    Cls.prototype.willUpdate = function pkUsageWillUpdate(changed) {
      const ret = orig ? orig.call(this, changed) : undefined;
      const r = this.usageResult;
      if (r && typeof r === 'object' && !Array.isArray(r.sessions)) this.usageResult = {...r, sessions: []};
      return ret;
    };
  }
  window.customElements?.whenDefined?.('openclaw-usage-page').then(guardUsagePage, () => {});

  window.addEventListener('laolao:sessions-changed', () => setTimeout(ensure, 0));
  window.addEventListener('laolao:modechange', ensure);
  window.addEventListener('popstate', () => setTimeout(ensure, 0));
  window.Pinkie?.domWatch?.poll?.(ensure, 1500);
  ensure();

  ns.metreUsage = Object.freeze({ROUTE, ensure, openUsage, onUsage, guardUsagePage});
})();
