/* 考场 · 整卷对照、按需解析和成绩报告。由 laolao-game-exam.js 注入公用视图依赖。 */
(() => {
  'use strict';
  if (window.__pinkieGameExam) return;
  const root = window.Pinkie ||= {};
  const exam = root.studyExam ||= {};
  exam.review = ({
    G, desk, root, el, btn, PART_ZH, ROMAN, LETTERS, fmtScore, latin,
    parseTermList, parseTermExamples, groupTermRows, createWritingForm, makeRecordBar, tts, renderLectureNode,
  }) => {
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
    return {openReview, report};
  };
})();
