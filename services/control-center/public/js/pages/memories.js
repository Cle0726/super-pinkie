// 会员 MD 记忆可视化工作台：按会员与 6 大模式查看、编辑、Markdown 实时预览、差异对比、版本回滚、整库快照备份与导入导出。
import { api } from '../api.js';
import { h, icon, load, empty, toast, confirm, attempt, modal, loading, failed, segmented } from '../ui.js';
import { ago, date, int } from '../fmt.js';

const MODE_LABELS = { chat: '唠嗑', project: '项目', ideas: '想法', learning: '学习', none: '无限制', metre: 'Metre' };
const SOURCE_LABELS = { sync: '桌面同步', console: '中控台编辑', import: '导入', rollback: '已回滚' };
const ACTION_LABELS = { create: '新建', edit: '编辑', sync: '同步', import: '导入', delete: '删除留档', rollback: '回滚' };
const KIND_LABELS = { manual: '手动备份', pre_rollback: '回滚前保护', pre_import: '导入前保护', sync: '同步快照', auto: '自动备份' };

const fmtBytes = (n) => {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(2)} MB`;
};

const fmtTime = (ms) => {
  if (!ms) return '从未';
  const d = new Date(ms);
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// 安全纯 DOM Markdown 渲染（零 innerHTML，防 XSS）
function renderInline(text) {
  const nodes = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0, m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('`')) nodes.push(h('code', null, tok.slice(1, -1)));
    else if (tok.startsWith('**')) nodes.push(h('strong', null, tok.slice(2, -2)));
    else nodes.push(h('em', null, tok.slice(1, -1)));
    last = re.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function renderMarkdown(raw) {
  const wrap = h('div', { class: 'md-preview' });
  const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) { codeLines.push(lines[i]); i++; }
      i++;
      wrap.append(h('pre', null, h('code', null, codeLines.join('\n'))));
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      wrap.append(h(`h${heading[1].length + 1}`, null, renderInline(heading[2])));
      i++;
      continue;
    }
    if (/^---+$|^\*\*\*+$/.test(line.trim())) { wrap.append(h('hr')); i++; continue; }
    if (/^>\s?/.test(line)) {
      const qlines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { qlines.push(lines[i].replace(/^>\s?/, '')); i++; }
      wrap.append(h('blockquote', null, renderInline(qlines.join(' '))));
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(h('li', null, renderInline(lines[i].replace(/^\s*[-*+]\s+/, ''))));
        i++;
      }
      wrap.append(h('ul', null, items));
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(h('li', null, renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))));
        i++;
      }
      wrap.append(h('ol', null, items));
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>\s?|\s*[-*+]\s|\s*\d+\.\s|---+$|\*\*\*+$)/.test(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    wrap.append(h('p', null, renderInline(para.join(' '))));
  }
  if (!wrap.childNodes.length) wrap.append(h('p', { class: 'faint' }, '（空白文档）'));
  return wrap;
}

// 轻量行级 Diff（对大文件做安全上限保护）
function lineDiff(oldText, newText) {
  const a = String(oldText ?? '').replace(/\r\n/g, '\n').split('\n');
  const b = String(newText ?? '').replace(/\r\n/g, '\n').split('\n');
  if (a.length * b.length > 250_000) {
    const out = [];
    const max = Math.max(a.length, b.length);
    for (let i = 0; i < max; i++) {
      if (a[i] === b[i]) out.push({ kind: 'same', line: a[i] ?? '' });
      else {
        if (i < a.length) out.push({ kind: 'del', line: a[i] });
        if (i < b.length) out.push({ kind: 'add', line: b[i] });
      }
    }
    return out;
  }
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ kind: 'same', line: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ kind: 'del', line: a[i] }); i++; }
    else { out.push({ kind: 'add', line: b[j] }); j++; }
  }
  while (i < n) out.push({ kind: 'del', line: a[i++] });
  while (j < m) out.push({ kind: 'add', line: b[j++] });
  return out;
}

