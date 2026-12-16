/* 考场 · 真实卷面、术语与写作表单。由 laolao-game-exam.js 注入公用视图依赖。 */
(() => {
  'use strict';
  if (window.__pinkieGameExam) return;
  const root = window.Pinkie ||= {};
  const exam = root.studyExam ||= {};
  exam.forms = ({el, btn, LETTERS}) => {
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
    return {parseTermList, parseTermExamples, termLetters, groupTermRows, parseWritingPrompt, renderWritingPrompt, createWritingForm};
  };
})();
