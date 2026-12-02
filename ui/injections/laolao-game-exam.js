/* 碧琪上岸记 · 考场（学习台视图 gameexam）。
   - 考场大厅：卷架（左「历年真题」按年份 + 官方模拟卷，右「仿真卷」；U 盘备卷进度）、巴别兽状态（离稳过线还差几分）、卷子列表（exam.papers / generate，生成中自动刷新）、B 级五部分说明、真分数录入（boss.realScore）。考过的卷子可直接回看整卷与解析，或再考一次。
   - 真考场：盖满学习台的安静考卷。倒计时（endsAt）、五部分导航、答题卡、标记待检查、15 秒自动保存 + 本地草稿、关掉再开接着考（exam.start 的 resumed/answers）、
     真题听力放原录音（start.audio.url，整场一个播放条）；仿真卷听力用系统 TTS 朗读 item.tts（对话按 W:/M: 换声音，听写读 repeat 遍）。术语配对动态识别卷面字母（A–Q）。**考试中零特效**：不调 fx、不播音效、HUD 隐藏。
   - 交卷：exam.submit → 客观题瞬间出答案、主观题并发阅卷（不再逐题调模型等几分钟）→ Boss 结算（可跳过）→ 成绩报告 → 一键「预览整卷 & 挑题解析」（全卷对错高亮、官方答案与解析、听力原文 + 原录音，任意一题按需点「讲给我听」/「带读+搭配」，与刷题完全同一套渲染和字号）。
   视觉语言：VFX.md（衬线标题、拉丁窄体小字、等宽数字、发丝线；纸面 / 夜间玻璃）。 */
