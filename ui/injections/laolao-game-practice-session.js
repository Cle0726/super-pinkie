/* 刷题 · 按模块续练、录音位置与作答草稿。v4 舞台始终拥有判题、技能、奖励和结算。 */
(() => {
  'use strict';
  if (window.__pinkieGamePractice) return;
  const pinkie = window.Pinkie ||= {};
  const G = () => window.__pinkieGame;
  const desk = () => window.__pinkieStudyDesk;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (cls, text) => { const b = el('button', cls, text); b.type = 'button'; return b; };

  function home({body, go, ov, g}) {
    const fmtTime = sec => { const s = Math.max(0, Math.floor(Number(sec) || 0)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    const openBadgeText = op => {
      if (!op) return '';
      if (op.done > 0 && op.draftCount > 0) return `继续 ${op.done}/${op.total} · 草稿 ${op.draftCount}`;
      if (op.done > 0) return `继续 ${op.done}/${op.total}`;
      if (op.draftCount > 0) return `草稿 ${op.draftCount}/${op.total}`;
      if (op.audioTime > 5) return `已听 ${fmtTime(op.audioTime)}`;
      return '继续';
    };
    const openParamsOf = op => {
      if (op.mode === 'module') return {mode: 'module', module: op.module};
      if (op.mode === 'listening') return {mode: 'listening'};
      if (op.mode === 'kind') return {mode: 'kind', kind: op.kind, count: op.total || 10};
      if (op.mode === 'point') return {mode: 'point', point: op.point, count: op.total || 10};
      if (op.mode === 'wrong') return {mode: 'wrong', count: op.total || 10};
      return {mode: 'random', count: op.total || 10};
    };

    // 进行中的练习总览条：跨模块 / 题型 / 考点各自保存，互不覆盖
    const inProgress = Array.isArray(ov.inProgress) ? ov.inProgress : [];
    if (inProgress.length) {
      const strip = el('section', 'pkp-resume');
      const rh = el('header', 'pkg-sec');
      rh.append(el('small', 'pkg-kicker', 'IN PROGRESS'), el('h3', '', '继续上次练习'), el('span', 'pkg-sec__meta', `${inProgress.length} 个模块有未完成进度，互不覆盖`));
      const row = el('div', 'pkp-resume__list');
      for (const op of inProgress) {
        const item = el('div', 'pkp-rcard');
        item.dataset.bucket = op.bucket;
        const mainBtn = btn('pkp-rcard__main');
        mainBtn.append(el('b', '', op.title || '刷题'), el('span', 'pkp-open-pill pkg-num', openBadgeText(op)));
        mainBtn.addEventListener('click', () => go(mainBtn, {setId: op.setId, ...openParamsOf(op)}));
        const acts = el('div', 'pkp-rcard__act');
        const restartBtn = btn('pkb-link pkp-rcard__reset', '重开');
        restartBtn.title = '放弃这组进度，重新抽一组';
        restartBtn.addEventListener('click', () => go(restartBtn, {...openParamsOf(op), fresh: true}));
        const dropBtn = btn('pkp-rcard__drop', '×');
        dropBtn.setAttribute('aria-label', `放弃「${op.title}」的进度`);
        dropBtn.title = '清除这组进度';
        dropBtn.addEventListener('click', async () => {
          dropBtn.disabled = true;
          try {
            await g.call('practice.abandon', {setId: op.setId}, 15000);
            forget(op.setId);
            desk()?.go('gamepractice');
          } catch (e) { dropBtn.disabled = false; g.toast(e.message || '清除失败'); }
        });
        acts.append(restartBtn, dropBtn);
        item.append(mainBtn, acts);
        row.append(item);
      }
      strip.append(rh, row);
      body.append(strip);
    }
    if (!ov.modules?.length) return;
    // 按试卷模块：一套卷的 Part I–V，答完和考点 / 题型一样能看官方解析、讲给我听
    const mods = el('section', 'pkp-modules');
    const mh = el('header', 'pkg-sec'); mh.append(el('small', 'pkg-kicker', 'BY MODULE'), el('h3', '', '按试卷模块'), el('span', 'pkg-sec__meta', '各模块独立保存进度 · 2025–2020 跨年优先混刷'));
    const modRow = el('div', 'pkp-modules__row');
    for (const m of ov.modules || []) {
      const b = btn('pkp-kind pkp-mod'); b.dataset.module = m.id; if (m.open) b.dataset.open = '1';
      const txt = el('span', 'pkp-kind__t');
      txt.append(el('b', '', m.name), el('small', '', m.note || ''));
      if (m.open) txt.append(el('span', 'pkp-open-pill pkg-num', openBadgeText(m.open)));
      b.append(txt, el('span', 'pkp-kind__n pkg-num', m.total ? `${m.done}/${m.total}` : '—'));
      if (!m.total) b.disabled = true; else b.addEventListener('click', () => go(b, {mode: 'module', module: m.id}));
      modRow.append(b);
    }
    mods.append(mh, modRow); body.append(mods);
  }

  // 训练页可能由还原工作区直接进入，用户按键和卸载必须交给真正恢复的那一层。
  function resume(host, local, mount, leave) {
    let dead = false, runtime;
    const loading = el('p', 'pkg-empty', '在找上次做到的地方…');
    host.replaceChildren(loading);
    const back = () => {
      if (dead || !host.isConnected) return;
      const retry = btn('pkg-btn', '回题库');
      retry.addEventListener('click', leave);
      host.replaceChildren(el('p', 'pkg-empty', '没有找到未完成的练习。'), retry);
    };
    G().call('practice.current', {}, 15000).then(set => {
      if (dead || !host.isConnected) return;
      if (!set?.items?.length || set.finished) return back();
      local.practiceSet = set;
      local.practiceParams = {mode: set.mode, kind: set.kind, point: set.point, module: set.module};
      loading.remove();
      runtime = mount();
    }).catch(back);
    return {
      pause() { runtime?.pause?.(); },
      keydown(event) { return runtime?.keydown?.(event); },
      unmount() { dead = true; runtime?.unmount?.(); },
    };
  }

  // 本地副本只存未同步的输入，不存题库、标准答案或录音 URL；不跨题组读取。
  const draftKey = id => 'pinkie-practice-pending:' + id;
  function forget(id, expected) {
    try {
      const key = draftKey(id);
      if (expected === undefined || localStorage.getItem(key) === expected) localStorage.removeItem(key);
    } catch { /* 禁止存储时仍可在线作答 */ }
  }

  function session(data, answered) {
    const {setId} = data;
    let local;
    try { local = JSON.parse(localStorage.getItem(draftKey(setId)) || 'null'); } catch { /* 可选 */ }
    const source = local?.at > (data.updatedAt || 0) ? local : data;
    const drafts = {...source.drafts};
    const crossed = {...source.crossed};
    let cursor = source.cursor || 0, audioTime = source.audioTime || 0;
    let timer, saving, closed = false, dirty = source === local, saved = 0;
    for (const id of Object.keys(answered)) delete drafts[id];
    const snapshot = () => ({
      setId, cursor, audioTime, drafts: {...drafts}, crossed: {...crossed}, replace: true,
    });
    function persist() {
      const copy = snapshot();
      Object.assign(data, copy);
      const pending = JSON.stringify({...copy, at: Date.now()});
      try { localStorage.setItem(draftKey(setId), pending); } catch { /* 可选 */ }
      return pending;
    }
    function flush() {
      clearTimeout(timer);
      if (closed || !dirty) return saving;
      const pending = persist();
      const copy = snapshot();
      const version = ++saved;
      dirty = false;
      saving = Promise.resolve(saving).then(async () => {
        if (closed) return;
        try {
          const result = await G().call('practice.saveDraft', copy, 15000);
          if (!result?.ok) throw new Error('进度没有保存');
          if (!dirty && version === saved) forget(setId, pending);
        } catch {
          if (version === saved && !closed) dirty = true;
        }
      });
      return saving;
    }
    function changed() {
      if (closed) return;
      dirty = true;
      persist();
      clearTimeout(timer);
      timer = setTimeout(flush, 450);
    }
    function write(it, value) {
      if (answered[it.itemId]) return;
      if (value === '' || value == null) delete drafts[it.itemId];
      else drafts[it.itemId] = value;
      changed();
    }
    function bind(input, it, fire) {
      const oldKey = 'pkp-draft:' + setId + ':' + it.itemId;
      let legacy;
      try { legacy = sessionStorage.getItem(oldKey); } catch { /* 可选 */ }
      input.value = String(drafts[it.itemId] ?? legacy ?? '');
      if (input.value.trim()) fire.setAttribute('aria-disabled', 'false');
      input.addEventListener('input', () => {
        try { sessionStorage.removeItem(oldKey); } catch { /* 可选 */ }
        write(it, input.value);
      });
    }
    function answeredItem(it, result) {
      answered[it.itemId] = result;
      data.answered = answered;
      delete drafts[it.itemId];
      try { sessionStorage.removeItem('pkp-draft:' + setId + ':' + it.itemId); } catch { /* 可选 */ }
      changed();
    }
    function position(i) { cursor = i; }
    function audioBar(audio) {
      audio.addEventListener('loadedmetadata', () => {
        if (audioTime > 0 && audioTime < audio.duration) audio.currentTime = audioTime;
      }, {once: true});
      const update = () => {
        if (!closed && Number.isFinite(audio.currentTime)) {
          audioTime = audio.currentTime;
          changed();
          if (audio.paused || Date.now() - lastSync > 5000) { lastSync = Date.now(); flush(); }
        }
      };
      let lastSync = Date.now();
      audio.addEventListener('timeupdate', update);
      audio.addEventListener('pause', update);
      return recordBar(audio);
    }
    function stop(finished = false) {
      if (closed) return;
      if (finished) { closed = true; clearTimeout(timer); forget(setId); }
      else flush();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
    }
    const onHide = () => { if (document.hidden) flush(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    const hasDraft = () => Object.keys(drafts).length > 0 || audioTime > 5 || Object.values(crossed).some(v => v.length);
    return {drafts, crossed, write, bind, answeredItem, position, audioBar, flush, stop, changed, hasDraft};
  }

  // Task 4 在保留 v4 每题单独判分的同时显示同组双空、原卷示例及可划去的候选。
  function terms({it, data, list, qCol, state, answered, fire, clear}) {
    const raw = data.materials?.[it.material] || '';
    const examples = window.__pinkieGameExam?.parseTermExamples?.(raw) || [];
    const items = data.items.filter(x => x.qkind === 'term-match' && x.material === it.material);
    const key = it.material || it.itemId;
    const sheet = el('section', 'pkq-terms');
    const bank = [...list.querySelectorAll('.pkq-opt')];
    const crossed = new Set(state.crossed[key] || []);
    const slots = new Map();
    let active = it;
    const paint = () => {
      for (const [slot, value] of slots) {
        const result = answered[value.itemId];
        slot.textContent = '（' + (result?.given ?? state.drafts[value.itemId] ?? '  ') + '）' + value.prompt;
        slot.setAttribute('aria-pressed', String(active === value));
        slot.disabled = !!result;
      }
      for (const b of bank) {
        b.classList.toggle('is-crossed', crossed.has(b.dataset.key));
        b.classList.toggle('is-on', b.dataset.key === state.drafts[active.itemId]);
        b.setAttribute('aria-pressed', String(b.classList.contains('is-on')));
      }
    };
    // 当前题仍按 v4 逐题判分。预填另一空时不能误交上一空的 picked。
    const selectSlot = value => {
      active = value;
      fire.setAttribute('aria-disabled', String(value !== it || !state.drafts[it.itemId]));
      paint();
    };
    if (examples.length) {
      const row = el('div', 'pkq-term-examples', 'Examples: ');
      for (const example of examples) {
        const b = btn('pkb-link', '（' + example.letter + '）' + example.text);
        b.addEventListener('click', () => bank.find(n => n.dataset.key === example.letter)?.focus());
        row.append(b);
      }
      sheet.append(row);
    }
    let line, lastNo;
    for (const value of items) {
      if (!line || !value.no || value.no !== lastNo || line.children.length >= 3) {
        line = el('div', 'pkq-term-row');
        line.append(el('b', '', value.no || ''));
        sheet.append(line);
      }
      lastNo = value.no;
      const slot = btn('pkb-link', value.prompt);
      slots.set(slot, value);
      slot.addEventListener('click', () => selectSlot(value));
      line.append(slot);
    }
    const reset = btn('pkb-link', '清空本大题草稿');
    reset.addEventListener('click', () => {
      for (const v of items) if (!answered[v.itemId]) state.write(v, '');
      crossed.clear();
      delete state.crossed[key];
      state.changed(); clear(); selectSlot(it);
    });
    const mark = btn('pkb-link', '划去候选');
    mark.setAttribute('aria-pressed', 'false');
    mark.addEventListener('click', () => mark.setAttribute('aria-pressed', String(mark.getAttribute('aria-pressed') !== 'true')));
    sheet.append(mark, reset);
    qCol.insertBefore(sheet, list);
    for (const b of bank) {
      b.addEventListener('click', event => {
        if (mark.getAttribute('aria-pressed') === 'true') {
          event.stopImmediatePropagation();
          const letter = b.dataset.key;
          if (crossed.has(letter)) crossed.delete(letter); else crossed.add(letter);
          state.crossed[key] = [...crossed]; state.changed(); paint();
        } else if (active !== it) {
          event.stopImmediatePropagation(); state.write(active, b.dataset.key); paint();
        } else queueMicrotask(paint);
      }, true);
    }
    sheet.addEventListener('keydown', event => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
      const step = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2}[event.key];
      if (!step) return;
      const open = items.filter(x => !answered[x.itemId]);
      if (!open.length) return;
      event.preventDefault();
      selectSlot(open[(open.indexOf(active) + step + 2 * open.length) % open.length]);
      [...slots].find(([, item]) => item === active)?.[0].focus();
    });
    fire.setAttribute('aria-label', '检查当前配对');
    paint();
  }

  // 已结算的答案只读回看，绝不重复调用 practice.answer 或发奖。
  function history(qCol, items, answered, index) {
    const previous = items.slice(0, index).filter(it => answered[it.itemId]);
    if (!previous.length) return;
    const details = el('details', 'pkq-previous');
    details.append(el('summary', '', '回看前面的题'));
    for (const it of previous.reverse()) {
      const r = answered[it.itemId];
      const line = el('article');
      line.append(el('b', '', it.prompt), el('p', '', '你的作答：' + (it.options?.[r.given] ?? r.given ?? '—')));
      line.append(el('p', '', '标准答案：' + (r.key || '—')), el('p', '', r.why || ''));
      details.append(line);
    }
    qCol.append(details);
  }

  function recordBar(audio) {
    const mmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    const bar = el('div', 'pke-record pkp-record');
    const b = btn('pke-play');
    const meta = el('div', 'pke-record__meta'); meta.append(el('small', 'pkg-kicker', 'ORIGINAL AUDIO'), el('b', '', '原录音'));
    const track = el('div', 'pke-record__track'); track.tabIndex = 0; track.setAttribute('role', 'slider'); track.setAttribute('aria-label', '录音进度');
    const fill = el('i', 'pke-record__fill'); track.append(el('i', 'pke-record__rail'), fill);
    const time = el('span', 'pke-record__time pkg-num', '00:00 / --:--');
    const icon = () => { b.innerHTML = audio.paused ? '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>' : '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>'; b.setAttribute('aria-label', audio.paused ? '播放原录音' : '暂停'); };
    const paint = () => { const d = audio.duration; fill.style.transform = `scaleX(${Number.isFinite(d) && d > 0 ? audio.currentTime / d : 0})`; time.textContent = `${mmss(audio.currentTime * 1000)} / ${Number.isFinite(d) ? mmss(d * 1000) : '--:--'}`; bar.dataset.on = audio.paused ? '' : '1'; icon(); };
    b.addEventListener('click', () => { if (audio.paused) audio.play().catch(() => { time.textContent = '录音放不了，请检查声音输出'; }); else audio.pause(); });
    const seek = x => { const r = track.getBoundingClientRect(); if (Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(1, (x - r.left) / r.width)) * audio.duration; };
    track.addEventListener('pointerdown', e => { seek(e.clientX); track.setPointerCapture?.(e.pointerId); });
    track.addEventListener('pointermove', e => { if (e.buttons) seek(e.clientX); });
    track.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); audio.currentTime = Math.max(0, audio.currentTime + (e.key === 'ArrowRight' ? 5 : -5)); } });
    for (const ev of ['timeupdate', 'play', 'pause', 'loadedmetadata', 'ended']) audio.addEventListener(ev, () => { if (bar.isConnected) paint(); });
    audio.addEventListener('error', () => { if (bar.isConnected) { time.textContent = '录音没加载上（重开这一组会重新取）'; bar.dataset.err = '1'; } });
    icon(); bar.append(b, meta, track, time);
    return bar;
  }

  pinkie.practiceSession = {home, session, resume, terms, history};
})();
