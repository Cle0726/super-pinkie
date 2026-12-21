/* K7-1d：「从 GitHub 安装」技能卡片。
 *
 * 接 K7-1c 的三个网关方法（services/mode-architecture/rich-runtime.mjs）：
 *   pinkie.skills.installPreview({url})            → {token, files, skills, mcp, warnings, mcpWarnings}
 *   pinkie.skills.installConfirm({token, skills, mcp}) → {ok, installed, mcpInstalled}
 *   pinkie.skills.installCancel({token})           → {ok}
 * 预览只读清单，用户点「安装」才真正复制文件；脚本行单独标出来。
 * 界面文字只有标签、按钮、报错：不加说明段落、副标题、灰色提示。
 * 不新增观察器与定时器：挂在原生技能页 /skills（openclaw-skills-page）顶上，
 * 页面是原生路由画的，用 window.Pinkie.domWatch.poll 看它什么时候出来（同一个轮询库，不算新观察器）。
 */
(() => {
  'use strict';
  const ns = (window.Pinkie = window.Pinkie || {});
  if (ns.skillInstall) return;
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const request = (method, params, timeout = 120000) => typeof window.__laolaoSidebar?.gwRequest === 'function'
    ? window.__laolaoSidebar.gwRequest(method, params, timeout)
    : Promise.reject(new Error('还没连上碧琪，稍等一下再试。'));

  function card(parent, before = null) {
    const section = node('section', 'pk-skill-install');
    const header = node('header', 'pk-skill-install__head');
    const icon = node('span', 'pk-skill-install__icon', '⤓');
    icon.setAttribute('aria-hidden', 'true');
    header.append(icon, node('h3', 'pk-skill-install__title', '从 GitHub 安装'));
    section.append(header);
    // 放在原生「技能」大卡片上面：同一层容器、同样的左右边距，跟着它对齐。
    if (before && before.parentElement === parent) parent.insertBefore(section, before);
    else parent.append(section);
    return section;
  }

  function row(parent, label) {
    const line = node('div', 'pk-skill-install__row');
    const tag = node('span', 'pk-skill-install__label', label);
    line.append(tag);
    parent.append(line);
    return line;
  }

  function button(label, kind) {
    const b = node('button', 'pk-skill-install__' + kind, label);
    b.type = 'button';
    return b;
  }

  function status(parent) {
    const p = node('p', 'pk-skill-install__status');
    p.setAttribute('aria-live', 'polite');
    parent.append(p);
    return p;
  }

  const say = (el, text, state = '') => { el.textContent = text || ''; el.dataset.state = state; };

  function build(section) {
    const urlRow = row(section, '仓库地址');
    const url = node('input', 'pk-skill-install__url');
    url.type = 'text';
    url.placeholder = 'https://github.com/<所有者>/<仓库>';
    url.autocomplete = 'off';
    url.spellcheck = false;
    urlRow.append(url);

    const actions = node('div', 'pk-skill-install__actions');
    const preview = button('预览', 'preview');
    const confirm = button('安装', 'confirm');
    const cancel = button('取消', 'cancel');
    confirm.hidden = true;
    cancel.hidden = true;
    actions.append(preview, confirm, cancel);
    section.append(actions);

    const out = status(section);
    const files = node('ul', 'pk-skill-install__files');
    const picks = node('div', 'pk-skill-install__picks');
    const warnings = node('ul', 'pk-skill-install__files');
    warnings.setAttribute('aria-label', 'MCP 预览警告');
    section.append(files, picks, warnings);
    return {url, preview, confirm, cancel, out, files, picks, warnings};
  }

  function renderFiles(ui, list) {
    ui.files.replaceChildren(...list.map(file => {
      const li = node('li', 'pk-skill-install__file' + (file.isScript ? ' pk-skill-install__file--script' : ''));
      li.append(node('span', 'pk-skill-install__path', file.path));
      if (file.isScript) {
        const badge = node('span', 'pk-skill-install__badge', '脚本');
        badge.setAttribute('aria-hidden', 'true');
        li.append(badge);
      }
      return li;
    }));
  }

  function renderPicks(ui, skills, servers) {
    const counts = new Map();
    for (const {name} of skills) counts.set(name, (counts.get(name) || 0) + 1);
    const rowFor = (name, title, checked, dir = '', mcp = false) => {
      const label = node('label', 'pk-skill-install__pick-row');
      const box = node('input', 'pk-skill-install__pick');
      box.type = 'checkbox';
      box.checked = checked;
      box.value = name;
      if (dir) box.dataset.dir = dir;
      if (mcp) box.dataset.kind = 'mcp';
      label.append(box, node('span', 'pk-skill-install__pick-name', title));
      return label;
    };
    ui.picks.replaceChildren(...skills.map(skill => {
      const dir = counts.get(skill.name) > 1 ? skill.dir : '';
      return rowFor(skill.name, dir ? skill.name + ' · ' + dir : skill.name, true, dir);
    }), ...servers.map(({name}) => rowFor(name, 'MCP · ' + name, false, '', true)));
  }

  // 挂载点：优先用页面标题下面那块原生容器（.settings-workspace__body），把卡片插到原生「技能」
  // 大卡片前面；老版本页面没有这个结构时退回页面根节点、追加在后面。
  function slotFor(page) {
    const body = page.querySelector('.settings-workspace__body');
    if (body) {
      const nativeCard = [...body.children].find(child => String(child.tagName).toLowerCase() === 'section' && child.classList.contains('card'));
      return {parent: body, before: nativeCard || null};
    }
    return {parent: page, before: null};
  }

  function mount(target) {
    if (!target || target.querySelector('.pk-skill-install')) return;
    const slot = slotFor(target);
    const section = card(slot.parent, slot.before);
    const ui = build(section);
    let token = '', url = ui.url.value.trim(), revision = 0;

    const reset = () => {
      token = '';
      ui.files.replaceChildren();
      ui.picks.replaceChildren();
      ui.warnings.replaceChildren();
      ui.confirm.hidden = true;
      ui.cancel.hidden = true;
    };

    const checked = () => [...ui.picks.querySelectorAll('.pk-skill-install__pick')].filter(box => box.checked);
    const updateInstall = () => { ui.confirm.disabled = ui.preview.disabled || !token || !checked().length; };
    ui.picks.addEventListener('change', updateInstall);
    const busy = (on) => {
      ui.preview.disabled = on;
      ui.cancel.disabled = on;
      updateInstall();
    };

    const discard = (key) => {
      if (key) void request('pinkie.skills.installCancel', {token: key}).catch(() => {});
    };
    ui.url.addEventListener('input', () => {
      const next = ui.url.value.trim();
      if (next === url) return;
      url = next;
      revision++;
      discard(token);
      reset();
      say(ui.out, '', '');
    });

    ui.preview.addEventListener('click', async () => {
      if (ui.preview.disabled) return;
      discard(token);
      reset();
      const requestedUrl = url = ui.url.value.trim();
      const requestedRevision = revision;
      const isCurrent = () => requestedRevision === revision && requestedUrl === ui.url.value.trim() && section.isConnected;
      say(ui.out, '正在预览…', 'busy');
      busy(true);
      try {
        const result = await request('pinkie.skills.installPreview', {url: requestedUrl});
        if (!isCurrent()) { discard(result.token); return; }
        token = result.token || '';
        renderFiles(ui, result.files || []);
        const skills = result.skills || [];
        const servers = result.mcp || [];
        renderPicks(ui, skills, servers);
        ui.warnings.replaceChildren(...(result.mcpWarnings || []).map(warning => node('li', 'pk-skill-install__file', warning)));
        ui.confirm.hidden = !skills.length && !servers.length;
        ui.cancel.hidden = false;
        if (ui.confirm.hidden) say(ui.out, '这个仓库里没有找到技能或 MCP 服务。', 'error');
        else say(ui.out, '', '');
      } catch (error) {
        if (isCurrent()) say(ui.out, error?.message || '预览没有完成，再试一次。', 'error');
      } finally {
        busy(false);
      }
    });

    ui.confirm.addEventListener('click', async () => {
      if (ui.confirm.disabled || !token) return;
      const selected = checked();
      if (!selected.length) return;
      const skillPicks = selected.filter(box => box.dataset.kind !== 'mcp');
      const skills = skillPicks.map(box => box.dataset.dir ? {name: box.value, dir: box.dataset.dir} : box.value);
      const mcp = selected.filter(box => box.dataset.kind === 'mcp').map(box => box.value);
      say(ui.out, '正在安装…', 'busy');
      ui.url.readOnly = true;
      busy(true);
      try {
        const result = await request('pinkie.skills.installConfirm', {token, skills, ...(mcp.length ? {mcp} : {})});
        const installed = result.installed || skillPicks.map(box => box.value);
        const mcpInstalled = result.mcpInstalled || [];
        const receipt = [installed.length && '已安装：' + installed.join('、'),
          mcpInstalled.length && '已安装 MCP：' + mcpInstalled.join('、')].filter(Boolean);
        reset();
        say(ui.out, receipt.join('；'), 'ok');
      } catch (error) {
        discard(token);
        reset();
        say(ui.out, error?.message || '安装没有完成，再试一次。', 'error');
      } finally {
        ui.url.readOnly = false;
        busy(false);
      }
    });

    ui.cancel.addEventListener('click', async () => {
      if (ui.cancel.disabled) return;
      const old = token;
      reset();
      say(ui.out, '', '');
      if (!old) return;
      busy(true);
      try { await request('pinkie.skills.installCancel', {token: old}); }
      catch {}
      finally { busy(false); }
    });

    return {section, reset};
  }

  ns.skillInstall = {mount};
  // 原生技能页是客户端路由画的，进出 /skills 都会重建节点；用同一个 domWatch 轮询看它出来没有，已有卡片就不重复挂。
  // Share the native skills replacement table across modes.
  const SKILLS = {'All': '全部', 'Ready': '可用', 'Needs Setup': '待配置', 'Disabled': '已停用', 'Enabled': '已启用', 'Blocked': '已拦下', 'Unavailable': '本地技能', 'Pending': '等待中', 'Review': '查看', 'Clean': '无风险', 'Install': '安装', 'Installing…': '正在安装…', 'Acknowledge risk and install': '知道风险，仍然安装', 'shown': '个', 'Installed skills and their status.': '已装的技能和状态。', 'Filter installed skills': '筛选已装技能', 'Search ClawHub skills…': '搜索 ClawHub 技能…', 'Search and install skills from the registry': '从技能库搜索并安装', 'Not connected to gateway.': '未连接网关', 'No skills found.': '没有找到技能。', 'No skills found on ClawHub.': 'ClawHub 上没有找到。', 'Skill not found.': '没有这个技能。', 'ClawHub link invalid': 'ClawHub 链接无效', 'Missing requirements': '缺少依赖', 'Refreshing…': '正在刷新…', 'Searching…': '正在搜索…', 'Full security report': '完整安全报告', 'Source:': '来源：', 'Loading Skill Card...': '正在载入技能卡…', 'Skill Card not loaded.': '技能卡没载入。', 'Built-in Skills': '内置技能', 'Workspace Skills': '工作区技能', 'Extra Skills': '额外技能', 'Other Skills': '其他技能', 'Installed Skills': '已装技能', 'unrestricted (default)': '不限（默认）'};
  function translated(text) {
    if (!text) return text;
    const trimmed = text.trim();
    const count = trimmed.match(/^(\d+)\s+shown$/);
    const next = count ? `显示 ${count[1]} 个` : (SKILLS[trimmed] || trimmed);
    return text.replace(trimmed, next).replace(/\(default\)/gi, '（默认）').replace(/ClawHub/gi, '技能库').replace(/OpenClaw/gi, '网关');
  }
  function localize(page) {
    if (typeof document.createTreeWalker !== 'function') return;
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const value = translated(node.nodeValue);
      if (value !== node.nodeValue) node.nodeValue = value;
    }
    for (const select of page.querySelectorAll('select')) {
      const options = [...select.options];
      const names = options.map(option => option.textContent.replace(/ · [^·]+$/, '').trim());
      options.forEach((option, index) => {
        if (names.filter(name => name === names[index]).length > 1 && option.value && option.value !== names[index]) {
          const label = `${names[index]} · ${option.value}`;
          if (option.textContent !== label) option.textContent = label;
        }
      });
    }
    // Lit can split the count and its suffix into separate text nodes.
    for (const counter of page.querySelectorAll('.filters .muted')) {
      if (!/^\d+\s*个$/.test(counter.textContent.trim())) continue;
      const words = document.createTreeWalker(counter, NodeFilter.SHOW_TEXT);
      for (let node; (node = words.nextNode());) {
        if (/^\s*\d+\s*$/.test(node.nodeValue)) { node.nodeValue = node.nodeValue.replace(/\d+/, n => `显示 ${n}`); break; }
      }
    }
    for (const el of page.querySelectorAll('[title],[aria-label],[placeholder]')) {
      for (const name of ['title', 'aria-label', 'placeholder']) {
        const old = el.getAttribute(name);
        if (old != null) { const value = translated(old); if (value !== old) el.setAttribute(name, value); }
      }
    }
  }
  const PAGE = 'openclaw-skills-page';
  const ensure = () => { const page = document.querySelector(PAGE); if (!page) return; if (!page.querySelector('.pk-skill-install')) mount(page); localize(page); };
  window.Pinkie?.domWatch?.poll(ensure, 1000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensure, {once: true}); else ensure();
})();
