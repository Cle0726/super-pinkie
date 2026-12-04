/* Metre 引擎菜单：模型子菜单最底下那一行「用谁的模型」（用户 11-25：「对其他的也可以，比如 Codex」）。
 * - 能切的几家（引擎清单每行的 switchable.to）：一行「改用碧琪模型」，点了直接进那一家「碧琪模型」那一行的模型列表。
 * - 「碧琪模型」那一行反过来：一行「改回我自己的账号」。
 * - 不能切的几家：这一行灰掉（aria-disabled，点了不动），下面写一句为什么（switchable.why，引擎服务给的，不出现引擎服务的名字）。
 * 主文件 laolao-metre-engine.js 顶在行数例外上，画法放这里：主文件画完模型列表就在菜单里发一个 pk-eng-upstream 事件，
 * 带上这一行、整张引擎清单和「打开某一行的模型列表」的办法；这里接住，往菜单末尾加一行。不加全局名。
 */
(() => {
  'use strict';
  const LABEL = '本机网关';
  const esc = text => String(text ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));

  // K5-2 真机走查（W13）：外部引擎的模型在底栏和菜单里显示原始配置 ID
  // （mm/aws-quick/claude-opus-4-6-20260514，被截成 mm/aws-quick/claude-opus-…）。
  // 只美化**显示**：去掉 mm/aws-quick 这类 provider 前缀、去掉 20xxxxxx 日期尾巴、
  // 版本号连字符转点号（复用 laolao-model-name-util.js 的 joinVersionDigits，和模型选择器同一套规则）。
  // 发给后端的 modelId 仍是原始 slug，一个字不改。
  const ACRONYM = {gpt: 'GPT', glm: 'GLM', oss: 'OSS', ai: 'AI'};
  function modelLabel(slug) {
    const base = String(slug || '').trim().split('/').at(-1);
    if (!base) return '';
    const parts = base.replace(/-\d{8}$/, '').split('-').filter(Boolean);
    const merged = window.Pinkie?.modelNameUtil?.joinVersionDigits?.(parts) || parts;
    return merged.map(part => (/^\d/.test(part) ? part : (ACRONYM[part.toLowerCase()] || part.charAt(0).toUpperCase() + part.slice(1)))).join(' ').trim();
  }
  (window.Pinkie = window.Pinkie || {}).metreEngineUpstream = Object.freeze({modelLabel});

  function item(name, note, off = false) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'pk-eng-menu__item pk-eng-menu__item--upstream' + (off ? ' pk-eng-menu__item--dim' : '');
    node.setAttribute('role', 'menuitem');
    node.innerHTML = `<span class="pk-eng-menu__name">${esc(name)}</span>${note ? `<span class="pk-eng-menu__note">${esc(note).replace(/(?:API )?密钥/g, '<span style="white-space:nowrap">$&</span>')}</span>` : ''}`;
    if (off) { node.setAttribute('aria-disabled', 'true'); node.tabIndex = -1; }   // 还是 button：WebKit 的 Option+Tab 会停在灰行上（#127）
    return node;
  }

  document.addEventListener('pk-eng-upstream', event => {
    const {row, rows = [], go} = event.detail || {};
    const menu = event.target;
    if (!row || typeof go !== 'function' || !(menu instanceof Element)) return;
    if (row.upstream === 'pinkie') {
      // 「碧琪模型」那一行：回到这一家自己的默认账号那一行。
      const own = rows.find(other => other.id === row.driver);
      if (!own) return;
      const back = item('改回我自己的账号', '');
      back.onclick = () => go(own.id);
      menu.append(back);
      return;
    }
    const {to, why} = row.switchable || {};
    if (to) {
      const target = rows.find(other => other.id === to);
      const next = item(`改用${LABEL}`, target ? '' : `${LABEL}那一行还没准备好`);
      next.onclick = () => go(to);
      menu.append(next);
      return;
    }
    // 不能切：灰掉、写原因。没给原因（老版本的引擎清单没有 switchable）就不画，不瞎猜。
    if (why) menu.append(item(`改用${LABEL}`, `用不了：${why}`, true));
  });
})();
