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
    const render = window.Pinkie?.studyLecture?.lectureNode;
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

  // 真考场独占这两只定时器。切回大厅、交卷、放弃或卸载都经同一个清理入口。
  function startTimers({autoSave, tick}) {
    const saveTimer = setInterval(autoSave, 15000);
    const tickTimer = setInterval(tick, 1000);
    return () => {
      clearInterval(saveTimer);
      clearInterval(tickTimer);
    };
  }

  // 三个视图模块只在旧版学习台加载时才注册，不干扰内核原生接管。
  const exam = window.Pinkie.studyExam;
  const forms = exam.forms({el, btn, LETTERS});
  const {
    parseTermExamples, termLetters,
    parseWritingPrompt, renderWritingPrompt, createWritingForm,
  } = forms;
  const shared = {
    G, desk, root, el, btn,
    PART_ZH, ROMAN, LETTERS, fmtScore, latin,
    makeRecordBar, tts, ...forms,
  };
  const openHall = exam.hall({
    ...shared, store, mmss, clock,
    startTimers,
  });
  const {openReview, report} = exam.review({...shared, renderLectureNode});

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

    // 大厅弹层挂在学习台根上。退出时只收这一层，不把 Escape 交给学习台的返回栈。
    let lobbyModal = null;
    function closeLobbyModal(restore = false, expected = lobbyModal?.node) {
      if (!lobbyModal || lobbyModal.node !== expected) return;
      const {node, opener} = lobbyModal;
      const hadFocus = node.contains(document.activeElement);
      lobbyModal = null;
      node.remove();
      if (restore && hadFocus && opener?.isConnected && !opener.disabled) opener.focus({preventScroll: true});
    }
    function showLobbyModal(node, opener, initial) {
      closeLobbyModal();
      lobbyModal = {node, opener};
      node.addEventListener('click', e => { if (e.target === node) closeLobbyModal(true); });
      (root() || host).append(node);
      initial.focus();
    }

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
      const cancelBtn = btn('再看看', 'pks-pull pke-nav', () => closeLobbyModal(true));
      const okBtn = btn('确认放弃', 'pkg-btn', async () => {
        okBtn.disabled = true;
        okBtn.textContent = '放弃中…';
        if (triggerBtn) triggerBtn.disabled = true;
        try {
          await call('exam.abandon', {attemptId: op.openAttemptId});
          store.del(`pinkie.exam.draft.${op.openAttemptId}`);
          closeLobbyModal(false, m);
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
      showLobbyModal(m, triggerBtn, cancelBtn);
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
          btn('取消', 'pkb-link', () => closeLobbyModal(true)),
          ...(p.openAttemptId ? [btn('放弃草稿', 'pkb-link pke-danger', () => { closeLobbyModal(); abandonOpen(p, b); })] : []),
          btn('看上次解析', 'pks-pull pke-nav', () => { closeLobbyModal(); openPaperReview(p.lastAttemptId, {filter: 'all'}); }),
          btn('接着考', 'pkg-btn', () => { closeLobbyModal(); begin(p, b); }),
        );
        c.append(row); m.append(c);
        showLobbyModal(m, b, row.lastChild);
        return;
      }
      c.append(
        el('h3', '', p.title || '真题卷'),
        el('p', '', `这套卷考过 ${p.attempts} 次${p.best != null ? `（最高 ${fmtScore(p.best)} 分）` : ''}。要回看上次的整卷答案与解析，还是重新开考？`),
      );
      const row = el('div', 'pke-modal__act');
      row.append(
        btn('取消', 'pkb-link', () => closeLobbyModal(true)),
        btn('再考一次', 'pks-pull pke-nav', () => { closeLobbyModal(); begin(p, b); }),
        btn('预览整卷与解析', 'pkg-btn', () => { closeLobbyModal(); openPaperReview(p.lastAttemptId, {filter: 'all'}); }),
      );
      c.append(row); m.append(c);
      showLobbyModal(m, b, row.lastChild);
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
      const real = el('section', 'pke-real'); real.append(el('small', 'pkb-kicker', 'THE REAL ONE'), el('h3', '', '真实成绩'));
      if (boss.phase === 'done') real.append(el('p', '', '真实成绩已记录。'));
      else if ((boss.daysLeft ?? 1) > 0) real.append(el('p', '', `12 月 13 日考完，成绩出来以后填在这里。还有 ${boss.daysLeft} 天。`));
      else {
        const inp = el('input', 'pke-fill pkg-num'); inp.type = 'number'; inp.min = '0'; inp.max = '100'; inp.placeholder = '0–100';
        const go = btn('填好了', 'pkg-btn', async () => { const v = Number(inp.value); if (!inp.value.trim() || !(v >= 0 && v <= 100)) { inp.focus(); g.toast?.('请填写 0 到 100 之间的真实成绩'); return; } go.disabled = true; try { const res = await call('boss.realScore', {exam: EXAM, score: v}); await finale(res); } catch (e) { g.toast?.(e.message); go.disabled = false; } });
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
    return {
      unmount() { alive = false; clearTimeout(pollT); closeLobbyModal(); hall?.close({silent: true}); tts.stop(); },
      keydown(e) {
        if (e.key !== 'Escape') return;
        if (lobbyModal) { e.preventDefault(); closeLobbyModal(true); }
        else if (hall) { e.preventDefault(); hall.escape?.(); }
      },
    };
  }

  function register() {
    const d = desk(); if (!d?.registerView) return false;
    d.registerView('gameexam', {title: '考场', wide: true, mount: (h, c) => mountExam(h, c)});
    return true;
  }
  if (!register()) { const t = setInterval(() => { if (register()) clearInterval(t); }, 150); setTimeout(() => clearInterval(t), 20000); }
  window.__pinkieGameExam = {tts, bossSettle, report, openReview, termLetters, parseTermExamples, parseWritingPrompt, renderWritingPrompt, createWritingForm};
})();