function showDiffModal({ title, oldLabel, newLabel, oldText, newText, onRollback }) {
  const rows = lineDiff(oldText, newText);
  const changed = rows.filter((r) => r.kind !== 'same').length;
  const body = h('div', { class: 'diff-wrap' },
    h('p', { class: 'confirm-detail' }, `${oldLabel} → ${newLabel}（共 ${changed} 行差异）`),
    h('div', { class: 'diff-box' },
      rows.map((r) => h('div', { class: `diff-line diff-${r.kind}` },
        h('i', null, r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : ' '),
        h('span', null, r.line || ' '),
      )),
    ),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn quiet', onclick: () => view.close() }, '关闭'),
      onRollback && h('button', { type: 'button', class: 'btn solid', onclick: async () => { view.close(); await onRollback(); } }, icon('history'), '回滚到此版本'),
    ),
  );
  const view = modal({ title, className: 'wide-sheet', body });
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function detectModeFromPath(rel, fallback) {
  const s = String(rel || '').replace(/\\/g, '/');
  const m = /(?:^|\/)(?:workspace-(project|thinking|learning|unrestricted|metre)|(chat|project|ideas|learning|none|metre))\/(.+)$/i.exec(s);
  if (m) {
    const rawMode = (m[1] || m[2] || '').toLowerCase();
    const mapped = rawMode === 'thinking' ? 'ideas' : rawMode === 'unrestricted' ? 'none' : rawMode;
    return { mode: MODE_LABELS[mapped] ? mapped : fallback, path: m[3] };
  }
  const ws = /(?:^|\/)workspace\/(.+)$/i.exec(s);
  if (ws) return { mode: 'chat', path: ws[1] };
  return { mode: fallback, path: s.replace(/^\/+/, '') };
}

