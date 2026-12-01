/* K7-1d：「从 GitHub 安装」技能卡片。
 *
 * 接 K7-1c 的三个网关方法（services/mode-architecture/rich-runtime.mjs）：
 *   pinkie.skills.installPreview({url})            → {token, files:[{path,size,isScript}], skills:[{name,description,dir,…}], warnings}
 *   pinkie.skills.installConfirm({token, skills})  → {ok, installed:[名字]}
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
    section.append(files, picks);
    return {url, preview, confirm, cancel, out, files, picks};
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

  function renderPicks(ui, skills) {
    ui.picks.replaceChildren(...skills.map(skill => {
      const label = node('label', 'pk-skill-install__pick-row');
      const box = node('input', 'pk-skill-install__pick');
      box.type = 'checkbox';
      box.checked = true;
      box.value = skill.name;
      label.append(box, node('span', 'pk-skill-install__pick-name', skill.name));
      return label;
    }));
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
    let token = '';

    const reset = () => {
      token = '';
      ui.files.replaceChildren();
      ui.picks.replaceChildren();
      ui.confirm.hidden = true;
      ui.cancel.hidden = true;
    };

    const busy = (on) => {
      ui.preview.disabled = on;
      ui.confirm.disabled = on;
      ui.cancel.disabled = on;
    };

    ui.preview.addEventListener('click', async () => {
      if (ui.preview.disabled) return;
      reset();
      say(ui.out, '正在预览…', 'busy');
      busy(true);
      try {
        const result = await request('pinkie.skills.installPreview', {url: ui.url.value.trim()});
        token = result.token || '';
        renderFiles(ui, result.files || []);
        renderPicks(ui, result.skills || []);
        ui.confirm.hidden = !(result.skills || []).length;
        ui.cancel.hidden = false;
        say(ui.out, '', '');
        if (!(result.skills || []).length) say(ui.out, '这个仓库里没有找到技能。', 'error');
      } catch (error) {
        say(ui.out, error?.message || '预览没有完成，再试一次。', 'error');
      } finally {
        busy(false);
      }
    });

    ui.confirm.addEventListener('click', async () => {
      if (ui.confirm.disabled || !token) return;
      const skills = [...ui.picks.querySelectorAll('.pk-skill-install__pick')]
        .filter(box => box.checked).map(box => box.value);
      if (!skills.length) { say(ui.out, '请选择要安装的技能。', 'error'); return; }
      say(ui.out, '正在安装…', 'busy');
      busy(true);
      try {
        const result = await request('pinkie.skills.installConfirm', {token, skills});
        const installed = result.installed || skills;
        reset();
        say(ui.out, '已安装：' + installed.join('、'), 'ok');
      } catch (error) {
        say(ui.out, error?.message || '安装没有完成，再试一次。', 'error');
      } finally {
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
  const PAGE = 'openclaw-skills-page';
  const ensure = () => { const page = document.querySelector(PAGE); if (page && !page.querySelector('.pk-skill-install')) mount(page); };
  window.Pinkie?.domWatch?.poll(ensure, 1000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensure, {once: true}); else ensure();
})();