(() => {
  'use strict';
  if (window.__pinkieGameExam) return;
  const G = () => window.__pinkieGame;
  const fx = () => window.__pinkieGameFx;
  const desk = () => window.__pinkieStudyDesk;
  const root = () => document.getElementById('pinkie-study-desk');
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (label, cls, on) => { const b = el('button', cls, label); b.type = 'button'; if (on) b.addEventListener('click', on); return b; };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const store = {get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 无痕 */ } }, del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } }};
  const EXAM = 'pretco-b';
  const PART_ZH = {listening: '听力', vocab: '词汇与结构', reading: '阅读', translation: '翻译', writing: '写作'};
  const ROMAN = ['I', 'II', 'III', 'IV', 'V'];
  const LETTERS = 'ABCDEFGHIJ';
  const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const clock = t => new Date(t).toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false});
  const shortDate = t => {
    if (!t) return '';
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const fmtScore = n => (Math.round(n * 10) / 10).toString();
  const latin = (node, text) => { if (/^[\x00-\x7F\u2018-\u201D\u2013\u2014\u2026]*$/.test(String(text || ''))) node.lang = 'en'; return node; };

  // 术语配对：从卷面术语表（A — ... 到 Q/T — ...）解析英文术语列表、原卷 Examples 提示与真实可选字母
  function parseTermList(material) {
    const out = [];
    for (const line of String(material || '').split(/\n+/)) {
      const m = /^\s*([A-Z])\s*[—\-–:：.)）]\s*(.+)$/.exec(line);
      if (m && !out.some(x => x.letter === m[1])) out.push({letter: m[1], text: m[2].trim()});
    }
    return out;
  }
  function parseTermExamples(material) {
    const out = [];
    for (const line of String(material || '').split(/\n+/)) {
      const m = /^\s*Examples?\s*[:：]\s*(.+)$/i.exec(line);
      if (!m) continue;
      const re = /[（(]\s*([A-Z])\s*[）)]\s*([^（()）\n]+)/g;
      let hit;
      while ((hit = re.exec(m[1]))) {
        const letter = hit[1].toUpperCase();
        const text = hit[2].trim();
        if (letter && text && !out.some(x => x.letter === letter)) out.push({letter, text});
      }
    }
    return out;
  }
  function termLetters(material) {
    const parsed = parseTermList(material).map(x => x.letter);
    return parsed.length >= 4 ? parsed : [...LETTERS];
  }
  function groupTermRows(list, noOf) {
    const rows = [];
    for (let idx = 0; idx < list.length; idx++) {
      const it = list[idx];
      const no = noOf ? noOf.get(it.id) : it.no;
      const prev = rows[rows.length - 1];
      if (prev && no != null && prev.no === no && prev.slots.length < 2) {
        prev.slots.push({it, idx, no});
      } else {
        rows.push({no, slots: [{it, idx, no}]});
      }
    }
    return rows;
  }

  // 写作题真题原卷排版解析与渲染：区分 Directions / 中文说明与要点 / 参考词汇 / 英文印刷表格（含双栏、分组标题、编号空位、勾选框）
  function parseWritingPrompt(raw) {
    const blocks = String(raw || '').replace(/\r\n?/g, '\n').trim().split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
    const out = [];
    const hasCJK = s => /[\u4e00-\u9fff]/.test(s);
    const isFormLine = line => /[:：]|\(\d+\)|（\d+）|_{3,}|\[[ √✓xX]\]|\s{2,}/.test(line);
    const isGlossLine = line => /^[\u4e00-\u9fff（()）、，\s]{1,18}\s+[A-Za-z][A-Za-z0-9\s/'.()-]{1,48}$/.test(line.trim());

    for (const b of blocks) {
      const lines = b.split('\n').map(l => l.trimEnd()).filter(l => l.trim());
      if (!lines.length) continue;
      const first = lines[0].trim();

      if (/^Directions\s*[:：]/i.test(first)) {
        out.push({type: 'directions', lines});
        continue;
      }
      if (/^Words?\s+for\s+reference\s*[:：]?/i.test(first)) {
        const inline = first.replace(/^Words?\s+for\s+reference\s*[:：]?\s*/i, '').trim();
        const entries = [...(inline ? [inline] : []), ...lines.slice(1).map(x => x.trim()).filter(Boolean)];
        out.push({type: 'words', title: 'Words for Reference', entries});
        continue;
      }
      if (out.some(x => x.type === 'form') && lines.length <= 6 && lines.every(isGlossLine)) {
        out.push({type: 'words', title: 'Words for Reference', entries: lines.map(x => x.trim())});
        continue;
      }
      const prev = out[out.length - 1];
      if (prev?.type === 'form' && lines.length === 1 && !hasCJK(first) && first.length <= 64 && !/^Directions\s*[:：]/i.test(first)) {
        prev.lines.push(first);
        continue;
      }
      const nonCjkCount = lines.filter(l => !hasCJK(l)).length;
      const formIndicators = lines.slice(1).filter(isFormLine).length;
      const looksTitle = !hasCJK(first) && first.length <= 64 && !/[.!?]$/.test(first);
      if (lines.length >= 3 && looksTitle && nonCjkCount >= Math.ceil(lines.length * 0.65) && formIndicators >= 2) {
        out.push({type: 'form', title: first, lines: lines.slice(1)});
        continue;
      }
      out.push({type: 'brief', lines});
    }
    return out;
  }

  const AREA_PROMPT_RE = /^(message|summary|purpose|special\s+(?:request|requirement|course|note|instruction|need)|describe|enter details|education\s+and\s+work|strong points|reason|reasons|remarks|comments|additional comments|brief justification|feedback|incident description|skills\s*&\s*hobbies)/i;
  const FOOTER_LINE_RE = /^(thank you|if you would like|please contact|signed\b|taken by\b|prepared by\b|complaint taken by\b|signature of applicant\b|to be completed by\b)/i;

  function serializeWritingSlots(slots, checks = []) {
    const lines = [];
    for (const s of slots) {
      const v = String(s.get() || '').trim();
      if (!v) continue;
      const tag = s.num ? `(${s.num}) ` : '';
      const lbl = s.label ? `${s.label}:` : '';
      if (s.multiline || v.includes('\n')) {
        const head = `${tag}${lbl}`.trim();
        lines.push(head ? `${head}\n${v}` : v);
      } else {
        lines.push(`${tag}${lbl ? `${lbl} ` : ''}${v}`.trim());
      }
    }
    const ticked = checks.filter(c => c.get() && !c.preset).map(c => c.label).filter(Boolean);
    if (ticked.length) lines.push(`[✓] ${ticked.join(', ')}`);
    return lines.join('\n');
  }

  function parseWritingFormAnswer(raw, slots, checks = []) {
    const text = String(raw || '').replace(/\r\n?/g, '\n').trim();
    if (!text) return false;
    const normLbl = s => String(s || '').replace(/[:：]+$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
    const byNum = new Map();
    const byLabel = new Map();
    for (const s of slots) {
      if (s.num) byNum.set(String(s.num), s);
      if (s.label) byLabel.set(normLbl(s.label), s);
    }
    const lines = text.split('\n');
    let curSlot = null;
    let matchedAny = false;
    const buckets = new Map();
    const pushVal = (slot, v) => {
      const prev = buckets.get(slot);
      buckets.set(slot, prev == null ? v : (prev ? `${prev}\n${v}` : v));
    };
    for (const line of lines) {
      const trimmed = line.trim();
      const chkM = /^\[[√✓xX]\]\s*(.+)$/.exec(trimmed);
      if (chkM && checks.length) {
        const picked = new Set(chkM[1].split(/[,，]/).map(x => x.trim().toLowerCase()).filter(Boolean));
        for (const c of checks) if (picked.has(c.label.toLowerCase())) c.set(true);
        matchedAny = true;
        curSlot = null;
        continue;
      }
      const numM = /^[（(]\s*(\d+)\s*[）)]\s*(.*)$/.exec(trimmed);
      if (numM && byNum.has(numM[1])) {
        curSlot = byNum.get(numM[1]);
        matchedAny = true;
        let rest = numM[2].trim();
        if (curSlot.label) {
          const prefix = normLbl(curSlot.label);
          const colonIdx = rest.search(/[:：]/);
          if (colonIdx >= 0 && normLbl(rest.slice(0, colonIdx)) === prefix) rest = rest.slice(colonIdx + 1).trim();
        }
        if (rest) pushVal(curSlot, rest);
        continue;
      }
      const lblM = /^([^:：\n]{1,160})[:：]\s*(.*)$/.exec(line);
      if (lblM && byLabel.has(normLbl(lblM[1]))) {
        curSlot = byLabel.get(normLbl(lblM[1]));
        matchedAny = true;
        const rest = lblM[2].trim();
        if (rest) pushVal(curSlot, rest);
        continue;
      }
      if (curSlot) pushVal(curSlot, line);
    }
    if (matchedAny) {
      for (const [slot, val] of buckets) slot.set(val.trim());
      return true;
    }
    const fallback = slots.find(s => s.multiline) || slots[slots.length - 1];
    if (fallback) fallback.set(text);
    return false;
  }

  function makeFormInputSlot(ctx, {num = '', label = '', multiline = false} = {}) {
    const cleanLbl = String(label || '').replace(/[:：]+$/, '').trim();
    if (!ctx?.interactive) {
      const sp = el('span', 'pke-wr-blank' + (num ? '' : ' is-open') + (multiline ? ' is-wide' : ''));
      if (num) sp.append(el('em', 'pkg-num', `(${num})`));
      sp.append(el('i', 'pke-wr-blank__line'));
      return sp;
    }
    const wrap = el('span', 'pke-wr-blank is-input' + (num ? '' : ' is-open') + (multiline ? ' is-wide' : ''));
    if (num) wrap.append(el('em', 'pkg-num', `(${num})`));
    let ctrl;
    if (ctx.readOnly) {
      ctrl = el(multiline ? 'div' : 'span', multiline ? 'pke-wr-ro pke-wr-ro--area is-empty' : 'pke-wr-ro is-empty', '（未填）');
    } else if (multiline) {
      ctrl = el('textarea', 'pke-wr-ta');
      ctrl.rows = 5;
      ctrl.placeholder = num ? `按中文要点填写 (${num})（英文完整句子，支持换行）` : '按中文要点用英文写完整句子（支持换行）';
      ctrl.setAttribute('aria-label', num ? `写作空 (${num}) ${cleanLbl}` : (cleanLbl || '写作正文'));
      ctrl.addEventListener('input', () => ctx.notify());
    } else {
      ctrl = el('input', 'pke-wr-inp');
      ctrl.type = 'text';
      ctrl.autocomplete = 'off';
      ctrl.spellcheck = false;
      ctrl.placeholder = num ? `填 (${num})` : (cleanLbl ? `填 ${cleanLbl}` : '请填写');
      ctrl.setAttribute('aria-label', num ? `写作空 (${num}) ${cleanLbl}` : (cleanLbl || '表格填空'));
      ctrl.addEventListener('input', () => ctx.notify());
      ctrl.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const idx = ctx.slots.findIndex(s => s.ctrl === ctrl);
          if (idx >= 0 && ctx.slots[idx + 1]?.ctrl?.focus) ctx.slots[idx + 1].ctrl.focus();
        }
      });
    }
    wrap.append(ctrl);
    const slot = {
      num: num ? String(num) : '',
      label: cleanLbl,
      multiline,
      ctrl,
      get: () => (ctx.readOnly ? (ctrl.dataset.val || '') : ctrl.value),
      set: v => {
        const s = String(v ?? '');
        if (ctx.readOnly) {
          ctrl.dataset.val = s;
          ctrl.textContent = s || '（未填）';
          ctrl.classList.toggle('is-empty', !s);
        } else {
          ctrl.value = s;
        }
      },
    };
    ctx.slots.push(slot);
    return wrap;
  }

  function renderInlineFormText(parent, text, ctx = null, fieldLabel = '') {
    const src = String(text || '');
    const re = /(?:_{2,}\s*)?[（(]\s*(\d+)\s*[）)](?:\s*_{2,})?|([_＿]{3,})|(\[\s*[√✓xX]\s*\])|(\[\s*\])/g;
    let last = 0, m;
    while ((m = re.exec(src))) {
      if (m.index > last) parent.append(document.createTextNode(src.slice(last, m.index)));
      if (m[1]) {
        const seg = src.slice(last, m.index).replace(/[:：]+$/, '').trim();
        const segTail = seg.split(/\s{2,}/).pop()?.trim() || '';
        const inferred = (segTail && /^[A-Za-z]/.test(segTail) && segTail.length <= 28 && !/^(from|to|not to exceed|mr\.?|mrs\.?|ms\.?|miss)$/i.test(segTail))
          ? segTail
          : (fieldLabel || src.slice(0, m.index).replace(/[:：]+$/, '').split(/\s{2,}/).pop()?.trim() || '');
        parent.append(makeFormInputSlot(ctx, {num: m[1], label: inferred, multiline: false}));
      } else if (m[2]) {
        const before = src.slice(last, m.index).replace(/[:：]+$/, '').trim();
        const cleanLbl = String(fieldLabel || before || '').replace(/[:：]+$/, '').trim();
        const isArea = AREA_PROMPT_RE.test(cleanLbl) || cleanLbl.length > 44;
        parent.append(makeFormInputSlot(ctx, {num: '', label: cleanLbl, multiline: isArea}));
      } else if (m[3] || m[4]) {
        const preset = Boolean(m[3]);
        const afterTxt = src.slice(m.index + m[0].length).trim().split(/\s{2,}|\/|\|/)[0]?.replace(/[:：]+$/, '').trim() || '';
        const beforeTxt = src.slice(0, m.index).trim().split(/\s{2,}|[:：]/).pop()?.trim() || '';
        const chkLabel = afterTxt && !/^\[/.test(afterTxt) ? afterTxt : beforeTxt;
        if (ctx?.interactive && !ctx.readOnly && !preset) {
          let on = false;
          const b = btn('☐', 'pke-wr-chk is-btn');
          b.setAttribute('role', 'checkbox');
          b.setAttribute('aria-checked', 'false');
          b.setAttribute('aria-label', chkLabel || '勾选');
          const sync = () => { b.textContent = on ? '☑' : '☐'; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); };
          b.addEventListener('click', () => { on = !on; sync(); ctx.notify(); });
          ctx.checks.push({label: chkLabel || 'Option', preset: false, get: () => on, set: v => { on = Boolean(v); sync(); }});
          parent.append(b);
        } else {
          const sp = el('span', 'pke-wr-chk' + (preset ? ' is-on' : ''), preset ? '☑' : '☐');
          if (ctx?.interactive && ctx.readOnly && !preset) {
            ctx.checks.push({label: chkLabel || 'Option', preset: false, get: () => sp.classList.contains('is-on'), set: v => { sp.classList.toggle('is-on', Boolean(v)); sp.textContent = v ? '☑' : '☐'; }});
          }
          parent.append(sp);
        }
      }
      last = m.index + m[0].length;
    }
    if (last < src.length) parent.append(document.createTextNode(src.slice(last)));
  }

  function splitFormColumns(line) {
    const t = line.trim();
    const byColon = t.split(/\s{2,}(?=[A-Z][A-Za-z0-9\s/().'-]{0,36}[:：])/);
    if (byColon.length === 2 && /[:：]/.test(byColon[0]) && /[:：]/.test(byColon[1])) return byColon;
    const bySpaces = t.split(/\s{2,}/);
    if (bySpaces.length === 2) {
      const a = bySpaces[0], b = bySpaces[1];
      if ((/\[[ √✓xX]?\]/.test(a) && /\[[ √✓xX]?\]/.test(b))
        || (/^[A-Z][A-Z\s]+(?:\[[ √✓xX]?\])?$/.test(a) && /^[A-Z][A-Z\s]+(?:\[[ √✓xX]?\])?$/.test(b))) {
        return [a, b];
      }
    }
    return [t];
  }

  function renderFormCell(cellText, {nextLine = '', ctx = null, absorbedNum = ''} = {}) {
    const t = cellText.trim();
    const colonM = /^([^:：]{1,160}[:：])\s*(.*)$/.exec(t);
    const spaceM = !colonM ? /^([A-Za-z][A-Za-z\s/().'-]{0,24})\s{2,}(.+)$/.exec(t) : null;
    const bareArea = !colonM && !spaceM && AREA_PROMPT_RE.test(t) && !/[（(]\d+[）)]|[_＿]{3,}/.test(t);
    if (bareArea) {
      const box = el('div', 'pke-wr-field is-area');
      box.append(el('span', 'pke-wr-lbl', t));
      const vNode = el('span', 'pke-wr-val');
      vNode.append(makeFormInputSlot(ctx, {num: absorbedNum, label: t, multiline: true}));
      box.append(vNode);
      return box;
    }
    const m = colonM || spaceM;
    if (m) {
      const lbl = m[1].trim();
      const rawCleanLbl = lbl.replace(/[:：]+$/, '').trim();
      const cleanLbl = /^\[[ √✓xX]?\]/.test(rawCleanLbl) ? (rawCleanLbl.split(/\s{2,}/).pop()?.trim() || rawCleanLbl) : rawCleanLbl;
      const val = m[2].trim();
      const hasInlineNum = /[（(]\s*\d+\s*[）)]/.test(val);
      const hasOnlyCheckboxes = Boolean(val) && !hasInlineNum && !/[_＿]{3,}/.test(val) && /\[[ √✓xX]?\]/.test(val);
      const isArea = !hasInlineNum && (
        (AREA_PROMPT_RE.test(cleanLbl) && (!val || /^[_＿]{3,}$/.test(val) || hasOnlyCheckboxes))
        || (cleanLbl.length > 44 && (!val || /^[_＿]{3,}$/.test(val)))
      );
      const box = el('div', 'pke-wr-field' + (isArea ? ' is-area' : ''));
      if (/^\[[ √✓xX]?\]/.test(rawCleanLbl)) {
        const prefix = lbl.slice(0, lbl.length - cleanLbl.length - 1).trim();
        if (prefix) {
          const pre = el('span', 'pke-wr-areaopts');
          renderInlineFormText(pre, prefix, ctx, '');
          box.append(pre);
        }
        box.append(el('span', 'pke-wr-lbl', `${cleanLbl}:`));
        const vNode = el('span', 'pke-wr-val');
        if (val) renderInlineFormText(vNode, val, ctx, cleanLbl);
        box.append(vNode);
        return box;
      }
      if (hasOnlyCheckboxes && isArea) {
        const head = el('div', 'pke-wr-areahead');
        head.append(el('span', 'pke-wr-lbl', lbl));
        const optWrap = el('span', 'pke-wr-areaopts');
        renderInlineFormText(optWrap, val, ctx, cleanLbl);
        head.append(optWrap);
        box.append(head);
        const vNode = el('span', 'pke-wr-val');
        vNode.append(makeFormInputSlot(ctx, {num: absorbedNum, label: cleanLbl, multiline: true}));
        box.append(vNode);
        return box;
      }
      box.append(el('span', 'pke-wr-lbl', lbl));
      const vNode = el('span', 'pke-wr-val');
      if (isArea) {
        vNode.append(makeFormInputSlot(ctx, {num: absorbedNum, label: cleanLbl, multiline: true}));
      } else if (val) {
        renderInlineFormText(vNode, val, ctx, cleanLbl);
      } else if (nextLine && /^[_＿]{3,}$/.test(nextLine.trim())) {
        vNode.append(makeFormInputSlot(ctx, {num: absorbedNum, label: cleanLbl, multiline: true}));
      }
      box.append(vNode);
      return box;
    }
    const plain = el('div', 'pke-wr-plain');
    renderInlineFormText(plain, t, ctx, '');
    return plain;
  }

  function createWritingForm(raw, {interactive = true, readOnly = false, value = '', onChange = null} = {}) {
    const blocks = parseWritingPrompt(raw);
    const wrap = el('div', 'pke-wr');
    const slots = [];
    const checks = [];
    let statNode = null;
    const updateStat = () => {
      if (!statNode) return;
      const filled = slots.filter(s => String(s.get() || '').trim().length > 0).length;
      const allText = slots.map(s => String(s.get() || '').trim()).filter(Boolean).join(' ');
      const words = allText ? allText.split(/\s+/).length : 0;
      statNode.textContent = `已填 ${filled} / ${slots.length} 项 · 约 ${words} 词`;
    };
    const ctx = {
      interactive,
      readOnly,
      slots,
      checks,
      notify() {
        updateStat();
        onChange?.(serializeWritingSlots(slots, checks), {filled: slots.filter(s => String(s.get() || '').trim()).length, total: slots.length});
      },
    };
    let hasForm = false;

    for (const b of blocks) {
      if (b.type === 'directions') {
        const dir = el('p', 'pke-wr-dir');
        dir.lang = 'en';
        dir.textContent = b.lines.join('\n');
        wrap.append(dir);
      } else if (b.type === 'brief') {
        const sec = el('div', 'pke-wr-brief');
        for (const rawLine of b.lines) {
          const t = rawLine.trim();
          const bm = /^(\d+[.、)）]|[①-⑩])\s*(.+)$/.exec(t);
          if (bm) {
            const p = el('p', 'pke-wr-bline pke-wr-bullet');
            p.append(el('span', 'pke-wr-bnum pkg-num', bm[1]), el('span', '', bm[2]));
            sec.append(p);
            continue;
          }
          const kv = /^([\u4e00-\u9fffA-Za-z（）()]{1,14}[:：])\s*(.*)$/.exec(t);
          if (kv) {
            const p = el('p', 'pke-wr-bline' + (kv[2] ? ' pke-wr-kv' : ' pke-wr-btag'));
            p.append(el('b', '', kv[1]));
            if (kv[2]) p.append(el('span', '', kv[2]));
            sec.append(p);
            continue;
          }
          sec.append(el('p', 'pke-wr-bline', t));
        }
        wrap.append(sec);
      } else if (b.type === 'words') {
        const box = el('div', 'pke-wr-words');
        box.append(el('small', 'pkb-kicker pke-wr-words__hd', 'WORDS FOR REFERENCE · 参考词汇'));
        const list = el('div', 'pke-wr-words__list');
        for (const entry of b.entries) {
          const parts = entry.split(/\s{2,}|[，,；;]\s*(?=[\u4e00-\u9fff])/).map(x => x.trim()).filter(Boolean);
          for (const part of parts) list.append(el('span', 'pke-wr-word', part));
        }
        box.append(list);
        wrap.append(box);
      } else if (b.type === 'form') {
        hasForm = true;
        const formStartSlots = slots.length;
        const card = el('div', 'pke-wr-form' + (interactive ? ' is-interactive' : '') + (readOnly ? ' is-readonly' : ''));
        card.lang = 'en';
        card.append(el('div', 'pke-wr-form__title', b.title));
        const body = el('div', 'pke-wr-form__body');
        for (let idx = 0; idx < b.lines.length; idx++) {
          const t = b.lines[idx].trim();
          const next = (b.lines[idx + 1] || '').trim();
          // 连续的纯下划线行：若前面未吸收，则合并成一个多行书写框（展示模式画一条横线）
          if (/^[_＿]{3,}$/.test(t)) {
            while (idx + 1 < b.lines.length && /^[_＿]{3,}$/.test(b.lines[idx + 1].trim())) idx++;
            if (interactive) {
              const row = el('div', 'pke-wr-row');
              const box = el('div', 'pke-wr-field is-area');
              const vNode = el('span', 'pke-wr-val');
              vNode.append(makeFormInputSlot(ctx, {num: '', label: 'Message', multiline: true}));
              box.append(vNode);
              row.append(box);
              body.append(row);
            } else {
              body.append(el('div', 'pke-wr-rule'));
            }
            continue;
          }
          if (idx === 0 && (t.endsWith('.') || /^to be completed by\b/i.test(t)) && !/[:：]|[_＿]{3,}|[（(]\d+[）)]/.test(t)) {
            body.append(el('p', 'pke-wr-form__intro', t));
            continue;
          }
          if (FOOTER_LINE_RE.test(t) && !/[（(]\d+[）)]|[_＿]{3,}/.test(t)) {
            body.append(el('p', 'pke-wr-form__foot', t));
            continue;
          }
          const isAreaPromptLine = AREA_PROMPT_RE.test(t) && !/[（(]\d+[）)]/.test(t);
          if (isAreaPromptLine) {
            let absorbedNum = '';
            const nextNumBlank = /^[（(]\s*(\d+)\s*[）)]\s*[_＿]*$/.exec(next);
            if (nextNumBlank) {
              absorbedNum = nextNumBlank[1];
              idx++;
            } else {
              while (idx + 1 < b.lines.length && /^[_＿]{3,}$/.test(b.lines[idx + 1].trim())) idx++;
            }
            const row = el('div', 'pke-wr-row');
            row.append(renderFormCell(t, {nextLine: '', ctx, absorbedNum}));
            body.append(row);
            continue;
          }
          const isSubhead = t.length <= 54
            && !/[_＿]{3,}|[（(]\d+[）)]|\[[ √✓xX]?\]|\s{2,}/.test(t)
            && !AREA_PROMPT_RE.test(t)
            && !FOOTER_LINE_RE.test(t)
            && (!/[:：]/.test(t) || (/[:：]$/.test(t) && next && !/^[_＿]{3,}$/.test(next)));
          if (isSubhead) {
            body.append(el('div', 'pke-wr-subhead', t.replace(/[:：]$/, '')));
            continue;
          }
          const cols = splitFormColumns(t);
          if (cols.length === 2) {
            const row = el('div', 'pke-wr-row is-two');
            row.append(renderFormCell(cols[0], {nextLine: next, ctx}), renderFormCell(cols[1], {nextLine: next, ctx}));
            body.append(row);
          } else {
            const row = el('div', 'pke-wr-row');
            row.append(renderFormCell(cols[0], {nextLine: next, ctx}));
            body.append(row);
          }
        }
        // 像 2018.06 的 Memo 表格里只印了 To/From/Date/CC/Subject (1)–(5)，补上正文书写框方便直接作答
        const formSlots = slots.slice(formStartSlots);
        if (interactive && !formSlots.some(s => s.multiline) && /(memo|message|report|letter|complaint|request)/i.test(b.title)) {
          const row = el('div', 'pke-wr-row');
          const box = el('div', 'pke-wr-field is-area');
          box.append(el('span', 'pke-wr-lbl', 'Message:'));
          const vNode = el('span', 'pke-wr-val');
          vNode.append(makeFormInputSlot(ctx, {num: '', label: 'Message', multiline: true}));
          box.append(vNode);
          row.append(box);
          body.append(row);
        }
        card.append(body);
        if (interactive && slots.length > formStartSlots) {
          const foot = el('div', 'pke-wr-form__bar');
          statNode = el('span', 'pke-wr-form__stat pkg-num', '');
          foot.append(el('small', '', readOnly ? '你的表格作答' : '直接按编号在格内作答，按 Enter 可跳到下一空'), statNode);
          card.append(foot);
        }
        wrap.append(card);
      }
    }

    if (interactive && value) parseWritingFormAnswer(value, slots, checks);
    updateStat();
    return {
      node: wrap,
      hasForm: hasForm && slots.length > 0,
      slots,
      checks,
      getValue: () => serializeWritingSlots(slots, checks),
      setValue: v => {
        for (const s of slots) s.set('');
        for (const c of checks) c.set(false);
        if (v) parseWritingFormAnswer(v, slots, checks);
        updateStat();
      },
    };
  }

  function renderWritingPrompt(raw) {
    return createWritingForm(raw, {interactive: false}).node;
  }

  // 原录音播放条：考场和整卷回看共用
  function makeRecordBar(audio, subtitle = '听力原录音 · 和考场里放的一样') {
    const bar = el('div', 'pke-record'); bar.dataset.on = audio.paused ? '' : '1';
    const b = btn('', 'pke-play'); b.setAttribute('aria-label', '播放原录音');
    const icon = () => {
      b.innerHTML = audio.paused
        ? '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>'
        : '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>';
      b.setAttribute('aria-label', audio.paused ? '播放原录音' : '暂停');
    };
    const meta = el('div', 'pke-record__meta'); meta.append(el('small', 'pkb-kicker', 'ORIGINAL RECORDING'), el('b', '', subtitle));
    const track = el('div', 'pke-record__track'); const fill = el('i'); track.append(fill); track.setAttribute('role', 'slider'); track.setAttribute('aria-label', '录音进度'); track.tabIndex = 0;
    const time = el('span', 'pke-record__time pkg-num', '00:00 / --:--');
    const paint = () => {
      const d = audio.duration;
      fill.style.transform = `scaleX(${Number.isFinite(d) && d > 0 ? audio.currentTime / d : 0})`;
      time.textContent = `${mmss(audio.currentTime * 1000)} / ${Number.isFinite(d) ? mmss(d * 1000) : '--:--'}`;
      track.setAttribute('aria-valuenow', String(Math.round(audio.currentTime)));
      bar.dataset.on = audio.paused ? '' : '1';
      icon();
    };
    b.addEventListener('click', () => { if (audio.paused) audio.play().catch(() => { time.textContent = '录音放不了，请检查声音输出'; }); else audio.pause(); });
    const seek = x => { const r = track.getBoundingClientRect(); if (Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(1, (x - r.left) / r.width)) * audio.duration; };
    track.addEventListener('pointerdown', e => { seek(e.clientX); track.setPointerCapture?.(e.pointerId); const mv = ev => seek(ev.clientX); track.addEventListener('pointermove', mv); track.addEventListener('pointerup', () => track.removeEventListener('pointermove', mv), {once: true}); });
    track.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); audio.currentTime = Math.max(0, audio.currentTime + (e.key === 'ArrowRight' ? 5 : -5)); } });
    for (const ev of ['timeupdate', 'play', 'pause', 'loadedmetadata', 'ended']) audio.addEventListener(ev, () => { if (bar.isConnected) paint(); });
    audio.addEventListener('error', () => { if (bar.isConnected) { time.textContent = '录音没加载上（重开页面会重新取）'; bar.dataset.err = '1'; } });
    paint(); bar.append(b, meta, track, time); return bar;
  }

  function renderLectureNode(text, mode) {
    const render = window.__pinkieGamePractice?.lectureNode;
    const node = render ? render(text) : el('div', 'pkp-fb__lecture');
    if (!render) {
      const p = el('p', 'pkp-say', text);
      p.style.whiteSpace = 'pre-line';
      node.append(p);
    }
    node.dataset.mode = mode;
    return node;
  }

  // ───────────── 听力朗读 ─────────────
  const tts = {
    voices() { try { return speechSynthesis.getVoices().filter(v => /^en[-_]/i.test(v.lang)); } catch { return []; } },
    pick(gender) {
      const vs = this.voices(); if (!vs.length) return null;
      const F = ['Samantha', 'Ava', 'Allison', 'Susan', 'Zoe', 'Microsoft Aria', 'Microsoft Jenny', 'Google US English', 'Karen', 'Serena'], M = ['Alex', 'Tom', 'Evan', 'Nathan', 'Daniel', 'Microsoft Guy', 'Microsoft Davis', 'Aaron', 'Fred'];
      const pref = gender === 'm' ? M : F;
      for (const name of pref) { const v = vs.find(x => x.name.includes(name) && /premium|enhanced/i.test(x.name)) || vs.find(x => x.name.includes(name)); if (v) return v; }
      return vs.find(v => /en-US/i.test(v.lang)) || vs[0];
    },
    stop() { try { speechSynthesis.cancel(); } catch { /* ignore */ } },
    say(text, voice) { return new Promise(res => { try { const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = .9; if (voice) u.voice = voice; u.onend = u.onerror = () => res(); speechSynthesis.speak(u); setTimeout(res, 4000 + text.length * 120); } catch { res(); } }); },
    async play(spec, onLine) {
      this.stop(); const text = String(spec?.text || ''); if (!text || !('speechSynthesis' in window)) return false;
      const lines = text.split(/\n|(?=\b[WM]\s*[:：])/).map(s => s.trim()).filter(Boolean);
      const w = this.pick('f'), m = this.pick('m');
      for (let r = 0; r < (spec.repeat || 1); r++) {
        if (r) await wait(1600);
        for (const line of lines) { const who = /^M\s*[:：]/.test(line) ? m : w; onLine?.(r); await this.say(line.replace(/^[WM]\s*[:：]\s*/, ''), who); if (this.cancelled) { this.cancelled = false; return true; } }
      }
      return true;
    },
  };

  // ───────────── 真考场 ─────────────
  function openHall({start, onDone, onLeave}) {
    const r = root(); if (!r) return;
    const paper = start.paper; const attemptId = start.attemptId; const draftKey = `pinkie.exam.draft.${attemptId}`;
    const localDraft = store.get(draftKey) || null;
    const serverMeta = start.meta && typeof start.meta === 'object' ? start.meta : {};
    const useLocalAnswers = Boolean(localDraft?.answers && (localDraft.at || 0) >= (start.savedAt || 0));
    const answers = useLocalAnswers ? {...localDraft.answers} : {...(start.answers || {}), ...(localDraft?.answers || {})};
    const flags = new Set(localDraft?.flags || serverMeta.flags || []);
    const crossedByPart = new Map();
    const initCrossed = localDraft?.crossed || serverMeta.crossed || {};
    for (const [k, arr] of Object.entries(initCrossed)) {
      if (Array.isArray(arr) && arr.length) crossedByPart.set(k, new Set(arr));
    }
    let audioTime = Math.max(Number(localDraft?.audioTime) || 0, Number(serverMeta.audioTime) || 0);
    const savedCur = Number.isInteger(localDraft?.cur) ? localDraft.cur : (Number.isInteger(serverMeta.cur) ? serverMeta.cur : null);
    const durationMs = Number.isFinite(start.durationMs) && start.durationMs > 0 ? start.durationMs : 120 * 60000;
    const serverRemainingMs = Number.isFinite(start.remainingMs) ? Math.max(0, start.remainingMs) : Math.max(0, (start.endsAt || 0) - Date.now());
    const useLocalTimer = Boolean(localDraft && Number.isFinite(localDraft.remainingMs) && (localDraft.at || 0) > (start.savedAt || 0));
    let remainingMs = useLocalTimer ? Math.max(0, Math.min(localDraft.remainingMs, Math.max(durationMs, 4 * 3600000))) : serverRemainingMs;
    let overtime = Boolean(start.overtime || (useLocalTimer && localDraft?.overtime));
    let paused = false, timeUpPrompted = false, leavingNow = false, submitting = false, pauseModal = null;
    let lastTickAt = Date.now();
    let dirty = Boolean(useLocalAnswers && localDraft?.answers && Object.keys(localDraft.answers).length > 0), savedAt = start.savedAt || 0, saving = false, closed = false;
    let pendingSave = null;
    const items = []; paper.sections.forEach((sec, si) => sec.items.forEach(it => items.push({...it, sec: sec.id, si, no: it.no || items.length + 1}))); const noOf = new Map(items.map(it => [it.id, it.no]));
    const realPaper = paper.kind === 'real' || paper.kind === 'mock';
    // 真题原录音：整场一个播放器，切部分不断；考完 / 暂停 / 暂离就停，记忆播放位置
    const audio = realPaper && start.audio?.url ? new Audio(start.audio.url) : null;
    let cur = 0;
    const crossedObj = () => {
      const out = {};
      for (const [k, set] of crossedByPart) if (set?.size) out[k] = [...set];
      return out;
    };
    const saveLocalDraft = (extra = {}) => {
      if (audio && Number.isFinite(audio.currentTime) && audio.currentTime > 0) audioTime = Math.round(audio.currentTime * 10) / 10;
      store.set(draftKey, {
        answers,
        flags: [...flags],
        cur,
        crossed: crossedObj(),
        audioTime,
        remainingMs: Math.round(remainingMs),
        overtime,
        paused: typeof extra.paused === 'boolean' ? extra.paused : paused,
        at: Date.now(),
      });
    };
    if (audio) {
      audio.preload = 'metadata';
      let restoredAudio = false;
      audio.addEventListener('loadedmetadata', () => {
        if (!restoredAudio && audioTime > 1 && Number.isFinite(audio.duration) && audioTime < audio.duration - 1) {
          restoredAudio = true;
          try { audio.currentTime = audioTime; } catch { /* ignore */ }
        }
      });
      let lastAudioTick = 0;
      audio.addEventListener('timeupdate', () => {
        const now = Date.now();
        if (now - lastAudioTick >= 3000) {
          lastAudioTick = now;
          audioTime = Math.round(audio.currentTime * 10) / 10;
          dirty = true;
          saveLocalDraft();
        }
      });
      audio.addEventListener('pause', () => {
        audioTime = Math.round((audio.currentTime || 0) * 10) / 10;
        dirty = true;
        saveLocalDraft();
      });
    }
    r.dataset.exam = 'on'; tts.stop();
    const hall = el('section', 'pke-hall'); hall.setAttribute('role', 'dialog'); hall.setAttribute('aria-label', '考场');
    // 顶栏
    const top = el('header', 'pke-top');
    const id = el('div', 'pke-top__id'); id.append(el('small', 'pkb-kicker', `PRETCO-B · ${realPaper ? (paper.kind === 'mock' ? 'MOCK · ' : 'PAST PAPER · ') : ''}${start.resumed ? 'RESUMED' : 'IN SESSION'}`), el('b', '', start.title || '英语 B 级 · 仿真卷'));
    const tabs = el('nav', 'pke-tabs'); tabs.setAttribute('aria-label', '部分');
    const timer = el('div', 'pke-timer'); const tKicker = el('small', 'pkb-kicker', 'REMAINING'); const tVal = el('b', 'pkg-num', '--:--'); timer.append(tKicker, tVal);
    const save = el('div', 'pke-save', start.resumed ? '已恢复上次进度与剩余时间' : '自动保存 · 每 15 秒');
    const pauseBtn = btn('暂停', 'pkb-link pke-pause-btn', () => (paused ? resumeExam() : pauseExam()));
    const leave = btn('暂离', 'pkb-link', () => askLeave());
    const submit = btn('交卷', 'pkg-btn pke-submit', () => askSubmit());
    top.append(id, tabs, timer, save, pauseBtn, leave, submit);
    const body = el('div', 'pke-body'); const sheet = el('main', 'pke-paper'); const side = el('aside', 'pke-card'); body.append(sheet, side);
    hall.append(top, body); r.append(hall);
    const tabBtns = paper.sections.map((sec, i) => { const b = btn('', 'pke-tab', () => show(i)); b.append(el('small', '', `PART ${ROMAN[i]}`), el('b', '', PART_ZH[sec.id] || sec.title), el('em', 'pkg-num', '')); tabs.append(b); return b; });
    // 答题卡
    const cardHead = el('div', 'pke-card__head'); cardHead.append(el('small', 'pkb-kicker', 'ANSWER SHEET'), el('b', '', '答题卡'));
    const cardStat = el('div', 'pke-card__stat');
    const grid = el('div', 'pke-grid');
    const cells = items.map(it => { const c = btn(String(it.no), 'pke-cell pkg-num', () => { show(it.si); requestAnimationFrame(() => { const target = sheet.querySelector(`[data-item="${it.id}"]`); target?.scrollIntoView({block: 'center'}); target?.dispatchEvent(new CustomEvent('pke:focus-slot')); }); }); c.dataset.item = it.id; grid.append(c); return c; });
    const legend = el('div', 'pke-card__legend'); legend.innerHTML = '<span><i class="is-done"></i>已答</span><span><i class="is-flag"></i>待检查</span><span><i></i>未答</span>';
    side.append(cardHead, cardStat, grid, legend);
    const answered = it => answers[it.id] != null && answers[it.id] !== '';
    function refreshCard() {
      for (const [i, it] of items.entries()) { cells[i].classList.toggle('is-done', answered(it)); cells[i].classList.toggle('is-flag', flags.has(it.id)); cells[i].classList.toggle('is-here', it.si === cur); }
      paper.sections.forEach((sec, i) => { const n = sec.items.filter(answered).length; tabBtns[i].querySelector('em').textContent = sec.items.length ? `${n}/${sec.items.length}` : '—'; tabBtns[i].setAttribute('aria-selected', String(i === cur)); });
      const n = items.filter(answered).length; cardStat.textContent = `已答 ${n} / ${items.length}　待检查 ${flags.size}`;
    }
    function setAnswer(it, v) { if (v === '' || v == null) delete answers[it.id]; else answers[it.id] = v; dirty = true; saveLocalDraft(); refreshCard(); }
    // 一部分的题
    function show(i) {
      const changed = cur !== i;
      cur = i; tts.stop(); sheet.replaceChildren(); sheet.scrollTop = 0;
      if (changed) { dirty = true; saveLocalDraft(); }
      const sec = paper.sections[i];
      const secPts = sec.items.reduce((n, it) => n + it.points, 0);
      const head = el('header', 'pke-sec'); head.append(el('small', 'pkb-kicker', `PART ${ROMAN[i]} · ${sec.timeMin} MIN`), el('h2', '', sec.title.replace(/^Part [IVX]+\s*/, '')), el('p', 'pke-sec__zh', `${PART_ZH[sec.id] || ''} · ${fmtScore(secPts)} 分`));
      sheet.append(head);
      const notes = String(sec.instructions || '').split('；');
      const parts = []; for (const it of sec.items) { let p = parts.find(x => x.id === it.part); if (!p) parts.push(p = {id: it.part, items: []}); p.items.push(it); }
      if (audio && sec.id === 'listening') sheet.append(makeRecordBar(audio));
      else if (realPaper && sec.id === 'listening' && sec.items.length) sheet.append(el('p', 'pke-notice', '本套卷本机暂未导入原录音，可直接跳到下一部分；交卷后进「预览整卷」可看全部听力原文和答案。'));
      if (!parts.length) {
        sheet.append(el('p', 'pke-notice', sec.instructions || '本套卷暂未收录这一部分，直接切到下一部分作答即可。'));
      }
      parts.forEach((p, pi) => {
        const g = el('section', 'pke-part'); const ph = el('div', 'pke-part__head');
        const note = (sec.parts || []).find(x => x.id === p.id)?.note ?? notes[pi] ?? '';
        const label = /^(section|task)\b/i.test(p.id) ? p.id.replace(/^(\w)/, c => c.toUpperCase()) : /^T\d/.test(p.id) ? `Task ${p.id.slice(1)}` : `Section ${p.id}`;
        ph.append(el('b', 'pkg-num', label), el('span', '', note));
        g.append(ph);
        const first = p.items[0];
        if (first.kind === 'term-match') {
          g.append(termMatchHallView(p.items, first.material));
        } else {
          if (first.kind === 'listen-dictation' && first.tts) g.append(listenBar(first.tts, '短文（读三遍）'));
          if (first.material) { const m = el('div', 'pke-material'); m.textContent = first.material; latin(m, first.material); g.append(m); }
          for (const it of p.items) g.append(itemView(it, null));
        }
        sheet.append(g);
      });
      const foot = el('footer', 'pke-foot');
      if (i > 0) foot.append(btn(`← PART ${ROMAN[i - 1]}`, 'pks-pull pke-nav', () => show(i - 1)));
      foot.append(el('span'));
      if (i < paper.sections.length - 1) foot.append(btn(`PART ${ROMAN[i + 1]} →`, 'pks-pull pke-nav', () => show(i + 1)));
      else foot.append(btn('检查完了，交卷', 'pkg-btn', () => askSubmit()));
      sheet.append(foot);
      refreshCard();
    }
    function listenBar(spec, label) {
      const bar = el('div', 'pke-listen'); let plays = 0;
      const b = btn('', 'pke-play'); b.setAttribute('aria-label', `播放${label}`); b.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>';
      const t = el('span', '', `${label} · 点播放`);
      b.addEventListener('click', async () => {
        if (bar.dataset.on) { tts.cancelled = true; tts.stop(); delete bar.dataset.on; t.textContent = `${label} · 已播 ${plays} 次`; return; }
        sheet.querySelectorAll('.pke-listen[data-on]').forEach(x => delete x.dataset.on); bar.dataset.on = '1'; plays++;
        const ok = await tts.play(spec, rep => { t.textContent = `${label} · 第 ${rep + 1} 遍`; });
        delete bar.dataset.on; t.textContent = ok ? `${label} · 已播 ${plays} 次` : '这台电脑没有英文朗读声音';
      });
      bar.append(b, t); return bar;
    }
    function termMatchHallView(partItems, material) {
      const terms = parseTermList(material);
      const termMap = new Map(terms.map(x => [x.letter, x.text]));
      const examples = parseTermExamples(material).filter(x => termMap.has(x.letter));
      const exMap = new Map(examples.map(x => [x.letter, x.text]));
      const validLetters = new Set(terms.map(x => x.letter));
      const rows = groupTermRows(partItems, noOf);
      const stepV = rows.some(r => r.slots.length > 1) ? 2 : 1;
      const crossKey = partItems[0]?.id || 't4';
      let crossed = crossedByPart.get(crossKey);
      if (!crossed) { crossed = new Set(); crossedByPart.set(crossKey, crossed); }

      let activeIdx = partItems.findIndex(it => !answered(it));
      if (activeIdx < 0) activeIdx = 0;

      const board = el('div', 'pke-tm');
      const bank = el('div', 'pke-tm-bank');
      const bankHead = el('div', 'pke-tm-bank__head');
      const rangeText = terms.length ? `${terms[0].letter}–${terms[terms.length - 1].letter}` : '';
      const bankTitle = el('b', '', '英文术语表');
      if (rangeText) bankTitle.append(el('span', 'pke-tm-range pkg-num', rangeText));
      const bankStat = el('span', 'pke-tm-stat');
      bankHead.append(bankTitle, bankStat);
      const bankList = el('div', 'pke-tm-bank__list');
      bank.append(bankHead, bankList);

      const right = el('div', 'pke-tm-right');
      const tip = el('p', 'pke-tm-tip', '试卷原版排布：点任意括号后点左侧英文或直接按字母键填入，可先易后难；已选字母自动灰显排除（右键英文可划掉干扰项）。');
      const table = el('div', 'pke-tm-sheet');
      const foot = el('div', 'pke-tm-foot');
      const footStat = el('span', 'pke-tm-foot__stat');
      const ptsInfo = partItems[0]?.points ? el('small', 'pke-pts pkg-num', `每空 ${fmtScore(partItems[0].points)} 分 · 共 ${fmtScore(partItems.reduce((n, x) => n + x.points, 0))} 分`) : null;
      const clearAll = btn('清空本大题', 'pkb-link pke-tm-clearall', () => {
        for (const it of partItems) setAnswer(it, null);
        activeIdx = 0;
        paint();
      });
      foot.append(footStat);
      if (ptsInfo) foot.append(ptsInfo);
      foot.append(clearAll);
      right.append(tip, table, foot);
      board.append(bank, right);

      const termBtns = new Map();
      const exNodes = new Map();
      const slotNodes = [];
      let hoverLetter = '';
      let hoverSlotIdx = -1;

      const syncHover = () => {
        for (const [L, b] of termBtns) {
          let on = hoverLetter === L;
          if (!on && hoverSlotIdx >= 0) on = answers[partItems[hoverSlotIdx].id] === L;
          b.classList.toggle('is-hover-link', on);
        }
        for (const [L, node] of exNodes) {
          let on = hoverLetter === L;
          if (!on && hoverSlotIdx >= 0) on = answers[partItems[hoverSlotIdx].id] === L;
          node.classList.toggle('is-hover-link', on);
        }
        slotNodes.forEach((s, idx) => {
          let on = hoverSlotIdx === idx;
          if (!on && hoverLetter) on = answers[partItems[idx].id] === hoverLetter;
          s.root.classList.toggle('is-hover-link', on);
        });
      };

      const pickNextEmpty = fromIdx => {
        for (let step = 1; step <= partItems.length; step++) {
          const cand = (fromIdx + step) % partItems.length;
          if (!answered(partItems[cand])) return cand;
        }
        return fromIdx;
      };

      const assignLetter = (letter, {advance = true, toggle = false} = {}) => {
        const it = partItems[activeIdx];
        if (!it) return;
        if (toggle && answers[it.id] === letter) {
          setAnswer(it, null);
        } else {
          setAnswer(it, letter);
          crossed.delete(letter);
          if (advance) activeIdx = pickNextEmpty(activeIdx);
        }
        paint();
        slotNodes[activeIdx]?.root.focus({preventScroll: true});
      };

      for (const L of terms) {
        const b = btn('', 'pke-tm-term');
        b.dataset.letter = L.letter;
        const k = el('kbd', 'pke-tm-term__key pkg-num', L.letter);
        const en = latin(el('span', 'pke-tm-term__en', L.text), L.text);
        const tag = el('em', 'pke-tm-term__tag');
        tag.hidden = true;
        b.append(k, en, tag);
        b.addEventListener('click', () => assignLetter(L.letter, {advance: true, toggle: true}));
        b.addEventListener('contextmenu', e => {
          e.preventDefault();
          if (crossed.has(L.letter)) crossed.delete(L.letter);
          else crossed.add(L.letter);
          dirty = true;
          saveLocalDraft();
          paint();
        });
        b.addEventListener('mouseenter', () => { hoverLetter = L.letter; hoverSlotIdx = -1; syncHover(); });
        b.addEventListener('mouseleave', () => { hoverLetter = ''; hoverSlotIdx = -1; syncHover(); });
        bankList.append(b);
        termBtns.set(L.letter, b);
      }

      if (examples.length) {
        const exRow = el('div', 'pke-tm-row pke-tm-exrow');
        exRow.append(el('span', 'pke-tm-no pke-tm-exlabel', '示例'));
        const exWrap = el('div', 'pke-tm-slots pke-tm-exslots');
        for (const ex of examples) {
          const chip = btn('', 'pke-tm-ex');
          chip.dataset.letter = ex.letter;
          chip.title = termMap.get(ex.letter) ? `原卷示例：${ex.letter} — ${termMap.get(ex.letter)}（点击对照左侧）` : '原卷示例';
          chip.append(el('span', 'pke-tm-blank pkg-num', `（ ${ex.letter} ）`), el('span', 'pke-tm-zh', ex.text));
          chip.addEventListener('mouseenter', () => { hoverLetter = ex.letter; hoverSlotIdx = -1; syncHover(); });
          chip.addEventListener('mouseleave', () => { hoverLetter = ''; hoverSlotIdx = -1; syncHover(); });
          chip.addEventListener('click', () => {
            hoverLetter = ex.letter; hoverSlotIdx = -1; syncHover();
            termBtns.get(ex.letter)?.scrollIntoView({block: 'nearest', behavior: desk()?.motion?.reduced ? 'auto' : 'smooth'});
          });
          exWrap.append(chip);
          exNodes.set(ex.letter, chip);
        }
        exRow.append(exWrap);
        table.append(exRow);
      }

      for (const row of rows) {
        const rowEl = el('div', 'pke-tm-row' + (row.slots.length === 1 ? ' is-single' : ''));
        rowEl.append(el('span', 'pke-tm-no pkg-num', String(row.no ?? '')));
        const slotsWrap = el('div', 'pke-tm-slots');
        for (const s of row.slots) {
          const it = s.it;
          const idx = s.idx;
          const slotEl = el('div', 'pke-tm-slot');
          slotEl.dataset.item = it.id;
          slotEl.dataset.kind = it.kind;
          slotEl.setAttribute('role', 'button');
          slotEl.tabIndex = 0;
          const blankEl = el('span', 'pke-tm-blank pkg-num');
          const zhEl = el('span', 'pke-tm-zh', it.prompt || '');
          const dupEl = el('em', 'pke-tm-dup', '重复');
          dupEl.hidden = true;
          const clearBtn = btn('×', 'pke-tm-clear', e => {
            e.stopPropagation();
            setAnswer(it, null);
            activeIdx = idx;
            paint();
            slotEl.focus({preventScroll: true});
          });
          clearBtn.setAttribute('aria-label', `清除 ${it.prompt || ''}`);
          clearBtn.title = '清除这一空';
          clearBtn.hidden = true;
          const flag = btn('', 'pke-flag pke-tm-flag', e => {
            e.stopPropagation();
            flags.has(it.id) ? flags.delete(it.id) : flags.add(it.id);
            flag.setAttribute('aria-pressed', String(flags.has(it.id)));
            dirty = true;
            saveLocalDraft();
            refreshCard();
          });
          flag.setAttribute('aria-pressed', String(flags.has(it.id)));
          flag.setAttribute('aria-label', '标记待检查');
          flag.title = '标记待检查';
          flag.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 14V2.5h8l-1.6 3 1.6 3h-8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
          slotEl.append(blankEl, zhEl, dupEl, clearBtn, flag);
          const activate = () => { activeIdx = idx; paint(); slotEl.focus({preventScroll: true}); };
          slotEl.addEventListener('click', activate);
          slotEl.addEventListener('pke:focus-slot', activate);
          slotEl.addEventListener('mouseenter', () => { hoverLetter = ''; hoverSlotIdx = idx; syncHover(); });
          slotEl.addEventListener('mouseleave', () => { hoverLetter = ''; hoverSlotIdx = -1; syncHover(); });
          slotsWrap.append(slotEl);
          slotNodes[idx] = {root: slotEl, blank: blankEl, dup: dupEl, clear: clearBtn, flag};
        }
        rowEl.append(slotsWrap);
        table.append(rowEl);
      }

      board.addEventListener('keydown', e => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const k = String(e.key || '');
        const code = String(e.code || '');
        const upper = /^[a-z]$/i.test(k) ? k.toUpperCase() : /^Key([A-Z])$/.test(code) ? code.slice(3) : '';
        if (upper && validLetters.has(upper)) {
          e.preventDefault();
          assignLetter(upper, {advance: true});
          return;
        }
        if (k === 'Backspace' || k === 'Delete') {
          e.preventDefault();
          const curIt = partItems[activeIdx];
          if (curIt && answers[curIt.id]) {
            setAnswer(curIt, null);
          } else {
            activeIdx = (activeIdx - 1 + partItems.length) % partItems.length;
          }
          paint();
          slotNodes[activeIdx]?.root.focus({preventScroll: true});
          return;
        }
        if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(k)) {
          e.preventDefault();
          const delta = k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : k === 'ArrowDown' ? stepV : -stepV;
          activeIdx = (activeIdx + delta + partItems.length) % partItems.length;
          paint();
          slotNodes[activeIdx]?.root.focus({preventScroll: true});
        }
      });

      function paint() {
        const usage = new Map();
        let filled = 0;
        partItems.forEach((it, idx) => {
          const val = answers[it.id] ? String(answers[it.id]).trim().toUpperCase() : '';
          if (val) {
            filled++;
            if (!usage.has(val)) usage.set(val, []);
            usage.get(val).push({it, idx});
          }
        });
        const activeVal = answers[partItems[activeIdx]?.id] ? String(answers[partItems[activeIdx].id]).trim().toUpperCase() : '';
        let usedCount = 0;
        let exampleOnlyCount = 0;
        for (const L of terms) {
          const b = termBtns.get(L.letter);
          const list = usage.get(L.letter) || [];
          const used = list.length > 0;
          const exText = exMap.get(L.letter) || '';
          const isEx = Boolean(exText);
          if (used) usedCount++;
          else if (isEx) exampleOnlyCount++;
          const tag = b.querySelector('.pke-tm-term__tag');
          b.classList.toggle('is-used', used);
          b.classList.toggle('is-example', !used && isEx);
          b.classList.toggle('is-dup', list.length > 1 || (used && isEx));
          b.classList.toggle('is-crossed', !used && !isEx && crossed.has(L.letter));
          b.classList.toggle('is-linked', Boolean(activeVal) && activeVal === L.letter);
          if (used) {
            const first = list[0];
            const no = noOf.get(first.it.id);
            const pre = no != null ? `${no} ` : '';
            tag.textContent = list.length > 1
              ? `${pre}${first.it.prompt} 等${list.length}处`
              : isEx ? `示例冲突 · ${pre}${first.it.prompt}` : `${pre}${first.it.prompt}`;
            tag.hidden = false;
          } else if (isEx) {
            tag.textContent = `例 ${exText}`;
            tag.hidden = false;
          } else if (crossed.has(L.letter)) {
            tag.textContent = '已排除';
            tag.hidden = false;
          } else {
            tag.textContent = '';
            tag.hidden = true;
          }
        }
        const remainTerms = Math.max(0, terms.length - usedCount - exampleOnlyCount);
        bankStat.textContent = examples.length
          ? `已配 ${usedCount} · 示例 ${examples.length} · 剩 ${remainTerms} 项`
          : `已用 ${usedCount} · 剩 ${remainTerms} 项`;

        let hasDup = false;
        let hasExConflict = false;
        partItems.forEach((it, idx) => {
          const node = slotNodes[idx];
          const val = answers[it.id] ? String(answers[it.id]).trim().toUpperCase() : '';
          const dup = Boolean(val) && (usage.get(val)?.length || 0) > 1;
          const exHit = Boolean(val) && exMap.has(val);
          if (dup) hasDup = true;
          if (exHit) hasExConflict = true;
          node.root.classList.toggle('is-active', idx === activeIdx);
          node.root.classList.toggle('is-filled', Boolean(val));
          node.root.classList.toggle('is-dup', dup || exHit);
          node.blank.textContent = val ? `（ ${val} ）` : '（　）';
          node.dup.textContent = exHit ? '示例' : '重复';
          node.dup.hidden = !(dup || exHit);
          node.clear.hidden = !val;
        });
        const warnMsg = hasDup ? ' · 有重复字母，请检查' : hasExConflict ? ' · 选到了原卷示例项，请确认' : '';
        footStat.textContent = `已配 ${filled} / ${partItems.length}` + warnMsg;
        footStat.classList.toggle('is-warn', hasDup || hasExConflict);
        clearAll.hidden = filled === 0;
        syncHover();
      }

      paint();
      return board;
    }

    function itemView(it, partLetters) {
      const box = el('article', 'pke-item'); box.dataset.item = it.id; box.dataset.kind = it.kind;
      const no = el('span', 'pke-item__no pkg-num', String(noOf.get(it.id)));
      const flag = btn('', 'pke-flag', () => { flags.has(it.id) ? flags.delete(it.id) : flags.add(it.id); flag.setAttribute('aria-pressed', String(flags.has(it.id))); dirty = true; saveLocalDraft(); refreshCard(); });
      flag.setAttribute('aria-pressed', String(flags.has(it.id))); flag.setAttribute('aria-label', '标记待检查'); flag.title = '标记待检查';
      flag.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3.5 14V2.5h8l-1.6 3 1.6 3h-8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
      const main = el('div', 'pke-item__main');
      if (it.tts && it.kind !== 'listen-dictation') main.append(listenBar(it.tts, it.kind === 'listen-dialogue' ? '对话' : '问话'));
      const prompt = String(it.prompt || '').replace(/^\(听录音选答案\)$/, '');
      let writingForm = null;
      if (prompt) {
        if (it.kind === 'writing') {
          writingForm = createWritingForm(prompt, {
            interactive: true,
            readOnly: false,
            value: answers[it.id] || '',
            onChange: val => setAnswer(it, val),
          });
          main.append(writingForm.node);
        } else {
          const p = latin(el('p', 'pke-item__q'), prompt); p.textContent = prompt; if (it.base) p.append(el('span', 'pke-base', `（${it.base}）`)); main.append(p);
        }
      }
      main.append(el('small', 'pke-pts pkg-num', `${fmtScore(it.points)} 分`));
      if (it.options) {
        const ol = el('div', 'pke-opts'); ol.setAttribute('role', 'radiogroup');
        it.options.forEach((o, k) => { const b = btn('', 'pke-opt'); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(answers[it.id] === k)); b.append(el('i', '', LETTERS[k] || String(k + 1)), latin(el('span', '', o), o)); b.addEventListener('click', () => { const on = answers[it.id] === k; setAnswer(it, on ? null : k); ol.querySelectorAll('.pke-opt').forEach((x, j) => x.setAttribute('aria-checked', String(!on && j === k))); }); ol.append(b); });
        main.append(ol);
      } else if (it.kind === 'term-match') {
        const row = el('div', 'pke-letters');
        for (const L of (partLetters || [...LETTERS])) { const b = btn(L, 'pke-letter', () => { const on = answers[it.id] === L; setAnswer(it, on ? null : L); row.querySelectorAll('.pke-letter').forEach(x => x.setAttribute('aria-pressed', String(!on && x.textContent === L))); }); b.setAttribute('aria-pressed', String(answers[it.id] === L)); row.append(b); }
        main.append(row);
      } else if (it.kind === 'writing' && writingForm?.hasForm) {
        // 表格写作题已在印刷表格内生成对应 (1)–(5) 输入框和正文书写框，不再重复摆一个空大框
      } else if (['translate-passage', 'writing'].includes(it.kind)) {
        const ta = el('textarea', 'pke-write'); ta.rows = it.kind === 'writing' ? 12 : 8; ta.value = answers[it.id] || ''; ta.placeholder = it.kind === 'writing' ? '在这里写（80–100 词，支持换行）' : '在这里写译文';
        const cnt = el('small', 'pke-count pkg-num'); const upd = () => { const v = ta.value.trim(); cnt.textContent = it.kind === 'writing' ? `${v ? v.split(/\s+/).length : 0} 词` : `${v.replace(/\s/g, '').length} 字`; };
        ta.addEventListener('input', () => { setAnswer(it, ta.value); upd(); }); upd(); main.append(ta, cnt);
      } else {
        const inp = el('input', 'pke-fill'); inp.type = 'text'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.value = answers[it.id] || ''; inp.placeholder = it.kind === 'word-form' ? '正确形式' : '答案（1–3 词）';
        inp.addEventListener('input', () => setAnswer(it, inp.value.trim())); main.append(inp);
      }
      box.append(no, main, flag); return box;
    }
    // 保存 + 计时（支持暂停、暂离前同步落盘、防休眠误交卷、时间到弹选择）
    function renderTimer() {
      if (overtime) {
        tKicker.textContent = paused ? 'PAUSED · OVERTIME' : 'OVERTIME';
        tVal.textContent = '不限时';
        timer.dataset.low = '';
        timer.dataset.overtime = '1';
      } else {
        tKicker.textContent = paused ? 'PAUSED' : 'REMAINING';
        tVal.textContent = mmss(remainingMs);
        timer.dataset.low = !paused && remainingMs < 5 * 60000 ? '1' : '';
        timer.dataset.overtime = '';
      }
      timer.dataset.paused = paused ? '1' : '';
      pauseBtn.textContent = paused ? '继续' : '暂停';
    }
    async function flush({force = false, pausedFlag = undefined, quiet = false} = {}) {
      if (closed && !force) return true;
      if (!dirty && !force) return true;
      if (typeof pausedFlag === 'boolean') paused = pausedFlag;
      const runSave = async () => {
        if (closed && !force) return true;
        if (!dirty && !force) return true;
        saving = true;
        const snap = {...answers};
        dirty = false;
        const wantPaused = paused;
        saveLocalDraft({paused: wantPaused});
        const meta = {cur, flags: [...flags], crossed: crossedObj(), audioTime};
        const payload = {
          attemptId,
          answers: snap,
          replace: true,
          meta,
          remainingMs: Math.round(remainingMs),
          overtime,
          paused: wantPaused,
        };
        try {
          const res = await G().call('exam.save', payload);
          savedAt = res?.savedAt || Date.now();
          if (!quiet && save.isConnected) {
            save.textContent = wantPaused ? `已暂停并保存 ${clock(savedAt)}` : `已保存 ${clock(savedAt)}`;
            save.removeAttribute('data-err');
          }
          return true;
        } catch (e) {
          dirty = true;
          if (!quiet && save.isConnected) {
            save.textContent = '没存上，答案先留在这台电脑里';
            save.dataset.err = '1';
          }
          return false;
        } finally {
          saving = false;
        }
      };
      const prev = pendingSave || Promise.resolve();
      const job = prev.catch(() => {}).then(runSave);
      pendingSave = job;
      return job;
    }
    const saveTimer = setInterval(() => {
      if (closed || paused) return;
      if (dirty || Date.now() - savedAt >= 30000) flush({force: true});
    }, 15000);
    const tick = () => {
      if (closed) return;
      const now = Date.now();
      const rawDt = Math.max(0, now - lastTickAt);
      lastTickAt = now;
      if (paused || overtime) { renderTimer(); return; }
      // 系统休眠 / 切后台导致定时器停顿超过 15 秒：自动暂停并保存，不吞时间也不自动交卷
      if (rawDt > 15000) {
        pauseExam('检测到页面离开或电脑休眠，已自动暂停倒计时并保存进度。');
        return;
      }
      remainingMs = Math.max(0, remainingMs - rawDt);
      renderTimer();
      if (remainingMs <= 0 && !timeUpPrompted) askTimeUp({onEntry: false});
    };
    const tickTimer = setInterval(tick, 1000);
    const onHide = () => {
      if (!document.hidden || closed || submitting) return;
      saveLocalDraft();
      flush({force: true, quiet: true});
    };
    const onPageHide = () => {
      if (closed || submitting) return;
      paused = true;
      saveLocalDraft({paused: true});
      flush({force: true, pausedFlag: true, quiet: true});
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener?.('pagehide', onPageHide);
    const escape = () => {
      const m = hall.querySelector('.pke-modal');
      if (!m) return;
      if (m.classList.contains('pke-pause-ov')) { resumeExam(); return; }
      m.querySelector('.pke-modal__cancel, .pke-nav')?.click();
    };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); if (!e.defaultPrevented) { e.preventDefault(); escape(); } } };
    hall.addEventListener('keydown', onKey, true);
    function teardown() {
      if (closed) return;
      closed = true;
      tts.stop();
      try { audio?.pause(); } catch { /* ignore */ }
      clearInterval(saveTimer);
      clearInterval(tickTimer);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener?.('pagehide', onPageHide);
      hall.remove();
      delete r.dataset.exam;
    }
    function close(leaving, {silent = false} = {}) {
      if (closed) return;
      if (leaving) {
        paused = true;
        saveLocalDraft({paused: true});
        const doneSave = flush({force: true, pausedFlag: true, quiet: true});
        teardown();
        if (!silent) doneSave.finally(() => onLeave?.());
        return;
      }
      teardown();
    }
    async function leaveAndSave(triggerBtn) {
      if (leavingNow || closed) return;
      leavingNow = true;
      paused = true;
      lastTickAt = Date.now();
      tts.stop();
      try { audio?.pause(); } catch { /* ignore */ }
      renderTimer();
      if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = '保存中…'; }
      saveLocalDraft({paused: true});
      await flush({force: true, pausedFlag: true});
      teardown();
      onLeave?.();
    }
    async function abandonAndLeave(triggerBtn) {
      if (leavingNow || closed) return;
      leavingNow = true;
      paused = true;
      tts.stop();
      try { audio?.pause(); } catch { /* ignore */ }
      if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = '放弃中…'; }
      try {
        await G().call('exam.abandon', {attemptId});
      } catch (e) {
        leavingNow = false;
        if (triggerBtn) { triggerBtn.disabled = false; triggerBtn.textContent = '放弃本次'; }
        save.textContent = e.message || '放弃失败，请重试';
        save.dataset.err = '1';
        return;
      }
      store.del(draftKey);
      teardown();
      onLeave?.();
    }
    function pauseExam(reason = '') {
      if (closed || submitting || leavingNow) return;
      if (paused && pauseModal?.isConnected) return;
      paused = true;
      lastTickAt = Date.now();
      tts.stop();
      try { audio?.pause(); } catch { /* ignore */ }
      renderTimer();
      saveLocalDraft({paused: true});
      pauseModal?.remove();
      const m = el('div', 'pke-modal pke-pause-ov');
      const c = el('div', 'pke-modal__card');
      const doneCount = items.filter(answered).length;
      const status = el('p', 'pke-modal__meta pkg-num', `已答 ${doneCount} / ${items.length} 题 · 剩余 ${overtime ? '不限时' : mmss(remainingMs)} · 正在同步保存…`);
      c.append(
        el('h3', '', '考试已暂停'),
        el('p', '', reason || '倒计时已冻结，暂停或离开期间不会扣时间。已答题目、标记、排除项、当前部分和听力播放进度均已保存。'),
        status,
      );
      const row = el('div', 'pke-modal__act');
      const leaveBtn = btn('离开考场', 'pks-pull pke-nav', () => leaveAndSave(leaveBtn));
      const contBtn = btn('继续考试', 'pkg-btn', () => resumeExam());
      row.append(leaveBtn, contBtn);
      c.append(row);
      m.append(c);
      hall.append(m);
      pauseModal = m;
      contBtn.focus();
      flush({force: true, pausedFlag: true}).then(ok => {
        if (!status.isConnected) return;
        status.textContent = `已答 ${doneCount} / ${items.length} 题 · 剩余 ${overtime ? '不限时' : mmss(remainingMs)} · ${ok ? `已保存 ${clock(savedAt || Date.now())}` : '已暂存到本机草稿'}`;
      });
    }
    function resumeExam() {
      if (closed || submitting || leavingNow) return;
      pauseModal?.remove();
      pauseModal = null;
      paused = false;
      lastTickAt = Date.now();
      renderTimer();
      saveLocalDraft({paused: false});
      flush({force: true, pausedFlag: false});
      sheet.focus({preventScroll: true});
    }
    function askLeave() {
      if (closed || submitting || leavingNow) return;
      hall.querySelector('.pke-modal')?.remove();
      const doneCount = items.filter(answered).length;
      const m = el('div', 'pke-modal');
      const c = el('div', 'pke-modal__card');
      const back = document.activeElement;
      c.append(
        el('h3', '', '暂停并离开考场？'),
        el('p', '', '倒计时会立即暂停并保存。已答题目、标记、排除项、当前位置、听力进度与剩余时间都会保留，回来点「接着考」即可无缝继续。'),
        el('p', 'pke-modal__meta pkg-num', `已答 ${doneCount} / ${items.length} 题 · 待检查 ${flags.size} 题 · 剩余 ${overtime ? '不限时' : mmss(remainingMs)}`),
      );
      const row = el('div', 'pke-modal__act');
      const dropBtn = btn('放弃本次', 'pkb-link pke-danger', () => {
        m.remove();
        if (doneCount > 0) {
          confirmBox('确认放弃本次作答？', `当前已答 ${doneCount} 题，放弃后会清空这份草稿，不会记入成绩，也不会生成错题怪。`, '确认放弃', () => abandonAndLeave());
        } else {
          abandonAndLeave();
        }
      });
      const cancelBtn = btn('继续答题', 'pks-pull pke-nav pke-modal__cancel', () => { m.remove(); if (back?.isConnected) back.focus({preventScroll: true}); });
      const okBtn = btn('保存并暂停离开', 'pkg-btn', () => leaveAndSave(okBtn));
      row.append(dropBtn, cancelBtn, okBtn);
      c.append(row); m.append(c); hall.append(m);
      okBtn.focus();
    }
    function askTimeUp({onEntry = false} = {}) {
      if (closed || submitting || leavingNow) return;
      paused = true;
      timeUpPrompted = true;
      lastTickAt = Date.now();
      tts.stop();
      try { audio?.pause(); } catch { /* ignore */ }
      renderTimer();
      flush({force: true, pausedFlag: true});
      hall.querySelector('.pke-modal')?.remove();
      const doneCount = items.filter(answered).length;
      const m = el('div', 'pke-modal pke-timeup');
      const c = el('div', 'pke-modal__card');
      c.append(
        el('h3', '', onEntry ? '上次倒计时已到 00:00' : '考试时间到'),
        el('p', '', onEntry
          ? '没有直接帮你结算。你可以加时继续做、切换成不限时作答，或者现在交卷出分。'
          : '倒计时已结束，答案已自动保存。你可以现在交卷出分，也可以加时把剩下的题做完。'),
        el('p', 'pke-modal__meta pkg-num', `已答 ${doneCount} / ${items.length} 题 · 未答 ${items.length - doneCount} 题 · 待检查 ${flags.size} 题`),
      );
      const row = el('div', 'pke-modal__act');
      if (onEntry && doneCount === 0) {
        const dropBtn = btn('放弃草稿', 'pkb-link pke-danger', () => abandonAndLeave(dropBtn));
        row.append(dropBtn);
      }
      const unlimBtn = btn('不限时继续', 'pkb-link', () => {
        m.remove();
        overtime = true; paused = false; timeUpPrompted = false; lastTickAt = Date.now();
        renderTimer();
        flush({force: true, pausedFlag: false});
      });
      const extBtn = btn('加时 15 分钟', 'pks-pull pke-nav', () => {
        m.remove();
        remainingMs += 15 * 60000; paused = false; timeUpPrompted = false; lastTickAt = Date.now();
        renderTimer();
        flush({force: true, pausedFlag: false});
      });
      const subBtn = btn('立即交卷', 'pkg-btn', () => { m.remove(); doSubmit(true); });
      row.append(unlimBtn, extBtn, subBtn);
      c.append(row); m.append(c); hall.append(m);
      (onEntry ? extBtn : subBtn).focus();
    }
    function confirmBox(title, text, ok, onOk, extra) {
      const m = el('div', 'pke-modal'); const c = el('div', 'pke-modal__card'); c.append(el('h3', '', title), el('p', '', text)); if (extra) c.append(extra);
      const back = document.activeElement;
      const row = el('div', 'pke-modal__act'); row.append(btn('再看看', 'pks-pull pke-nav pke-modal__cancel', () => { m.remove(); if (back?.isConnected) back.focus({preventScroll: true}); }), btn(ok, 'pkg-btn', () => { m.remove(); onOk(); })); c.append(row); m.append(c); hall.append(m); row.lastChild.focus();
    }
    function askSubmit() {
      const blank = items.filter(it => !answered(it)).length;
      const ex = el('p', 'pke-modal__meta pkg-num', `已答 ${items.length - blank} / ${items.length} · 未答 ${blank} 题 · 待检查 ${flags.size} 题 · 剩余 ${overtime ? '不限时' : mmss(remainingMs)}`);
      confirmBox('交卷？', '交卷后立即出标准答案与对错，可以预览整卷并自由挑选任意一题点击「讲给我听」或「带读+搭配」。', '交卷', () => doSubmit(false), ex);
    }
    async function doSubmit(timeUp) {
      if (submitting || closed) return;
      submitting = true;
      paused = true;
      tts.stop();
      try { audio?.pause(); } catch { /* ignore */ }
      await flush({force: true, pausedFlag: false, quiet: true}).catch(() => {});
      try { await G().call('exam.submit', {attemptId}); } catch (e) {
        submitting = false;
        paused = false;
        lastTickAt = Date.now();
        if (!timeUp) { save.textContent = e.message || '交卷失败，再点一次'; save.dataset.err = '1'; return; }
      }
      store.del(draftKey); store.set('pinkie.exam.last', {attemptId, at: Date.now(), seen: false});
      close(false); onDone?.(attemptId, timeUp);
    }
    // 优先回到上次所在部分；否则落到第一个有题的部分（例如 2025.06 无听力）
    const firstNonEmpty = paper.sections.findIndex(s => s.items.length > 0);
    const startSec = savedCur != null && paper.sections[savedCur]?.items?.length ? savedCur : (firstNonEmpty >= 0 ? firstNonEmpty : 0);
    show(startSec);
    renderTimer();
    if (!overtime && remainingMs <= 0) askTimeUp({onEntry: true});
    sheet.tabIndex = -1; sheet.focus({preventScroll: true});
    return {close: (opts = {}) => close(true, opts), escape};
  }

  // ───────────── 整卷预览 & 按需挑题解析 ─────────────
  function openReview({review, filter = 'all', jumpId = null, onReport, onLeave}) {
    const r = root(); if (!r) return;
    const attemptId = review.attemptId;
    let onlyWrong = filter === 'wrong';
    let closed = false;
    const items = [];
    review.sections.forEach((sec, si) => sec.items.forEach(it => items.push({...it, sec: sec.id, si, no: it.no || items.length + 1})));
    const noOf = new Map(items.map(it => [it.id, it.no]));
    const isMiss = it => !it.subjective && !it.correct;
    const wrongTotal = items.filter(isMiss).length;
    const rightTotal = items.filter(it => !it.subjective && it.correct).length;
    const blankTotal = items.filter(it => !it.subjective && it.blank).length;
    const audio = review.audio?.url ? new Audio(review.audio.url) : null;
    if (audio) audio.preload = 'metadata';

    r.dataset.exam = 'on'; tts.stop();
    const hall = el('section', 'pke-hall is-review');
    hall.setAttribute('role', 'dialog');
    hall.setAttribute('aria-label', '整卷预览与解析');

    const top = el('header', 'pke-top pke-rev-top');
    const idBox = el('div', 'pke-top__id');
    idBox.append(el('small', 'pkb-kicker', `REVIEW · ${fmtScore(review.score)} / 100 分`), el('b', '', review.title || '模拟卷'));
    const tabs = el('nav', 'pke-tabs'); tabs.setAttribute('aria-label', '部分');
    const filterBox = el('div', 'pke-rev-filter');
    const btnAll = btn('看整卷', 'pke-rev-fbtn', () => { if (!onlyWrong) return; onlyWrong = false; syncFilter(); show(cur); });
    const btnWrong = btn(`只看错题 (${wrongTotal})`, 'pke-rev-fbtn', () => { if (onlyWrong) return; onlyWrong = true; syncFilter(); const target = review.sections[cur]?.items.some(isMiss) ? cur : review.sections.findIndex(s => s.items.some(isMiss)); show(target >= 0 ? target : cur); });
    btnWrong.disabled = wrongTotal === 0;
    filterBox.append(btnAll, btnWrong);
    const toReport = btn('成绩总览', 'pks-pull pke-nav', () => { close(); onReport?.(); });
    const quit = btn('退出', 'pkb-link', () => { close(); onLeave?.(); });
    top.append(idBox, tabs, filterBox, toReport, quit);

    const body = el('div', 'pke-body');
    const sheet = el('main', 'pke-paper pke-rev-paper');
    const side = el('aside', 'pke-card');
    body.append(sheet, side);
    hall.append(top, body);
    r.append(hall);

    let cur = 0;
    const tabBtns = review.sections.map((sec, i) => {
      const b = btn('', 'pke-tab', () => show(i));
      const secScore = (review.result?.sections || []).find(s => s.id === sec.id);
      const stat = secScore ? `${fmtScore(secScore.score)}/${fmtScore(secScore.max)}` : `${sec.items.length}`;
      b.append(el('small', '', `PART ${ROMAN[i]}`), el('b', '', PART_ZH[sec.id] || sec.title), el('em', 'pkg-num', stat));
      tabs.append(b);
      return b;
    });

    const cardHead = el('div', 'pke-card__head');
    cardHead.append(el('small', 'pkb-kicker', 'PAPER MAP · CLICK TO JUMP'), el('b', '', '整卷题卡'));
    const cardStat = el('div', 'pke-card__stat pkg-num', `对 ${rightTotal} · 错 ${wrongTotal - blankTotal} · 未答 ${blankTotal}`);
    const grid = el('div', 'pke-grid');
    const cells = items.map(it => {
      const cls = ['pke-cell', 'pkg-num', it.subjective ? 'is-subj' : it.correct ? 'is-right' : it.blank ? 'is-blank' : 'is-wrong'].join(' ');
      const c = btn(String(it.no), cls, () => jumpTo(it.id));
      c.dataset.item = it.id;
      c.title = it.subjective ? `第 ${it.no} 题（主观题 ${fmtScore(it.grade?.score ?? 0)}/${fmtScore(it.points)}）` : it.correct ? `第 ${it.no} 题（答对）` : it.blank ? `第 ${it.no} 题（未答）` : `第 ${it.no} 题（答错）`;
      grid.append(c);
      return c;
    });
    const legend = el('div', 'pke-card__legend');
    legend.innerHTML = '<span><i class="is-right"></i>对</span><span><i class="is-wrong"></i>错</span><span><i class="is-blank"></i>未答</span><span><i class="is-subj"></i>主观</span>';
    side.append(cardHead, cardStat, grid, legend);

    function syncFilter() {
      btnAll.setAttribute('aria-pressed', String(!onlyWrong));
      btnWrong.setAttribute('aria-pressed', String(onlyWrong));
    }
    function refreshCard() {
      items.forEach((it, idx) => { cells[idx].classList.toggle('is-here', it.si === cur); });
      tabBtns.forEach((b, idx) => b.setAttribute('aria-selected', String(idx === cur)));
    }
    function jumpTo(itemId) {
      const target = items.find(x => x.id === itemId);
      if (!target) return;
      if (onlyWrong && !isMiss(target)) { onlyWrong = false; syncFilter(); }
      show(target.si);
      requestAnimationFrame(() => {
        const node = sheet.querySelector(`[data-item="${target.id}"]`);
        if (node) {
          node.dispatchEvent(new CustomEvent('pke:focus-slot'));
          node.scrollIntoView({block: 'center', behavior: desk()?.motion?.reduced ? 'auto' : 'smooth'});
          node.classList.remove('is-pulse');
          void node.offsetWidth;
          node.classList.add('is-pulse');
        }
      });
    }

    function show(i) {
      cur = i; tts.stop(); sheet.replaceChildren(); sheet.scrollTop = 0;
      const sec = review.sections[i];
      const secScore = (review.result?.sections || []).find(s => s.id === sec.id);
      const secRight = sec.items.filter(it => !it.subjective && it.correct).length;
      const secMiss = sec.items.filter(isMiss).length;
      const head = el('header', 'pke-sec');
      const subText = secScore
        ? `${PART_ZH[sec.id] || ''} · 得 ${fmtScore(secScore.score)} / ${fmtScore(secScore.max)} 分${sec.items.some(x => !x.subjective) ? `（对 ${secRight} · 错/未答 ${secMiss}）` : ''}`
        : `${PART_ZH[sec.id] || ''}`;
      head.append(el('small', 'pkb-kicker', `PART ${ROMAN[i]} · REVIEW`), el('h2', '', sec.title.replace(/^Part [IVX]+\s*/, '')), el('p', 'pke-sec__zh', subText));
      sheet.append(head);

      if (audio && sec.id === 'listening') sheet.append(makeRecordBar(audio, '听力原录音 · 边听边对照原文'));

      const notes = String(sec.instructions || '').split('；');
      const parts = [];
      for (const it of sec.items) {
        let p = parts.find(x => x.id === it.part);
        if (!p) parts.push(p = {id: it.part, items: []});
        p.items.push(it);
      }
      let shownCount = 0;
      parts.forEach((p, pi) => {
        const visible = onlyWrong ? p.items.filter(isMiss) : p.items;
        if (!visible.length) return;
        shownCount += visible.length;
        const g = el('section', 'pke-part');
        const ph = el('div', 'pke-part__head');
        const note = (sec.parts || []).find(x => x.id === p.id)?.note ?? notes[pi] ?? '';
        const label = /^(section|task)\b/i.test(p.id) ? p.id.replace(/^(\w)/, c => c.toUpperCase()) : /^T\d/.test(p.id) ? `Task ${p.id.slice(1)}` : `Section ${p.id}`;
        ph.append(el('b', 'pkg-num', label), el('span', '', note));
        g.append(ph);
        const first = p.items[0];
        if (first.kind === 'term-match') {
          g.append(termMatchReviewView(p.items, visible, first.material));
        } else {
          if (first.material) {
            const m = el('div', 'pke-material');
            m.textContent = first.material;
            latin(m, first.material);
            g.append(m);
          }
          for (const it of visible) g.append(reviewItemView(it, null));
        }
        sheet.append(g);
      });

      if (!shownCount) {
        const empty = el('p', 'pke-notice', onlyWrong ? '这一部分没有错题，全部答对啦。可以切到「看整卷」浏览全部题目，或点其他部分。' : '本套卷暂无该部分题目。');
        sheet.append(empty);
      }

      const foot = el('footer', 'pke-foot');
      if (i > 0) foot.append(btn(`← PART ${ROMAN[i - 1]}`, 'pks-pull pke-nav', () => show(i - 1)));
      foot.append(el('span'));
      if (i < review.sections.length - 1) foot.append(btn(`PART ${ROMAN[i + 1]} →`, 'pks-pull pke-nav', () => show(i + 1)));
      else foot.append(btn('回成绩总览', 'pkg-btn', () => { close(); onReport?.(); }));
      sheet.append(foot);
      refreshCard();
    }

    function termMatchReviewView(allItems, visibleItems, material) {
      const terms = parseTermList(material);
      const termMap = new Map(terms.map(x => [x.letter, x.text]));
      const examples = parseTermExamples(material).filter(x => termMap.has(x.letter));
      const exMap = new Map(examples.map(x => [x.letter, x.text]));
      const visibleIds = new Set(visibleItems.map(x => x.id));
      const rows = groupTermRows(allItems, noOf);
      const wrongIdxs = allItems.map((it, idx) => (isMiss(it) ? idx : -1)).filter(x => x >= 0);
      let inspectIdx = wrongIdxs.length ? wrongIdxs[0] : 0;

      const wrap = el('div', 'pke-tm-rev-wrap');
      const board = el('div', 'pke-tm is-review');

      const bank = el('div', 'pke-tm-bank');
      const bankHead = el('div', 'pke-tm-bank__head');
      const rangeText = terms.length ? `${terms[0].letter}–${terms[terms.length - 1].letter}` : '';
      const bankTitle = el('b', '', '英文术语表');
      if (rangeText) bankTitle.append(el('span', 'pke-tm-range pkg-num', rangeText));
      const rightCount = allItems.filter(x => x.correct).length;
      const bankStat = el('span', 'pke-tm-stat', `对 ${rightCount} / ${allItems.length}`);
      bankHead.append(bankTitle, bankStat);
      const bankList = el('div', 'pke-tm-bank__list');
      bank.append(bankHead, bankList);

      const right = el('div', 'pke-tm-right');
      const tip = el('p', 'pke-tm-tip', '点击任意中文词可对照左侧英文，并在下方查看官方答案或按需点「讲给我听」/「带读+搭配」。');
      const table = el('div', 'pke-tm-sheet');
      const inspector = el('div', 'pke-tm-inspector');
      right.append(tip, table);
      board.append(bank, right);
      wrap.append(board, inspector);

      const ansByLetter = new Map();
      allItems.forEach((it, idx) => {
        const a = String(it.answer || it.key || '').trim().toUpperCase();
        if (a) {
          if (!ansByLetter.has(a)) ansByLetter.set(a, []);
          ansByLetter.get(a).push({it, idx});
        }
      });

      const termBtns = new Map();
      const exNodes = new Map();
      const slotNodes = [];
      let hoverLetter = '';
      let hoverSlotIdx = -1;

      const syncHover = () => {
        for (const [L, b] of termBtns) {
          let on = hoverLetter === L;
          if (!on && hoverSlotIdx >= 0) {
            const it = allItems[hoverSlotIdx];
            const ans = String(it.answer || it.key || '').trim().toUpperCase();
            const giv = it.given ? String(it.given).trim().toUpperCase() : '';
            on = ans === L || giv === L;
          }
          b.classList.toggle('is-hover-link', on);
        }
        for (const [L, node] of exNodes) {
          let on = hoverLetter === L;
          if (!on && hoverSlotIdx >= 0) {
            const it = allItems[hoverSlotIdx];
            const ans = String(it.answer || it.key || '').trim().toUpperCase();
            const giv = it.given ? String(it.given).trim().toUpperCase() : '';
            on = ans === L || giv === L;
          }
          node.classList.toggle('is-hover-link', on);
        }
        slotNodes.forEach((s, idx) => {
          let on = hoverSlotIdx === idx;
          if (!on && hoverLetter) {
            const it = allItems[idx];
            const ans = String(it.answer || it.key || '').trim().toUpperCase();
            const giv = it.given ? String(it.given).trim().toUpperCase() : '';
            on = ans === hoverLetter || giv === hoverLetter;
          }
          s.root.classList.toggle('is-hover-link', on);
        });
      };

      for (const L of terms) {
        const b = btn('', 'pke-tm-term');
        b.dataset.letter = L.letter;
        const k = el('kbd', 'pke-tm-term__key pkg-num', L.letter);
        const en = latin(el('span', 'pke-tm-term__en', L.text), L.text);
        const tag = el('em', 'pke-tm-term__tag');
        const hits = ansByLetter.get(L.letter) || [];
        const exText = exMap.get(L.letter) || '';
        if (hits.length) {
          const first = hits[0];
          const no = noOf.get(first.it.id);
          const pre = no != null ? `${no} ` : '';
          tag.textContent = `${pre}${first.it.prompt || ''}`;
          b.classList.add(hits.every(x => x.it.correct) ? 'is-graded-right' : 'is-graded-wrong');
        } else if (exText) {
          b.classList.add('is-example');
          tag.textContent = `例 ${exText}`;
        } else {
          tag.hidden = true;
        }
        b.append(k, en, tag);
        b.addEventListener('click', () => {
          const hit = hits[0]?.idx ?? allItems.findIndex(x => String(x.given || '').trim().toUpperCase() === L.letter);
          if (hit >= 0) { inspectIdx = hit; paintReview(); }
        });
        b.addEventListener('mouseenter', () => { hoverLetter = L.letter; hoverSlotIdx = -1; syncHover(); });
        b.addEventListener('mouseleave', () => { hoverLetter = ''; hoverSlotIdx = -1; syncHover(); });
        bankList.append(b);
        termBtns.set(L.letter, b);
      }

      if (examples.length) {
        const exRow = el('div', 'pke-tm-row pke-tm-exrow');
        exRow.append(el('span', 'pke-tm-no pke-tm-exlabel', '示例'));
        const exWrap = el('div', 'pke-tm-slots pke-tm-exslots');
        for (const ex of examples) {
          const chip = btn('', 'pke-tm-ex');
          chip.dataset.letter = ex.letter;
          chip.title = termMap.get(ex.letter) ? `原卷示例：${ex.letter} — ${termMap.get(ex.letter)}（点击对照左侧）` : '原卷示例';
          chip.append(el('span', 'pke-tm-blank pkg-num', `（ ${ex.letter} ）`), el('span', 'pke-tm-zh', ex.text));
          chip.addEventListener('mouseenter', () => { hoverLetter = ex.letter; hoverSlotIdx = -1; syncHover(); });
          chip.addEventListener('mouseleave', () => { hoverLetter = ''; hoverSlotIdx = -1; syncHover(); });
          chip.addEventListener('click', () => {
            hoverLetter = ex.letter; hoverSlotIdx = -1; syncHover();
            termBtns.get(ex.letter)?.scrollIntoView({block: 'nearest', behavior: desk()?.motion?.reduced ? 'auto' : 'smooth'});
          });
          exWrap.append(chip);
          exNodes.set(ex.letter, chip);
        }
        exRow.append(exWrap);
        table.append(exRow);
      }

      for (const row of rows) {
        const rowEl = el('div', 'pke-tm-row' + (row.slots.length === 1 ? ' is-single' : ''));
        rowEl.append(el('span', 'pke-tm-no pkg-num', String(row.no ?? '')));
        const slotsWrap = el('div', 'pke-tm-slots');
        for (const s of row.slots) {
          const it = s.it;
          const idx = s.idx;
          const slotEl = el('div', 'pke-tm-slot');
          slotEl.dataset.item = it.id;
          slotEl.dataset.kind = it.kind;
          slotEl.dataset.state = it.correct ? 'right' : it.blank ? 'blank' : 'wrong';
          slotEl.setAttribute('role', 'button');
          slotEl.tabIndex = 0;
          if (onlyWrong && !visibleIds.has(it.id)) slotEl.classList.add('is-muted');
          const ansL = String(it.answer || it.key || '').trim().toUpperCase();
          const givL = it.given ? String(it.given).trim().toUpperCase() : '';
          const blankText = it.correct ? `✓ ${ansL}` : it.blank ? `未填 → ${ansL}` : `✗ ${givL} → ${ansL}`;
          const blankEl = el('span', 'pke-tm-blank pkg-num', blankText);
          const zhEl = el('span', 'pke-tm-zh', it.prompt || '');
          slotEl.append(blankEl, zhEl);
          slotEl.classList.add(it.correct ? 'is-right' : it.blank ? 'is-blank' : 'is-wrong');
          const selectSlot = () => { inspectIdx = idx; paintReview(); };
          slotEl.addEventListener('click', selectSlot);
          slotEl.addEventListener('pke:focus-slot', selectSlot);
          slotEl.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); selectSlot(); } });
          slotEl.addEventListener('mouseenter', () => { hoverLetter = ''; hoverSlotIdx = idx; syncHover(); });
          slotEl.addEventListener('mouseleave', () => { hoverLetter = ''; hoverSlotIdx = -1; syncHover(); });
          slotsWrap.append(slotEl);
          slotNodes[idx] = {root: slotEl};
        }
        rowEl.append(slotsWrap);
        table.append(rowEl);
      }

      function renderInspector(it) {
        inspector.replaceChildren();
        inspector.dataset.itemId = it.id;
        const fb = el('div', 'pkp-fb pke-rev-fb pke-tm-rev-fb');
        fb.dataset.kind = it.correct ? 'right' : 'wrong';

        const topRow = el('div', 'pke-tm-rev-head');
        topRow.append(
          el('b', 'pke-tm-rev-title', `第 ${noOf.get(it.id)} 题 · ${it.prompt || ''}`),
          el('span', `pke-badge is-${it.correct ? 'right' : it.blank ? 'blank' : 'wrong'}`, it.correct ? '对' : it.blank ? '未答' : '错')
        );
        if (wrongIdxs.length > 1) {
          const nw = btn(`下一错题 (${wrongIdxs.length})`, 'pkb-link pke-tm-nextwrong', () => {
            const pos = wrongIdxs.indexOf(inspectIdx);
            inspectIdx = wrongIdxs[(pos + 1) % wrongIdxs.length];
            paintReview();
          });
          topRow.append(nw);
        }
        fb.append(topRow);

        const ansL = String(it.answer || it.key || '').trim().toUpperCase();
        const ansEn = termMap.get(ansL);
        const givL = it.given ? String(it.given).trim().toUpperCase() : '';
        const givEn = termMap.get(givL);
        const k = el('p', 'pkp-fb__key');
        k.append(el('small', '', '官方答案'), el('b', '', ansEn ? `${ansL} — ${ansEn}` : (it.key || ansL)));
        if (!it.correct && !it.blank && givL) {
          k.append(el('span', 'pke-rev-yours', `　·　你填了：${givEn ? `${givL} — ${givEn}` : givL}`));
        }
        fb.append(k);
        if (it.why) {
          const w = el('p', 'pkp-fb__why');
          w.append(el('small', '', '官方解析'), document.createTextNode(it.why));
          fb.append(w);
        }

        const actRow = el('div', 'pkp-row pke-rev-act');
        const explainBtn = btn('讲给我听', 'pkb-link');
        explainBtn.title = '完整讲解：考点、秒杀、逐词带读、翻译、选项扫盲、搭配';
        const readBtn = btn('带读+搭配', 'pkb-link pkp-read-btn');
        readBtn.title = '只看逐词带读、整句翻译，再补充 B 级高频固定搭配';
        const foldBtn = btn('收起讲解', 'pkb-link pke-rev-fold');
        foldBtn.hidden = true;
        let notice = null;
        let lectureEl = null;
        const modeButtons = [
          {mode: 'full', el: explainBtn, label: '讲给我听', retry: '再讲一次', busy: '碧琪在按标准答案讲…'},
          {mode: 'read', el: readBtn, label: '带读+搭配', retry: '重试带读', busy: '碧琪在准备带读和搭配…'},
        ];
        const resetLabels = activeMode => {
          for (const item of modeButtons) {
            item.el.disabled = false;
            item.el.textContent = item.label;
            item.el.setAttribute('aria-pressed', activeMode === item.mode ? 'true' : 'false');
          }
          foldBtn.hidden = !activeMode;
        };
        const showLecture = (text, mode, {scroll = true} = {}) => {
          lectureEl?.remove();
          lectureEl = renderLectureNode(text, mode);
          actRow.after(lectureEl);
          resetLabels(mode);
          if (scroll) lectureEl.scrollIntoView({block: 'nearest', behavior: desk()?.motion?.reduced ? 'auto' : 'smooth'});
        };
        foldBtn.addEventListener('click', () => {
          lectureEl?.remove(); lectureEl = null; it._collapsed = true; resetLabels(null);
        });
        const askMode = async item => {
          notice?.remove(); notice = null;
          it._collapsed = false;
          for (const other of modeButtons) { other.el.disabled = true; other.el.textContent = other === item ? item.busy : other.label; }
          const failed = message => {
            if (!inspector.isConnected || inspector.dataset.itemId !== it.id) return;
            for (const other of modeButtons) { other.el.disabled = false; other.el.textContent = other === item ? item.retry : other.label; }
            notice = el('p', 'pkp-fb__mon', message || '这次没有生成讲解，请检查内置模型后重试。');
            const switchModel = btn('切换模型', 'pkb-link', () => desk()?.openBuiltinModel?.());
            notice.append(document.createTextNode(' '), switchModel);
            actRow.after(notice);
          };
          try {
            const payload = item.mode === 'read' ? {attemptId, itemId: it.id, mode: 'read'} : {attemptId, itemId: it.id};
            const res = await G().call('exam.explain', payload, 260000);
            if (res?.text) {
              it.lectures = {...(it.lectures || {}), [item.mode]: res.text};
              it._lastMode = item.mode;
            }
            if (!inspector.isConnected || inspector.dataset.itemId !== it.id) return;
            if (res?.text) { showLecture(res.text, item.mode, {scroll: true}); return; }
            failed(res?.error);
          } catch (e) {
            failed(e.message || '讲解暂时没连上，请重试。');
          }
        };
        for (const item of modeButtons) {
          item.el.setAttribute('aria-pressed', 'false');
          item.el.addEventListener('click', () => void askMode(item));
        }
        actRow.append(explainBtn, readBtn, foldBtn);
        fb.append(actRow);

        if (!it._collapsed && it.lectures) {
          const mode = it._lastMode && it.lectures[it._lastMode] ? it._lastMode : (it.lectures.full ? 'full' : it.lectures.read ? 'read' : null);
          if (mode) showLecture(it.lectures[mode], mode, {scroll: false});
        }
        inspector.append(fb);
      }

      function paintReview() {
        const curIt = allItems[inspectIdx] || allItems[0];
        if (!curIt) return;
        const ansL = String(curIt.answer || curIt.key || '').trim().toUpperCase();
        const givL = !curIt.correct && curIt.given ? String(curIt.given).trim().toUpperCase() : '';
        for (const [L, b] of termBtns) {
          b.classList.toggle('is-linked', L === ansL);
          b.classList.toggle('is-linked-wrong', Boolean(givL) && L === givL);
        }
        slotNodes.forEach((s, idx) => s.root.classList.toggle('is-inspect', idx === inspectIdx));
        renderInspector(curIt);
        syncHover();
      }

      paintReview();
      return wrap;
    }

    function reviewItemView(it, partLetters) {
      const box = el('article', 'pke-item is-review-item');
      box.dataset.item = it.id;
      box.dataset.kind = it.kind;
      box.dataset.state = it.subjective ? 'subj' : it.correct ? 'right' : it.blank ? 'blank' : 'wrong';

      const noCol = el('div', 'pke-item__side');
      noCol.append(el('span', 'pke-item__no pkg-num', String(noOf.get(it.id))));
      const badgeText = it.subjective
        ? `${fmtScore(it.grade?.score ?? 0)}/${fmtScore(it.points)}`
        : it.correct ? '对' : it.blank ? '未答' : '错';
      noCol.append(el('span', `pke-badge is-${box.dataset.state}`, badgeText));

      const main = el('div', 'pke-item__main');
      const prompt = String(it.prompt || '').replace(/^\(听录音选答案\)$/, '');
      let reviewWritingForm = null;
      if (prompt) {
        if (it.kind === 'writing') {
          reviewWritingForm = createWritingForm(prompt, {
            interactive: true,
            readOnly: true,
            value: it.blank ? '' : String(it.given || ''),
          });
          main.append(reviewWritingForm.node);
        } else {
          const p = latin(el('p', 'pke-item__q'), prompt);
          p.textContent = prompt;
          if (it.base) p.append(el('span', 'pke-base', `（${it.base}）`));
          main.append(p);
        }
      }

      if (it.options) {
        const ol = el('div', 'pke-opts is-review');
        const givenIdx = it.given != null && it.given !== '' && Number.isInteger(Number(it.given)) ? Number(it.given) : -1;
        const altSet = new Set(Array.isArray(it.alt) ? it.alt : []);
        it.options.forEach((o, k) => {
          const row = el('div', 'pke-opt is-static');
          const isAns = k === it.answer || altSet.has(k);
          const isPicked = k === givenIdx;
          if (isAns) row.classList.add('is-answer');
          if (isPicked && !isAns) row.classList.add('is-wrong');
          if (isPicked) row.classList.add('is-picked');
          row.append(el('i', '', LETTERS[k] || String(k + 1)), latin(el('span', '', o), o));
          if (isAns) row.append(el('em', 'pke-opt__tag is-ans', isPicked ? '你的选择 · 正确' : '正确答案'));
          else if (isPicked) row.append(el('em', 'pke-opt__tag is-bad', '你的选择'));
          ol.append(row);
        });
        main.append(ol);
      } else if (it.kind === 'term-match') {
        const row = el('div', 'pke-letters is-review');
        const givenL = it.given ? String(it.given).trim().toUpperCase() : '';
        for (const L of (partLetters || [...LETTERS])) {
          const b = el('span', 'pke-letter is-static', L);
          if (L === it.answer) b.classList.add('is-answer');
          if (L === givenL && L !== it.answer) b.classList.add('is-wrong');
          if (L === givenL) b.classList.add('is-picked');
          row.append(b);
        }
        main.append(row);
      } else if (it.kind === 'writing' && reviewWritingForm?.hasForm) {
        // 表格写作题已在表格只读格内逐空回显作答
      } else {
        const mine = el('div', 'pke-rev-mine');
        mine.append(el('small', '', '你的作答'), el('p', it.blank ? 'is-empty' : '', it.blank ? '（未作答）' : String(it.given)));
        main.append(mine);
      }

      // 答案与解析卡：完全对齐外面刷题逻辑（先给官方答案/解析/原文，按需点「讲给我听」/「带读+搭配」）
      const fb = el('div', 'pkp-fb pke-rev-fb');
      fb.dataset.kind = it.subjective ? 'right' : it.correct ? 'right' : 'wrong';
      if (it.subjective && it.grade) {
        const gHead = el('p', 'pkp-fb__key');
        gHead.append(el('small', '', '阅卷得分'), el('b', 'pkg-num', `${fmtScore(it.grade.score)} / ${fmtScore(it.grade.max)} 分`));
        fb.append(gHead);
        if (it.grade.reason) {
          const gr = el('p', 'pkp-fb__why');
          gr.append(el('small', '', '评分理由'), document.createTextNode(it.grade.reason));
          fb.append(gr);
        }
        if (it.reference) {
          const ref = el('details', 'pkp-fb__ref');
          ref.open = true;
          ref.append(el('summary', '', '参考答案 / 范文'), el('p', '', it.reference));
          fb.append(ref);
        }
      } else {
        const k = el('p', 'pkp-fb__key');
        k.append(el('small', '', '官方答案'), el('b', '', it.key || ''));
        if (!it.correct && !it.blank && it.givenText) {
          k.append(el('span', 'pke-rev-yours', `　·　你填了：${it.givenText}`));
        }
        fb.append(k);
        if (it.why) {
          const w = el('p', 'pkp-fb__why');
          w.append(el('small', '', '官方解析'), document.createTextNode(it.why));
          fb.append(w);
        }
        if (it.script) {
          const s = el('p', 'pkp-fb__why');
          s.append(el('small', '', '录音原文'), document.createTextNode(it.script));
          fb.append(s);
        }
      }

      // 两个按需解析按键（与刷题完全同一套逻辑）
      const actRow = el('div', 'pkp-row pke-rev-act');
      const explainBtn = btn('讲给我听', 'pkb-link');
      explainBtn.title = '完整讲解：考点、秒杀、逐词带读、翻译、选项扫盲、搭配';
      const readBtn = btn('带读+搭配', 'pkb-link pkp-read-btn');
      readBtn.title = '只看逐词带读、整句翻译，再补充 B 级高频固定搭配';
      const foldBtn = btn('收起讲解', 'pkb-link pke-rev-fold');
      foldBtn.hidden = true;
      let notice = null;
      let lectureEl = null;
      const modeButtons = [
        {mode: 'full', el: explainBtn, label: '讲给我听', retry: '再讲一次', busy: '碧琪在按标准答案讲…'},
        {mode: 'read', el: readBtn, label: '带读+搭配', retry: '重试带读', busy: '碧琪在准备带读和搭配…'},
      ];
      const resetLabels = activeMode => {
        for (const item of modeButtons) {
          item.el.disabled = false;
          item.el.textContent = item.label;
          item.el.setAttribute('aria-pressed', activeMode === item.mode ? 'true' : 'false');
        }
        foldBtn.hidden = !activeMode;
      };
      const showLecture = (text, mode, {scroll = true} = {}) => {
        lectureEl?.remove();
        lectureEl = renderLectureNode(text, mode);
        actRow.after(lectureEl);
        resetLabels(mode);
        if (scroll) {
          lectureEl.scrollIntoView({block: 'nearest', behavior: desk()?.motion?.reduced ? 'auto' : 'smooth'});
        }
      };
      foldBtn.addEventListener('click', () => {
        lectureEl?.remove();
        lectureEl = null;
        it._collapsed = true;
        resetLabels(null);
      });
      const askMode = async item => {
        notice?.remove(); notice = null;
        it._collapsed = false;
        for (const other of modeButtons) { other.el.disabled = true; other.el.textContent = other === item ? item.busy : other.label; }
        const failed = message => {
          if (!fb.isConnected) return;
          for (const other of modeButtons) { other.el.disabled = false; other.el.textContent = other === item ? item.retry : other.label; }
          notice = el('p', 'pkp-fb__mon', message || '这次没有生成讲解，请检查内置模型后重试。');
          const switchModel = btn('切换模型', 'pkb-link', () => desk()?.openBuiltinModel?.());
          notice.append(document.createTextNode(' '), switchModel);
          actRow.after(notice);
        };
        try {
          const payload = item.mode === 'read' ? {attemptId, itemId: it.id, mode: 'read'} : {attemptId, itemId: it.id};
          const res = await G().call('exam.explain', payload, 260000);
          if (res?.text) {
            it.lectures = {...(it.lectures || {}), [item.mode]: res.text};
            it._lastMode = item.mode;
          }
          if (!fb.isConnected) return;
          if (res?.text) {
            showLecture(res.text, item.mode, {scroll: true});
            return;
          }
          failed(res?.error);
        } catch (e) {
          failed(e.message || '讲解暂时没连上，请重试。');
        }
      };
      for (const item of modeButtons) {
        item.el.setAttribute('aria-pressed', 'false');
        item.el.addEventListener('click', () => void askMode(item));
      }
      actRow.append(explainBtn, readBtn, foldBtn);
      fb.append(actRow);

      // 若本题已有缓存讲解且未被用户收起，直接展示
      if (!it._collapsed && it.lectures) {
        const mode = it._lastMode && it.lectures[it._lastMode] ? it._lastMode : (it.lectures.full ? 'full' : it.lectures.read ? 'read' : null);
        if (mode) showLecture(it.lectures[mode], mode, {scroll: false});
      }

      main.append(fb);
      box.append(noCol, main);
      return box;
    }

    const onKey = e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!e.defaultPrevented) { e.preventDefault(); close(); onReport?.(); }
      }
    };
    hall.addEventListener('keydown', onKey, true);
    function close() {
      if (closed) return;
      closed = true;
      tts.stop();
      try { audio?.pause(); } catch { /* ignore */ }
      hall.remove();
      delete r.dataset.exam;
    }

    syncFilter();
    if (jumpId) {
      jumpTo(jumpId);
    } else {
      const startIdx = onlyWrong
        ? review.sections.findIndex(s => s.items.some(isMiss))
        : review.sections.findIndex(s => s.items.length > 0);
      show(startIdx >= 0 ? startIdx : 0);
    }
    sheet.tabIndex = -1; sheet.focus({preventScroll: true});
    return {close, escape: () => { close(); onReport?.(); }};
  }

  // ───────────── Boss 结算 ─────────────
  async function bossSettle(host, result) {
    const g = G(), engine = fx(); const form = g.equippedForm?.();
    const before = result.bossBefore?.hpPercent ?? 100, after = result.bossAfter?.hpPercent ?? before; const broken = result.bossAfter?.phase === 'broken' && result.bossBefore?.phase !== 'broken';
    const ov = el('div', 'pke-boss'); ov.dataset.broken = broken ? '1' : '';
    const art = el('img', 'pke-boss__art'); art.alt = '巴别兽'; art.src = g.art('boss/babel/full') || g.art('boss/babel/portrait') || '';
    const plate = el('div', 'pke-boss__plate'); const name = el('div', 'pke-boss__name'); name.append(el('small', 'pkb-kicker', 'BOSS · THE BABEL BEAST'), el('b', '', '巴别兽'));
    const hp = el('div', 'pke-hp'); const hpFill = el('i'); const hpGhost = el('u'); hp.append(hpGhost, hpFill); const hpVal = el('span', 'pkg-num', `${Math.round(before)}%`);
    plate.append(name, hp, hpVal);
    const log = el('div', 'pke-boss__log'); const skip = btn('跳过', 'pkb-link pke-boss__skip');
    ov.append(art, plate, log, skip); host.append(ov);
    const setHp = v => { hpFill.style.transform = `scaleX(${Math.max(0, v) / 100})`; hpVal.textContent = `${Math.round(Math.max(0, v))}%`; };
    setHp(before); hpGhost.style.transform = `scaleX(${before / 100})`;
    let skipped = false; skip.addEventListener('click', () => { skipped = true; });
    const pause = async ms => { const t0 = Date.now(); while (!skipped && Date.now() - t0 < ms) await wait(40); };
    await wait(60); ov.classList.add('is-in'); await pause(700);
    const secs = result.sections || []; const total = secs.reduce((n, s) => n + s.score, 0) || 1; let hpNow = before;
    for (const [i, s] of secs.entries()) {
      if (skipped) break;
      const row = el('div', 'pke-strike'); row.append(el('small', 'pkb-kicker', `PART ${ROMAN[i]}`), el('b', '', PART_ZH[s.id] || s.id), el('em', 'pkg-num', `${fmtScore(s.score)} / ${fmtScore(s.max)}`)); if (s.crit) row.append(el('strong', '', 'CRITICAL'));
      log.append(row);
      try { engine?.hit(form?.hit || 'sparkle', art, {crit: s.crit, palette: form?.palette, form: g.fxForm?.(form)}); } catch { /* 只有数字 */ }
      try { if (!document.documentElement.hasAttribute('data-pinkie-reduce-motion')) art.animate([{transform: 'translate(-50%,-50%) scale(1)', filter: 'drop-shadow(0 40px 60px rgba(0,0,0,.6))'}, {transform: `translate(calc(-50% + ${s.crit ? 22 : 12}px),-50%) scale(.985)`, filter: 'drop-shadow(0 40px 60px rgba(0,0,0,.6)) brightness(1.6) saturate(.6)', offset: .12}, {transform: 'translate(-50%,-50%) scale(1)', filter: 'drop-shadow(0 40px 60px rgba(0,0,0,.6))'}], {duration: s.crit ? 520 : 380, easing: 'cubic-bezier(.16,1,.3,1)'}); } catch { /* ignore */ }
      const dmg = el('div', `pke-dmg pkg-num${s.crit ? ' is-crit' : ''}`, `−${fmtScore(s.score)}`); dmg.style.left = `${46 + (i % 2 ? 9 : -7) + i * 2}%`; ov.append(dmg);
      hpNow = before - (before - after) * (secs.slice(0, i + 1).reduce((n, x) => n + x.score, 0) / total); setHp(hpNow);
      setTimeout(() => { hpGhost.style.transform = `scaleX(${Math.max(0, hpNow) / 100})`; }, 520);
      await pause(s.crit ? 950 : 680);
    }
    setHp(after); hpGhost.style.transform = `scaleX(${Math.max(0, after) / 100})`;
    if (broken && !skipped) {
      art.src = g.art('boss/babel/broken') || art.src;
      try { await engine?.cinematic('beam', {text: '破防', sub: 'THE BABEL BEAST IS BROKEN', kicker: '巴别兽', art: g.art('boss/babel/broken'), palette: ['#FFE9B0', '#C99A3E', '#FFF6DC'], particle: 'gold', form: g.fxForm?.(form)}); } catch { /* ignore */ }
    } else await pause(500);
    ov.classList.add('is-out'); await wait(360); ov.remove();
    try { g.play?.(result.awards || []); } catch { /* ignore */ }
  }

  // ───────────── 成绩报告 ─────────────
  function report(host, result, {onReview, onMap, onHunt, onAgain}) {
    const box = el('section', 'pke-report');
    const head = el('div', 'pke-report__head');
    const big = el('div', 'pke-score');
    big.append(el('small', 'pkb-kicker', result.title ? `SCORE · ${result.title}` : 'SCORE'), el('b', 'pkg-num', fmtScore(result.score)), el('span', 'pkg-num', '/ 100'));
    const verdict = result.score >= 70 ? '稳过线以上' : result.score >= 60 ? '过了及格线，离稳过线还差一点' : `离及格线还差 ${fmtScore(60 - result.score)} 分`;
    const line = el('div', 'pke-line'); const bar = el('div', 'pke-line__bar'); const fill = el('i'); fill.style.transform = `scaleX(${Math.min(100, result.score) / 100})`; bar.append(fill);
    for (const [v, label] of [[60, '及格 60'], [70, '稳过 70']]) { const m = el('span', 'pke-line__mark'); m.style.left = `${v}%`; m.append(el('em', 'pkg-num', label)); bar.append(m); }
    const sum = result.summary;
    const sumText = sum ? ` · 客观题 对 ${sum.right} / 错 ${sum.wrong} / 未答 ${sum.blank}` : '';
    line.append(bar, el('p', '', `${verdict} · 预估分 ${fmtScore(result.predicted ?? result.score)}${sumText}`));
    head.append(big, line); box.append(head);

    // 顶部主入口：直接进「预览整卷 & 挑题解析」，不用在列表里干看
    const misses = result.explained || [];
    if (onReview) {
      const quick = el('div', 'pke-report__quick');
      quick.append(
        btn('预览整卷 & 挑题解析', 'pkg-btn pke-rev-launch', () => onReview({filter: 'all'})),
        ...(misses.length ? [btn(`只看错题解析（${misses.length} 题）`, 'pks-pull pke-nav', () => onReview({filter: 'wrong'}))] : []),
        el('span', 'pke-report__hint', '全部标准答案和官方解析已就绪，进整卷后想听哪题再点「讲给我听」或「带读+搭配」。'),
      );
      box.append(quick);
    }

    const rows = el('div', 'pke-rows');
    (result.sections || []).forEach((s, i) => { const r = el('div', 'pke-row'); const b = el('div', 'pke-row__bar'); const f = el('i'); f.style.transform = `scaleX(${s.max ? s.score / s.max : 0})`; b.append(f); r.append(el('small', 'pkb-kicker', `PART ${ROMAN[i]}`), el('b', '', PART_ZH[s.id] || s.id), b, el('em', 'pkg-num', `${fmtScore(s.score)} / ${fmtScore(s.max)}`)); if (s.crit) r.dataset.crit = '1'; rows.append(r); });
    box.append(rows);

    const notes = Object.entries(result.notes || {});
    if (misses.length) {
      const block = el('div', 'pke-misses');
      block.append(el('small', 'pkb-kicker', `ANSWER KEY · 错题与未答（${misses.length} 题，点任意一题直接进卷精讲）`));
      for (const m of misses) {
        const it = el('article', 'pke-miss');
        const topRow = el('div', 'pke-miss__top');
        topRow.append(el('b', '', `${m.no ? `第 ${m.no} 题` : (PART_ZH[m.section] || '这题')}${m.blank ? ' · 未答' : ''}`));
        if (onReview && m.id) {
          topRow.append(btn('进卷看解析 →', 'pkb-link pke-miss__go', () => onReview({filter: 'all', jumpId: m.id})));
        }
        it.append(topRow);
        if (m.stem) it.append(el('p', '', m.stem));
        if (m.yours) it.append(el('p', '', `你的答案：${m.yours}`));
        it.append(el('p', 'pke-miss__key', `标准答案：${m.standard}`));
        if (m.text) it.append(el('p', 'pke-miss__why', m.text));
        block.append(it);
      }
      box.append(block);
    }
    if (notes.length) {
      const n = el('div', 'pke-notes');
      n.append(el('small', 'pkb-kicker', 'MARKER’S NOTES'));
      for (const [id, v] of notes) {
        const it = el('div', 'pke-note');
        it.append(el('b', '', /^writing/.test(id) ? '作文' : '翻译段落'), el('em', 'pkg-num', `${fmtScore(v.score)} 分`));
        if (v.standard) it.append(el('p', 'pke-miss__key', `参考答案：${v.standard}`));
        it.append(el('p', '', v.reason || ''));
        if (v.source === 'local') it.append(el('small', '', '可在整卷预览中对照参考答案，或点击「讲给我听」细看'));
        n.append(it);
      }
      box.append(n);
    }
    if (result.review?.text) { const rv = el('blockquote', 'pke-review'); rv.append(el('p', '', result.review.text), el('cite', '', '— 碧琪')); box.append(rv); }
    const act = el('div', 'pke-report__act'); const mons = (result.monstersSpawned || []).length;
    const backView = (() => { const v = desk()?.pane?.()?.state?.returnView; return v && v !== 'gameexam' ? v : 'today'; })();
    const backName = desk()?.backName?.(backView) || '返回';
    if (onReview) act.append(btn('预览整卷 & 挑题解析', 'pkg-btn', () => onReview({filter: 'all'})));
    if (mons) { act.append(el('span', 'pke-mons', `${mons} 道错题变成了错题怪，回到了地图上`), btn('去地图看看', 'pks-pull pke-nav', onMap), btn('去讨伐', 'pks-pull pke-nav', onHunt)); }
    act.append(btn('回考场选卷', 'pkb-link', onAgain), btn(backName, 'pkb-link', () => desk()?.go(backView)));
    box.append(act); host.append(box); return box;
  }

  // ───────────── 大厅 ─────────────
  async function mountExam(host, ctx) {
    host.classList.add('pke-page');
    const g = G(); let alive = true, pollT = 0, hall = null;
    const head = el('header', 'pkb-page__head pks-head');
    const x = btn('×', 'pkb-x', () => (g.goBack ? g.goBack() : desk()?.go('today'))); x.setAttribute('aria-label', g.backLabel?.() || '回营地'); x.title = x.getAttribute('aria-label');
    const t = el('div'); t.append(el('small', 'pkb-kicker', 'EXAMINATION HALL · PRETCO-B'), el('h2', '', '考场'));
    const hudBox = el('div', 'pkb-page__hud'); head.append(x, t, hudBox); host.append(head);
    const main = el('div', 'pke-lobby'); host.append(main);
    try { await Promise.all([g.manifest(), g.forms(), g.state()]); g.hud(hudBox, {compact: true}); } catch { /* HUD 可选 */ }
    const call = (m, p, timeout) => g.call(m, p, timeout);

    // 放弃大厅里的未交卷草稿（不记分、不生错题怪）
    function abandonOpen(op, triggerBtn) {
      if (!op?.openAttemptId) return;
      const m = el('div', 'pke-modal pke-lobby-modal');
      const c = el('div', 'pke-modal__card');
      const timeDesc = op.openOvertime ? '不限时' : `剩余 ${mmss(op.openRemainingMs ?? 0)}`;
      c.append(
        el('h3', '', '放弃这次未交卷的记录？'),
        el('p', '', `${op.title || op.paperId}（已答 ${op.openDone || 0} 题 · ${timeDesc}）。放弃后草稿会被清空，不会记入成绩，也不会生成错题怪。`),
      );
      const row = el('div', 'pke-modal__act');
      const cancelBtn = btn('再看看', 'pks-pull pke-nav', () => m.remove());
      const okBtn = btn('确认放弃', 'pkg-btn', async () => {
        okBtn.disabled = true;
        okBtn.textContent = '放弃中…';
        if (triggerBtn) triggerBtn.disabled = true;
        try {
          await call('exam.abandon', {attemptId: op.openAttemptId});
          store.del(`pinkie.exam.draft.${op.openAttemptId}`);
          m.remove();
          lobby();
        } catch (e) {
          g.toast?.(e.message || '放弃失败');
          okBtn.disabled = false;
          okBtn.textContent = '确认放弃';
          if (triggerBtn) triggerBtn.disabled = false;
        }
      });
      row.append(cancelBtn, okBtn);
      c.append(row); m.append(c);
      m.addEventListener('click', ev => { if (ev.target === m) m.remove(); });
      (root() || host).append(m);
      cancelBtn.focus();
    }

    // 考过的卷子点开时：直接选择「预览上次答卷与解析」还是「再考一次」；若同时有未交卷草稿，也支持接着考或放弃草稿
    function choosePaperAction(p, b) {
      const m = el('div', 'pke-modal pke-lobby-modal');
      const c = el('div', 'pke-modal__card');
      if (p.open && p.lastAttemptId) {
        const timeDesc = p.openOvertime ? '不限时' : `剩余 ${mmss(p.openRemainingMs ?? 0)}`;
        c.append(
          el('h3', '', p.title || '真题卷'),
          el('p', '', `这套卷有未交卷的进度（已答 ${p.openDone || 0} 题 · ${timeDesc}），之前也交过卷${p.best != null ? `（最高 ${fmtScore(p.best)} 分）` : ''}。要接着考，还是回看上次整卷解析？`),
        );
        const row = el('div', 'pke-modal__act');
        row.append(
          btn('取消', 'pkb-link', () => m.remove()),
          ...(p.openAttemptId ? [btn('放弃草稿', 'pkb-link pke-danger', () => { m.remove(); abandonOpen(p, b); })] : []),
          btn('看上次解析', 'pks-pull pke-nav', () => { m.remove(); openPaperReview(p.lastAttemptId, {filter: 'all'}); }),
          btn('接着考', 'pkg-btn', () => { m.remove(); begin(p, b); }),
        );
        c.append(row); m.append(c);
        m.addEventListener('click', ev => { if (ev.target === m) m.remove(); });
        (root() || host).append(m);
        row.lastChild.focus();
        return;
      }
      c.append(
        el('h3', '', p.title || '真题卷'),
        el('p', '', `这套卷考过 ${p.attempts} 次${p.best != null ? `（最高 ${fmtScore(p.best)} 分）` : ''}。要回看上次的整卷答案与解析，还是重新开考？`),
      );
      const row = el('div', 'pke-modal__act');
      row.append(
        btn('取消', 'pkb-link', () => m.remove()),
        btn('再考一次', 'pks-pull pke-nav', () => { m.remove(); begin(p, b); }),
        btn('预览整卷与解析', 'pkg-btn', () => { m.remove(); openPaperReview(p.lastAttemptId, {filter: 'all'}); }),
      );
      c.append(row); m.append(c);
      m.addEventListener('click', ev => { if (ev.target === m) m.remove(); });
      (root() || host).append(m);
      row.lastChild.focus();
    }

    async function lobby() {
      clearTimeout(pollT); main.replaceChildren(); main.classList.remove('is-report');
      let boss = null, list = {papers: [], format: null};
      try { [boss, list] = await Promise.all([call('boss.state', {exam: EXAM}), call('exam.papers', {exam: EXAM})]); } catch (e) { main.append(el('p', 'pkb-empty', e.message || '考场打不开')); return; }
      if (!alive) return;
      // 巴别兽
      const bp = el('section', 'pke-bosscard'); bp.dataset.phase = boss.phase || 'normal';
      const img = el('img', 'pke-bosscard__art'); img.alt = ''; img.src = g.art(boss.phase === 'broken' || boss.phase === 'done' ? 'boss/babel/broken' : 'boss/babel/portrait') || '';
      const info = el('div', 'pke-bosscard__info');
      info.append(el('small', 'pkb-kicker', `BOSS · ${boss.daysLeft > 0 ? `D−${boss.daysLeft}` : boss.daysLeft === 0 ? 'EXAM DAY' : 'AFTER'}`), el('h3', '', boss.name || '巴别兽'));
      const hp = el('div', 'pke-hp is-static'); const f = el('i'); f.style.transform = `scaleX(${(boss.hpPercent ?? 100) / 100})`; hp.append(f); info.append(hp);
      const facts = el('dl', 'pke-facts');
      for (const [k, v] of [['离稳过线', boss.gap > 0 ? `${fmtScore(boss.gap)} 分` : '已经稳了'], ['预估分', boss.bestPredicted ? fmtScore(boss.bestPredicted) : '—'], ['考试日', `${String(boss.examDate || '2026-12-13').slice(5).replace('-', ' 月 ')} 日`]]) { facts.append(el('dt', '', k), el('dd', 'pkg-num', v)); }
      info.append(facts, el('p', 'pke-bosscard__tip', boss.phase === 'broken' ? '巴别兽已经破防。安心上考场。' : '每交一份卷，五个部分各打它一下；某部分拿到 90% 以上是暴击。'));
      bp.append(img, info);
      // 卷子：左「历年真题」（按年份），右「仿真卷」
      const pc = el('section', 'pke-papers');
      const realCol = el('div', 'pke-shelf pke-shelf--real'); const simCol = el('div', 'pke-shelf pke-shelf--sim');
      const rs = list.realStatus || {};
      realCol.append(el('small', 'pkb-kicker', `PAST PAPERS · ${list.real?.length || 0} SETS`), el('h3', '', '历年真题'));
      const prep = el('p', 'pke-prep pkg-num');
      const found = Math.max(rs.found || 0, list.real?.length || 0);
      prep.textContent = rs.state === 'preparing' ? `U 盘里找到 ${found} 套卷，已备好 ${rs.ready} 套 · 正在整理 ${rs.preparing || ''}` : found ? `已备好 ${rs.ready} 套真题（含 2025–2013 年）${rs.ready < found ? (rs.mounted ? ' · 剩下的碧琪会接着整理' : ' · 插上 U 盘碧琪接着整理') : ''}` : (rs.mounted ? 'U 盘插着，碧琪在找卷子…' : '插上放着 B 级真题的 U 盘，碧琪会把每一套整理成考场整卷。');
      if (found) { const bar = el('i', 'pke-prep__bar'); const f = el('u'); f.style.transform = `scaleX(${found ? Math.min(1, rs.ready / found) : 0})`; bar.append(f); prep.append(bar); }
      realCol.append(prep);
      const years = new Map(); const mocks = [];
      for (const p of list.real || []) { if (p.kind === 'mock') mocks.push(p); else { if (!years.has(p.year)) years.set(p.year, []); years.get(p.year).push(p); } }
      const chip = p => {
        const c = btn('', 'pke-chip'); c.dataset.done = p.attempts ? '1' : ''; if (p.open) c.dataset.open = '1';
        const openTime = p.open ? (p.openOvertime ? '不限时' : `剩余 ${mmss(p.openRemainingMs ?? 0)}`) : '';
        c.title = `${p.title}${p.audio ? ' · 原录音' : ' · 无录音'}${p.open ? ` · 未交卷（已答 ${p.openDone || 0} 题 · ${openTime}）` : p.lastAttemptId ? ' · 点击可回看整卷或重考' : ''}`;
        c.append(el('b', 'pkg-num', p.kind === 'mock' ? `0${p.title.replace(/\D/g, '')}`.slice(-2) : `${String(p.month).padStart(2, '0')}`), el('small', '', p.kind === 'mock' ? '模拟' : '月'));
        c.append(el('em', 'pkg-num', p.open ? (p.openDone ? `接着考 ${p.openDone}` : '接着考') : p.best != null ? `${fmtScore(p.best)}分` : p.attempts ? '已考' : p.audio ? '' : '无录音'));
        c.addEventListener('click', () => {
          if (p.lastAttemptId) choosePaperAction(p, c);
          else begin(p, c);
        });
        return c;
      };
      const ylist = el('div', 'pke-years');
      for (const [y, ps] of [...years.entries()].sort((a, b) => b[0] - a[0])) { const row = el('div', 'pke-year'); row.append(el('b', 'pkg-num', String(y))); const cs = el('div', 'pke-chips'); for (const p of ps.sort((a, b) => b.month - a.month)) cs.append(chip(p)); row.append(cs); ylist.append(row); }
      if (mocks.length) { const row = el('div', 'pke-year is-mock'); row.append(el('b', '', '模拟卷')); const cs = el('div', 'pke-chips'); for (const p of mocks) cs.append(chip(p)); row.append(cs); ylist.append(row); }
      if (!years.size && !mocks.length) ylist.append(el('p', 'pkb-empty', '还没有整理好的真题。'));
      realCol.append(ylist);
      if (rs.mounted && rs.state !== 'preparing' && (rs.ready < found || !found)) realCol.append(btn('再扫一遍 U 盘', 'pkb-link', async ev => { ev.currentTarget.disabled = true; try { await call('exam.realSync', {}); } catch (e) { g.toast?.(e.message); } setTimeout(() => { if (alive && !hall) lobby(); }, 1200); }));
      simCol.append(el('small', 'pkb-kicker', 'SIMULATED · BY 碧琪'), el('h3', '', '仿真卷'));
      const ul = el('div', 'pke-plist');
      const last = store.get('pinkie.exam.last');
      const lastAttemptId = last?.attemptId || list.latestAttemptId || null;
      if (!list.papers.length) ul.append(el('p', 'pkb-empty', '还没有仿真卷。点下面「出一份新卷」，碧琪按 B 级官方题型出整套。'));
      const hasReady = list.papers.some(p => p.status === 'ready'); let failedShown = false;
      for (const p of list.papers) {
        if (p.status === 'failed') { if (hasReady || failedShown) continue; failedShown = true; }
        const row = el('div', 'pke-prow'); row.dataset.status = p.status;
        const meta = el('div'); meta.append(el('b', '', p.title), el('small', 'pkg-num', p.status === 'generating' ? '出卷中 · 大约几分钟' : p.status === 'failed' ? '碧琪离线，这份没出成；联网后点「出一份新卷」' : `${new Date(p.createdAt).toLocaleDateString('zh-CN', {month: 'numeric', day: 'numeric'})} · 考过 ${p.attempts} 次${p.best != null ? ` · 最好 ${fmtScore(p.best)}` : ''}`));
        row.append(meta);
        if (p.status === 'ready') {
          const acts = el('div', 'pke-prow__act');
          if (!p.open && p.lastAttemptId) acts.append(btn('看卷子', 'pkb-link', () => openPaperReview(p.lastAttemptId, {filter: 'all'})));
          acts.append(btn(p.open ? (p.openDone ? `接着考 (${p.openDone})` : '接着考') : p.attempts ? '再考' : '开考', p.attempts && !p.open ? 'pks-pull pke-nav' : 'pkg-btn', ev => begin(p, ev.currentTarget)));
          row.append(acts);
        } else if (p.status === 'generating') row.append(el('span', 'pke-spin', '出卷中'));
        ul.append(row);
      }
      simCol.append(ul);
      const gen = btn('出一份新卷', 'pkb-link', async () => { gen.disabled = true; try { await call('exam.generate', {exam: EXAM}); } catch (e) { g.toast?.(e.message); } lobby(); });
      const prow = el('div', 'pke-papers__act'); prow.append(gen);
      if (lastAttemptId) {
        prow.append(
          btn('上一次的成绩', 'pkb-link', () => showResult(lastAttemptId, {replay: Boolean(last?.attemptId === lastAttemptId && !last.seen)})),
          btn('回看上次整卷', 'pkb-link', () => openPaperReview(lastAttemptId, {filter: 'all'})),
        );
      }
      simCol.append(prow);
      pc.append(realCol, simCol);
      // 题型
      const fm = el('section', 'pke-format'); fm.append(el('small', 'pkb-kicker', 'FORMAT · 120 MIN · 100 PTS'));
      const tbl = el('div', 'pke-ftable');
      (list.format?.sections || []).forEach((s, i) => { const r = el('div', 'pke-frow'); r.append(el('small', 'pkg-num', ROMAN[i]), el('b', '', PART_ZH[s.id] || s.title), el('span', '', s.parts.map(p => p.note.split('，')[0].split('（')[0]).join(' · ')), el('em', 'pkg-num', `${s.points} 分 · ${s.timeMin}′`)); tbl.append(r); });
      fm.append(tbl, el('p', 'pke-format__tip', '考试中安静无提示、每 15 秒自动保存；随时可暂停或暂离，倒计时会冻结并保留全部答案与录音进度。交卷后立即出标准答案，进「预览整卷」可自由挑题点「讲给我听」或「带读+搭配」。'));
      // 真分数
      const real = el('section', 'pke-real'); real.append(el('small', 'pkb-kicker', 'THE REAL ONE'), el('h3', '', '真实成绩'));
      if ((boss.daysLeft ?? 1) > 0) real.append(el('p', '', `12 月 13 日考完，成绩出来以后填在这里。还有 ${boss.daysLeft} 天。`));
      else {
        const inp = el('input', 'pke-fill pkg-num'); inp.type = 'number'; inp.min = '0'; inp.max = '100'; inp.placeholder = '0–100';
        const go = btn('填好了', 'pkg-btn', async () => { const v = Number(inp.value); if (!(v >= 0 && v <= 100)) return; go.disabled = true; try { const res = await call('boss.realScore', {exam: EXAM, score: v}); await finale(res); } catch (e) { g.toast?.(e.message); go.disabled = false; } });
        const row = el('div', 'pke-real__row'); row.append(inp, go); real.append(el('p', '', '把成绩单上的总分填进来。'), row);
      }
      const openPapers = [...(list.real || []), ...(list.papers || [])].filter(p => p.open && p.status !== 'generating');
      if (openPapers.length) {
        const banner = el('section', 'pke-resume');
        banner.append(el('small', 'pkb-kicker', 'IN PROGRESS · 未交卷（离开时已暂停计时）'));
        const row = el('div', 'pke-resume__list');
        for (const op of openPapers) {
          const item = el('div', 'pke-resume__item');
          const txt = el('div', 'pke-resume__txt');
          const metaParts = [
            op.openDone ? `已答 ${op.openDone}${op.items ? ` / ${op.items}` : ''} 题` : '已开考（尚未答题）',
            op.openOvertime ? '不限时' : `剩余 ${mmss(op.openRemainingMs ?? 0)}`,
          ];
          if (op.openSavedAt) metaParts.push(`保存于 ${shortDate(op.openSavedAt)}`);
          txt.append(el('b', '', op.title || op.paperId), el('span', 'pkg-num', metaParts.join(' · ')));
          const acts = el('div', 'pke-resume__act');
          if (op.openAttemptId) acts.append(btn('放弃', 'pkb-link pke-danger', ev => abandonOpen(op, ev.currentTarget)));
          acts.append(btn('接着考', 'pkg-btn', ev => begin(op, ev.currentTarget)));
          item.append(txt, acts);
          row.append(item);
        }
        banner.append(row);
        main.append(banner);
      }
      main.append(pc, bp, fm, real);
      if (list.papers.some(p => p.status === 'generating') || list.realStatus?.state === 'preparing') pollT = setTimeout(() => { if (alive && !hall) lobby(); }, 8000);
    }
    async function begin(p, b) {
      if (b) b.disabled = true;
      let start; try { start = await call('exam.start', {paperId: p.paperId}); } catch (e) { g.toast?.(e.message || '开不了考'); if (b) b.disabled = false; return; }
      start.title = p.title; clearTimeout(pollT);
      hall = openHall({start, onLeave: () => { hall = null; lobby(); }, onDone: attemptId => { hall = null; showResult(attemptId, {replay: true}); }});
    }
    async function openPaperReview(attemptId, {filter = 'all', jumpId = null} = {}) {
      let rv;
      try { rv = await call('exam.review', {attemptId}); } catch (e) { g.toast?.(e.message || '整卷打不开'); return; }
      if (!alive) return;
      if (rv?.status !== 'done') { showResult(attemptId, {replay: false}); return; }
      clearTimeout(pollT);
      hall?.close?.({silent: true});
      hall = openReview({
        review: rv,
        filter,
        jumpId,
        onReport: () => { hall = null; showResult(attemptId, {replay: false}); },
        onLeave: () => { hall = null; lobby(); },
      });
    }
    async function showResult(attemptId, {replay}) {
      clearTimeout(pollT); main.replaceChildren(); main.classList.add('is-report');
      if (!main.contains(document.activeElement)) { main.tabIndex = -1; main.focus({preventScroll: true}); }
      const wait1 = el('div', 'pke-grading'); wait1.append(el('small', 'pkb-kicker', 'GRADING'), el('h3', '', '正在核对答案'), el('p', '', '客观题立即出分；如果写了翻译段落或作文，正在按细则评分。'), el('i', 'pke-grading__rule'));
      const backView = (() => { const v = desk()?.pane?.()?.state?.returnView; return v && v !== 'gameexam' ? v : 'today'; })();
      wait1.append(btn('先' + (desk()?.backName?.(backView) || '返回'), 'pkb-link', () => desk()?.go(backView)));
      main.append(wait1);
      let res = null; const t0 = Date.now();
      while (alive) { try { res = await call('exam.result', {attemptId}); } catch (e) { wait1.querySelector('p').textContent = e.message || '成绩取不到'; return; } if (res.status === 'done' || res.status === 'open') break; await wait(Date.now() - t0 < 12000 ? 600 : 2000); }
      if (!alive || !res || res.status !== 'done') { if (res?.status === 'open') lobby(); return; }
      main.replaceChildren();
      const last = store.get('pinkie.exam.last');
      if (replay) { await bossSettle(root() || host, res); if (last?.attemptId === attemptId) store.set('pinkie.exam.last', {...last, seen: true}); }
      if (!alive) return;
      report(main, res, {
        onReview: opts => openPaperReview(attemptId, opts),
        onMap: () => desk()?.go('gamemap'),
        onHunt: () => desk()?.go('gamehunt'),
        onAgain: () => lobby(),
      });
      try { g.refresh?.(); } catch { /* ignore */ }
    }
    async function finale(res) {
      try { await fx()?.cinematic(res.passed ? 'curtain' : 'ink', {text: res.passed ? '上岸' : '辛苦了', sub: `PRETCO-B · ${res.score}`, kicker: '碧琪', art: g.ultArt?.('graduate') || g.portrait?.('graduate'), palette: ['#FBE3C0', '#C99A3E', '#FFFFFF'], particle: 'gold'}); } catch { /* ignore */ }
      try { g.play?.(res.awards || []); } catch { /* ignore */ }
      lobby();
    }
    await lobby();
    window.__pinkieGameExam._page = {lobby, begin, showResult, openPaperReview, hall: () => hall};
    return {unmount() { alive = false; clearTimeout(pollT); hall?.close({silent: true}); tts.stop(); }, keydown(e) { if (e.key === 'Escape' && hall) { e.preventDefault(); hall.escape?.(); } }};
  }

  function register() {
    const d = desk(); if (!d?.registerView) return false;
    d.registerView('gameexam', {title: '考场', wide: true, mount: (h, c) => mountExam(h, c)});
    return true;
  }
  if (!register()) { const t = setInterval(() => { if (register()) clearInterval(t); }, 150); setTimeout(() => clearInterval(t), 20000); }
  window.__pinkieGameExam = {tts, bossSettle, report, openReview, termLetters, parseTermExamples, parseWritingPrompt, renderWritingPrompt, createWritingForm};
})();