export function memories(host, { alive, arg }) {
  let membersList = [];
  let activeMemberId = arg ? Number(arg) : 0;
  let memberData = null; // { member, files, backups, deleted, sync, modes, templates }
  let activeMode = 'all';
  let fileQuery = '';
  let selectedKey = null; // `${mode}::${path}`
  let activeFile = null;  // { file, revisions }
  let draftContent = '';
  let dirty = false;
  let viewMode = 'split'; // 'edit' | 'preview' | 'split'
  let sideTab = 'history'; // 'history' | 'backups'

  const memberSelect = h('select', { class: 'mem-member-select', 'aria-label': '选择会员' });
  const syncBadge = h('span', { class: 'badge' }, '未选择');
  const headActions = h('div', { class: 'mem-head-actions' });
  const modeBar = h('div', { class: 'chips filters mem-modes', role: 'group', 'aria-label': '按模式筛选' });
  const workArea = h('div', { class: 'mem-stage' });

  host.append(
    h('div', { class: 'page-head' },
      h('h1', null, '会员记忆'),
      memberSelect,
      syncBadge,
      headActions,
    ),
    modeBar,
    workArea,
  );

  const memberById = (id) => membersList.find((m) => m.id === id) || null;
  const activeMember = () => memberById(activeMemberId);

  function paintMemberSelect() {
    memberSelect.replaceChildren(
      ...membersList.map((m) => h('option', { value: String(m.id) },
        `${m.displayName} (${m.username}) · ${m.fileCount} 份 / ${m.backupCount} 备份`,
      )),
    );
    if (activeMemberId) memberSelect.value = String(activeMemberId);
  }

  function paintHeaderActions() {
    const m = activeMember();
    headActions.replaceChildren(
      h('button', { type: 'button', class: 'btn small solid', disabled: !m, onclick: openCreateDialog }, icon('plus'), '新建 MD'),
      h('button', { type: 'button', class: 'btn small', disabled: !m, onclick: openImportDialog }, icon('upload'), '导入'),
      h('button', { type: 'button', class: 'btn small', disabled: !m, onclick: openBackupDialog }, icon('save'), '立即备份'),
      h('button', { type: 'button', class: 'btn small quiet', disabled: !m || !memberData?.files?.length, onclick: () => { window.location.href = `api/memories/${activeMemberId}/export.zip`; } }, icon('download'), '导出 ZIP'),
      h('button', { type: 'button', class: 'btn small quiet', disabled: !m || !memberData?.files?.length, onclick: async () => {
        const res = await attempt(api.get(`memories/${activeMemberId}/export`));
        if (res.ok) downloadJson(`pinkie-memory-${m.username}.json`, res.data);
      } }, 'JSON'),
    );
    const sync = memberData?.sync;
    if (!m) { syncBadge.className = 'badge'; syncBadge.textContent = '无会员'; return; }
    if (sync?.pendingPull) { syncBadge.className = 'badge bad'; syncBadge.textContent = '待客户端同步'; }
    else if (sync?.lastPushAt || sync?.lastPullAt) { syncBadge.className = 'badge'; syncBadge.textContent = `最近同步 ${ago(Math.max(sync.lastPushAt, sync.lastPullAt))}`; }
    else { syncBadge.className = 'badge'; syncBadge.textContent = '云端托管'; }
  }

  function paintModeBar() {
    const files = memberData?.files || [];
    const modes = [['all', '全部'], ...Object.entries(MODE_LABELS)];
    modeBar.replaceChildren(...modes.map(([id, label]) => {
      const n = id === 'all' ? files.length : files.filter((f) => f.mode === id).length;
      return h('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(activeMode === id),
        onclick: () => { activeMode = id; paintWorkbench(); },
      }, label, h('b', null, String(n)));
    }));
  }

  async function selectMember(id, { updateHash = true } = {}) {
    if (!id) return;
    if (dirty && !(await confirm({ title: '有未保存修改', detail: '切换会员会丢弃当前未保存的草稿，继续吗？', action: '继续切换' }))) {
      memberSelect.value = String(activeMemberId);
      return;
    }
    activeMemberId = Number(id);
    dirty = false;
    selectedKey = null;
    activeFile = null;
    if (updateHash && location.hash !== `#/memories/${activeMemberId}`) {
      history.replaceState(null, '', `#/memories/${activeMemberId}`);
    }
    workArea.replaceChildren(loading());
    try {
      const data = await api.get(`memories/${activeMemberId}`);
      if (!alive()) return;
      memberData = data;
      // 更新下拉里的计数
      const row = memberById(activeMemberId);
      if (row) { row.fileCount = data.files.length; row.backupCount = data.backups.length; row.pendingPull = data.sync?.pendingPull; }
      paintMemberSelect();
      paintHeaderActions();
      paintModeBar();
      if (data.files.length) {
        const first = data.files[0];
        await openFile(first.mode, first.path, { skipConfirm: true });
      } else {
        paintWorkbench();
      }
    } catch (error) {
      if (error.status !== 401) workArea.replaceChildren(failed(error, () => selectMember(activeMemberId, { updateHash: false })));
    }
  }

  async function openFile(mode, filePath, { skipConfirm = false } = {}) {
    if (!skipConfirm && dirty && !(await confirm({ title: '有未保存修改', detail: '切换文件会丢弃未保存内容，继续吗？', action: '丢弃并切换' }))) return;
    selectedKey = `${mode}::${filePath}`;
    dirty = false;
    const res = await attempt(api.get(`memories/${activeMemberId}/file?mode=${encodeURIComponent(mode)}&path=${encodeURIComponent(filePath)}`));
    if (!alive()) return;
    if (!res.ok) { paintWorkbench(); return; }
    activeFile = res.data;
    draftContent = activeFile.file?.content ?? '';
    paintWorkbench();
  }

  async function refreshMember(keepSelection = true) {
    const prevKey = keepSelection ? selectedKey : null;
    const data = await api.get(`memories/${activeMemberId}`);
    if (!alive()) return;
    memberData = data;
    const row = memberById(activeMemberId);
    if (row) { row.fileCount = data.files.length; row.backupCount = data.backups.length; row.pendingPull = data.sync?.pendingPull; }
    paintMemberSelect();
    paintHeaderActions();
    paintModeBar();
    if (prevKey) {
      const [m, p] = prevKey.split('::');
      if (data.files.some((f) => f.mode === m && f.path === p)) {
        await openFile(m, p, { skipConfirm: true });
        return;
      }
    }
    if (data.files.length) await openFile(data.files[0].mode, data.files[0].path, { skipConfirm: true });
    else { selectedKey = null; activeFile = null; draftContent = ''; dirty = false; paintWorkbench(); }
  }

  function openCreateDialog() {
    const templates = memberData?.templates || [];
    const modeSel = h('select', null, Object.entries(MODE_LABELS).map(([k, v]) => h('option', { value: k }, `${v} (${k})`)));
    modeSel.value = activeMode === 'all' ? 'chat' : activeMode;
    const tplSel = h('select', null, h('option', { value: '' }, '自定义路径…'), templates.map((t, idx) => h('option', { value: String(idx) }, t.label)));
    const pathInput = h('input', { required: true, placeholder: '例如 USER.md 或 memory/2026-12-26.md', autocomplete: 'off' });
    const contentInput = h('textarea', { rows: '8', placeholder: '# 标题\n\n写下记忆内容…' });
    const err = h('p', { class: 'form-error', role: 'alert' });
    tplSel.addEventListener('change', () => {
      const t = templates[Number(tplSel.value)];
      if (!t) return;
      pathInput.value = t.path;
      if (!contentInput.value.trim()) contentInput.value = t.content;
      if (t.path.startsWith('roles/')) modeSel.value = 'metre';
    });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '创建并打开');
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        submit.disabled = true;
        try {
          const mode = modeSel.value, p = pathInput.value.trim();
          await api.put(`memories/${activeMemberId}/file`, { mode, path: p, content: contentInput.value, note: '新建记忆文件' });
          view.close();
          toast(`已创建 [${MODE_LABELS[mode]}] ${p}`);
          await refreshMember(false);
          await openFile(mode, p, { skipConfirm: true });
        } catch (ex) { err.textContent = ex.message; }
        finally { submit.disabled = false; }
      },
    },
    h('label', { class: 'field' }, h('span', null, '模式'), modeSel),
    h('label', { class: 'field' }, h('span', null, '快捷模板'), tplSel),
    h('label', { class: 'field' }, h('span', null, '文件路径'), pathInput),
    h('label', { class: 'field top' }, h('span', null, '初始内容'), contentInput),
    err,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => view.close() }, '取消'), submit));
    const view = modal({ title: `为 ${activeMember()?.displayName} 新建 MD 记忆`, body: form });
  }

  function openBackupDialog() {
    const labelInput = h('input', { placeholder: '例如：帮用户修复偏好前备份', autocomplete: 'off', autofocus: true });
    const modeSel = h('select', null, h('option', { value: 'all' }, '全部 6 个模式（推荐）'), Object.entries(MODE_LABELS).map(([k, v]) => h('option', { value: k }, `仅 ${v} 模式`)));
    const err = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, icon('save'), '立即备份');
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        submit.disabled = true;
        try {
          const b = await api.post(`memories/${activeMemberId}/backups`, { label: labelInput.value.trim(), mode: modeSel.value });
          view.close();
          sideTab = 'backups';
          toast(`已创建备份「${b.label}」（${b.fileCount} 份文件）`);
          await refreshMember(true);
        } catch (ex) { err.textContent = ex.message; }
        finally { submit.disabled = false; }
      },
    },
    h('label', { class: 'field' }, h('span', null, '备份备注'), labelInput),
    h('label', { class: 'field' }, h('span', null, '备份范围'), modeSel),
    err,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => view.close() }, '取消'), submit));
    const view = modal({ title: '创建整库记忆备份', body: form });
  }

  function openImportDialog() {
    const modeSel = h('select', null, Object.entries(MODE_LABELS).map(([k, v]) => h('option', { value: k }, `${v} (${k})`)));
    modeSel.value = activeMode === 'all' ? 'chat' : activeMode;
    const fileInput = h('input', { type: 'file', multiple: true, accept: '.md,.markdown,.txt,.json' });
    const replaceChk = h('input', { type: 'checkbox' });
    const noteInput = h('input', { placeholder: '例如：导入用户发来的 workspace 记忆', autocomplete: 'off' });
    const summary = h('p', { class: 'confirm-detail' }, '支持一次选多个 .md/.txt 文件，或直接导入之前导出的 JSON 备份包（导入前自动创建保护备份）。');
    const err = h('p', { class: 'form-error', role: 'alert' });
    let staged = [];
    fileInput.addEventListener('change', async () => {
      err.textContent = '';
      staged = [];
      for (const f of fileInput.files || []) {
        const text = await f.text();
        if (f.name.endsWith('.json')) {
          try {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed?.files)) {
              for (const item of parsed.files) staged.push({ mode: item.mode || modeSel.value, path: item.path, content: String(item.content ?? '') });
              continue;
            }
          } catch {}
        }
        const rel = f.webkitRelativePath || f.name;
        const guess = detectModeFromPath(rel, modeSel.value);
        staged.push({ mode: guess.mode, path: guess.path, content: text });
      }
      summary.textContent = staged.length ? `已解析 ${staged.length} 份文件：${staged.slice(0, 4).map((x) => `[${MODE_LABELS[x.mode] || x.mode}] ${x.path}`).join('、')}${staged.length > 4 ? '…' : ''}` : '未选中有效文件。';
    });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, icon('upload'), '开始导入');
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!staged.length) { err.textContent = '请先选择 .md 文件或备份 JSON。'; return; }
        err.textContent = '';
        submit.disabled = true;
        try {
          const out = await api.post(`memories/${activeMemberId}/import`, {
            files: staged, mode: modeSel.value, replace: replaceChk.checked, note: noteInput.value.trim(),
          });
          view.close();
          toast(`导入完成：写入 ${out.imported} 份，未变 ${out.unchanged} 份${out.skipped?.length ? `，跳过 ${out.skipped.length} 份` : ''}`);
          await refreshMember(false);
        } catch (ex) { err.textContent = ex.message; }
        finally { submit.disabled = false; }
      },
    },
    h('label', { class: 'field' }, h('span', null, '默认模式'), modeSel),
    h('label', { class: 'field' }, h('span', null, '选择文件'), fileInput),
    h('label', { class: 'field' }, h('span', null, '导入备注'), noteInput),
    h('label', { class: 'mem-check-line' }, replaceChk, h('span', null, '覆盖整库（清理本次未包含的旧文件，操作前自动备份）')),
    summary,
    err,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => view.close() }, '取消'), submit));
    const view = modal({ title: `导入 MD 记忆到 ${activeMember()?.displayName}`, body: form });
  }

  function renderFileList() {
    const files = (memberData?.files || []).filter((f) => {
      if (activeMode !== 'all' && f.mode !== activeMode) return false;
      if (fileQuery && !`${f.mode} ${f.path}`.toLowerCase().includes(fileQuery)) return false;
      return true;
    });
    const deleted = (memberData?.deleted || []).filter((d) => activeMode === 'all' || d.mode === activeMode);
    const search = h('input', { type: 'search', value: fileQuery, placeholder: '筛文件名…', 'aria-label': '筛选记忆文件' });
    search.addEventListener('input', () => { fileQuery = search.value.trim().toLowerCase(); paintWorkbench(); });

    const listEl = files.length
      ? h('ul', { class: 'mem-file-list' }, files.map((f) => {
        const key = `${f.mode}::${f.path}`;
        return h('li', null,
          h('button', {
            type: 'button',
            class: `mem-file-item${selectedKey === key ? ' active' : ''}`,
            onclick: () => openFile(f.mode, f.path),
          },
          h('div', { class: 'mem-file-top' },
            h('span', { class: 'badge' }, MODE_LABELS[f.mode] || f.mode),
            h('strong', { class: 'clip', title: f.path }, f.path),
          ),
          h('div', { class: 'mem-file-meta' },
            h('span', null, `v${f.version} · ${fmtBytes(f.sizeBytes)}`),
            h('span', null, `${SOURCE_LABELS[f.source] || f.source} · ${ago(f.updatedAt)}`),
          )),
        );
      }))
      : h('p', { class: 'faint mem-empty-hint' }, '当前条件下还没有记忆文件。');

    const delBlock = deleted.length ? h('details', { class: 'mem-deleted' },
      h('summary', null, `已删可恢复 (${deleted.length})`),
      h('ul', { class: 'mem-file-list' }, deleted.map((d) => h('li', { class: 'mem-del-row' },
        h('div', null, h('span', { class: 'badge' }, MODE_LABELS[d.mode] || d.mode), ' ', h('span', { class: 'mono' }, d.path)),
        h('button', {
          type: 'button', class: 'btn small quiet',
          onclick: async () => {
            const res = await attempt(api.post(`memories/${activeMemberId}/file/rollback`, { revisionId: d.revisionId, note: '从已删记录恢复' }));
            if (res.ok) { toast(`已恢复 ${d.path}`); await refreshMember(false); await openFile(d.mode, d.path, { skipConfirm: true }); }
          },
        }, icon('history'), '恢复'),
      ))),
    ) : null;

    return h('aside', { class: 'panel mem-left' },
      h('div', { class: 'mem-left-head' }, h('div', { class: 'search' }, icon('search'), search)),
      listEl,
      delBlock,
    );
  }

  function renderEditor() {
    if (!activeFile?.file) {
      return h('section', { class: 'panel mem-center' },
        empty('选择左侧 MD 记忆文件开始查看或编辑，也可点击上方「新建 MD」或「导入」。',
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn solid', onclick: openCreateDialog }, icon('plus'), '新建 MD'),
            h('button', { type: 'button', class: 'btn', onclick: openImportDialog }, icon('upload'), '导入文件'),
          )),
      );
    }
    const f = activeFile.file;
    const noteInput = h('input', { class: 'mem-note-input', placeholder: '修改备注（可选，记入版本历史）', autocomplete: 'off' });
    const previewBox = h('div', { class: 'mem-preview-pane' }, renderMarkdown(draftContent));
    const textarea = h('textarea', { class: 'mem-textarea', value: draftContent, spellcheck: 'false', 'aria-label': `${f.path} 内容` });
    const saveBtn = h('button', { type: 'button', class: 'btn small solid', disabled: !dirty }, icon('save'), '保存');

    textarea.addEventListener('input', () => {
      draftContent = textarea.value;
      dirty = draftContent !== f.content;
      saveBtn.disabled = !dirty;
      if (viewMode !== 'edit') previewBox.replaceChildren(renderMarkdown(draftContent));
    });

    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      const res = await attempt(api.put(`memories/${activeMemberId}/file`, {
        mode: f.mode, path: f.path, content: draftContent, note: noteInput.value.trim(),
      }));
      if (res.ok) {
        dirty = false;
        toast(res.data.changed ? `已保存 ${f.path} (v${res.data.file.version})` : '内容没有变化');
        await refreshMember(true);
      } else saveBtn.disabled = !dirty;
    });

    const delBtn = h('button', {
      type: 'button', class: 'btn small danger',
      onclick: async () => {
        if (!(await confirm({ title: `删除 ${f.path}？`, detail: '删除前会自动留档到版本历史，可随时从「已删可恢复」找回。', action: '删除' }))) return;
        const res = await attempt(api.post(`memories/${activeMemberId}/file/delete`, { mode: f.mode, path: f.path, note: noteInput.value.trim() }));
        if (res.ok) { dirty = false; toast(`已删除 ${f.path}`); await refreshMember(false); }
      },
    }, icon('trash'), '删除');

    const bodyPane = h('div', { class: `mem-editor-body mode-${viewMode}` },
      viewMode !== 'preview' && textarea,
      viewMode !== 'edit' && previewBox,
    );

    return h('section', { class: 'panel mem-center' },
      h('div', { class: 'mem-editor-head' },
        h('div', { class: 'mem-editor-title' },
          h('span', { class: 'badge' }, MODE_LABELS[f.mode] || f.mode),
          h('strong', { class: 'mono' }, f.path),
          h('small', { class: 'faint' }, `v${f.version} · ${fmtBytes(f.sizeBytes)} · ${f.updatedBy || '系统'} · ${fmtTime(f.updatedAt)}`),
        ),
        segmented([['edit', '编辑'], ['split', '分屏'], ['preview', '预览']], viewMode, '视图切换', (next) => { viewMode = next; paintWorkbench(); }),
      ),
      bodyPane,
      h('div', { class: 'mem-editor-foot' }, noteInput, delBtn, saveBtn),
    );
  }

  function renderSidePanel() {
    const revisions = activeFile?.revisions || [];
    const backups = memberData?.backups || [];
    const curContent = activeFile?.file?.content ?? '';

    const tabBar = h('div', { class: 'mem-side-tabs' },
      h('button', { type: 'button', class: 'chip', 'aria-pressed': String(sideTab === 'history'), onclick: () => { sideTab = 'history'; paintWorkbench(); } },
        icon('history'), '版本历史', h('b', null, String(revisions.length))),
      h('button', { type: 'button', class: 'chip', 'aria-pressed': String(sideTab === 'backups'), onclick: () => { sideTab = 'backups'; paintWorkbench(); } },
        icon('save'), '整库备份', h('b', null, String(backups.length))),
    );

    let listBody;
    if (sideTab === 'history') {
      listBody = revisions.length
        ? h('ul', { class: 'mem-rev-list' }, revisions.map((rev, idx) => {
          const isCurrent = idx === 0 && activeFile?.file && rev.sha256 === activeFile.file.sha256;
          const doRollback = async () => {
            if (!(await confirm({ title: `回滚到 v${rev.version}？`, detail: `将把 ${rev.path} 恢复为 ${fmtTime(rev.createdAt)} 的内容，当前内容仍会保留在版本历史中。`, action: '确认回滚' }))) return;
            const res = await attempt(api.post(`memories/${activeMemberId}/file/rollback`, { revisionId: rev.id }));
            if (res.ok) { dirty = false; toast(`已回滚 ${rev.path} → v${res.data.file.version}`); await refreshMember(true); }
          };
          return h('li', { class: `mem-rev-item${isCurrent ? ' current' : ''}` },
            h('div', { class: 'mem-rev-top' },
              h('strong', null, `v${rev.version}`),
              h('span', { class: 'badge' }, ACTION_LABELS[rev.action] || rev.action),
              isCurrent && h('span', { class: 'badge' }, '当前'),
              h('small', { class: 'faint' }, fmtTime(rev.createdAt)),
            ),
            h('p', { class: 'mem-rev-note' }, `${rev.actor || '系统'}${rev.note ? ` · ${rev.note}` : ''} · ${fmtBytes(rev.sizeBytes)}`),
            !isCurrent && h('div', { class: 'mem-rev-acts' },
              h('button', {
                type: 'button', class: 'btn small quiet',
                onclick: () => showDiffModal({
                  title: `对比 v${rev.version} 与当前内容`,
                  oldLabel: `历史 v${rev.version} (${fmtTime(rev.createdAt)})`,
                  newLabel: `当前 v${activeFile?.file?.version || '?'}`,
                  oldText: rev.content,
                  newText: curContent,
                  onRollback: doRollback,
                }),
              }, '差异 Diff'),
              h('button', { type: 'button', class: 'btn small', onclick: doRollback }, icon('history'), '回滚此版'),
            ),
          );
        }))
        : h('p', { class: 'faint mem-empty-hint' }, '选中文件后可查看每次修改的历史版本与差异。');
    } else {
      listBody = backups.length
        ? h('ul', { class: 'mem-rev-list' }, backups.map((b) => h('li', { class: 'mem-rev-item' },
          h('div', { class: 'mem-rev-top' },
            h('strong', { class: 'clip', title: b.label }, b.label),
            h('span', { class: 'badge' }, KIND_LABELS[b.kind] || b.kind),
          ),
          h('p', { class: 'mem-rev-note' }, `${b.modeScope === 'all' ? '全模式' : MODE_LABELS[b.modeScope] || b.modeScope} · ${b.fileCount} 份 (${fmtBytes(b.totalBytes)}) · ${fmtTime(b.createdAt)}`),
          h('div', { class: 'mem-rev-acts' },
            h('button', {
              type: 'button', class: 'btn small quiet',
              onclick: async () => {
                const res = await attempt(api.get(`memories/${activeMemberId}/backups/${b.id}`));
                if (!res.ok) return;
                const snap = res.data;
                const snapBody = h('div', { class: 'snap-view' },
                  h('p', { class: 'confirm-detail' }, `${snap.label} · ${snap.fileCount} 份文件 · ${fmtTime(snap.createdAt)} · 创建者 ${snap.createdBy || '系统'}`),
                  snap.files.length
                    ? h('ul', { class: 'del-targets' }, snap.files.map((sf) => h('li', null, h('strong', null, `[${MODE_LABELS[sf.mode] || sf.mode}] ${sf.path}`), h('small', null, `v${sf.version} · ${fmtBytes(sf.sizeBytes)}`))))
                    : h('p', { class: 'faint' }, '（空快照）'),
                  h('div', { class: 'actions' },
                    h('button', { type: 'button', class: 'btn quiet', onclick: () => downloadJson(`backup-${b.id}-${activeMember()?.username || activeMemberId}.json`, snap) }, icon('download'), '下载 JSON'),
                    h('button', { type: 'button', class: 'btn quiet', onclick: () => v.close() }, '关闭'),
                  ),
                );
                const v = modal({ title: `快照 #${b.id} 内容`, body: snapBody });
              },
            }, '查看'),
            h('button', {
              type: 'button', class: 'btn small solid',
              onclick: async () => {
                if (!(await confirm({ title: `整库回滚到「${b.label}」？`, detail: `系统会先自动备份当前全部记忆（回滚前保护），再把 ${b.modeScope === 'all' ? '全部模式' : MODE_LABELS[b.modeScope]} 恢复到该快照的 ${b.fileCount} 份文件。`, action: '确认整库回滚' }))) return;
                const res = await attempt(api.post(`memories/${activeMemberId}/backups/${b.id}/restore`, {}));
                if (res.ok) {
                  dirty = false;
                  toast(`已整库回滚（恢复 ${res.data.restored} 份，清理 ${res.data.removed} 份；已自动留存保护快照 #${res.data.safetyBackup.id}）`);
                  await refreshMember(false);
                }
              },
            }, icon('history'), '整库回滚'),
            h('button', {
              type: 'button', class: 'icon-btn danger', title: '删除快照', 'aria-label': '删除快照',
              onclick: async () => {
                if (!(await confirm({ title: `删除备份「${b.label}」？`, detail: '仅删除这份历史快照，不影响当前正在使用的记忆文件。', action: '删除快照' }))) return;
                const res = await attempt(api.del(`memories/${activeMemberId}/backups/${b.id}`));
                if (res.ok) { toast('已删除备份快照'); await refreshMember(true); }
              },
            }, icon('trash')),
          ),
        )))
        : h('p', { class: 'faint mem-empty-hint' }, '还没有整库备份，点上方「立即备份」可随时打快照。');
    }

    return h('aside', { class: 'panel mem-right' }, tabBar, listBody);
  }

  function paintWorkbench() {
    paintModeBar();
    paintHeaderActions();
    if (!activeMember()) {
      workArea.replaceChildren(empty('还没有会员账号，请先在「会员」页开通会员。'));
      return;
    }
    workArea.replaceChildren(h('div', { class: 'mem-grid' }, renderFileList(), renderEditor(), renderSidePanel()));
  }

  memberSelect.addEventListener('change', () => selectMember(Number(memberSelect.value)));

  load(workArea, () => api.get('memories'), (data) => {
    membersList = data.members || [];
    if (!activeMemberId || !memberById(activeMemberId)) {
      const withFiles = membersList.find((m) => m.fileCount > 0) || membersList[0];
      activeMemberId = withFiles ? withFiles.id : 0;
    }
    paintMemberSelect();
    paintHeaderActions();
    if (activeMemberId) queueMicrotask(() => selectMember(activeMemberId, { updateHash: false }));
    else queueMicrotask(paintWorkbench);
    return loading();
  }, alive);

  return {
    update: (nextArg) => {
      const target = nextArg ? Number(nextArg) : 0;
      if (target && target !== activeMemberId && memberById(target)) selectMember(target, { updateHash: false });
    },
  };
}
