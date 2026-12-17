/* 学习台 · 守关与背一背的可中断进度。页面只汇报作答，结算成功后才清理本次草稿。 */
(() => {
  'use strict';
  const pinkie = window.Pinkie ||= {};
  if (pinkie.studyProgress) return;
  const GUARD_STORE_KEY = 'pinkie-guard-resume-v1';
  function guard(local) {
    let opts = local.guardRoute || local.gameOpts || {};
    if (!opts.payload?.items?.length) {
      try {
        const saved = JSON.parse(localStorage.getItem(GUARD_STORE_KEY) || 'null');
        if (saved?.payload?.attemptId && Array.isArray(saved.payload.items)) opts = local.guardRoute = saved;
      } catch { /* 没有可用的本地副本 */ }
    }
    const payload = opts.payload || {};
    const items = payload.items || [];
    const done = new Set(Array.isArray(payload.doneIds) ? payload.doneIds : []);
    const start = items.findIndex(it => !done.has(it.itemId));
    const save = (id, right, combo) => {
      if (id) done.add(id);
      if (!payload.attemptId) return false;
      opts.payload = {...payload, doneIds: [...done], rightCount: right, combo, resumed: true};
      try {
        localStorage.setItem(GUARD_STORE_KEY, JSON.stringify({node: opts.node || null, payload: opts.payload, at: Date.now()}));
        return true;
      } catch { return false; }
    };
    const clear = () => {
      try {
        const saved = JSON.parse(localStorage.getItem(GUARD_STORE_KEY) || 'null');
        if (saved?.payload?.attemptId === payload.attemptId) localStorage.removeItem(GUARD_STORE_KEY);
      } catch { /* 结算以服务端为准 */ }
    };
    const prompt = (right, combo) => {
      const saved = save(null, right, combo);
      return '这次不算完成。已答 ' + done.size + ' / ' + items.length + (saved ? ' 题，下次可接着打。' : ' 题。');
    };
    return {opts, payload, items, done, start: start < 0 ? items.length : start,
      save, clear, prompt};
  }

  // 中文输入法可能把 key 报作 Process。只对实体按键回退，不把输入框里的组合键当作答案。
  function choice(event) {
    const key = String(event.key || '').toLowerCase();
    if (/^[1-9]$/.test(key)) return Number(key);
    if (/^[a-i]$/.test(key)) return key.charCodeAt(0) - 96;
    const code = String(event.code || '');
    if (/^(?:Digit|Numpad)[1-9]$/.test(code)) return Number(code.at(-1));
    if (/^Key[A-I]$/.test(code)) return code.charCodeAt(3) - 64;
    return 0;
  }

  function scopeKey(scope) { try { return JSON.stringify(scope || null); } catch { return ''; } }
  const DRILL_STORE_KEY = 'pinkie-drill-progress-v1';
  const drillBucket = (source, scope) => `${String(source || 'mixed')}:${scopeKey(scope)}`;
  function readDrillStore() {
    try {
      const raw = JSON.parse(localStorage.getItem(DRILL_STORE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return {};
      const now = Date.now(), out = {};
      for (const [k, v] of Object.entries(raw)) {
        if (!v?.sessionId || !Array.isArray(v.queue) || !v.queue.length) continue;
        if (now - (v.savedAt || 0) > 14 * 86400000) continue;
        out[k] = v;
      }
      return out;
    } catch { return {}; }
  }
  function writeDrillStore(map) {
    try {
      const entries = Object.entries(map || {}).sort((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0)).slice(0, 20);
      localStorage.setItem(DRILL_STORE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* 空间满了就这次不记 */ }
  }
  function loadDrillBucket(bucket) { return readDrillStore()[bucket] || null; }
  function saveDrillBucket(bucket, snap) { const m = readDrillStore(); m[bucket] = {...snap, savedAt: Date.now()}; writeDrillStore(m); }
  function clearDrillBucket(bucket) { const m = readDrillStore(); if (bucket in m) { delete m[bucket]; writeDrillStore(m); } }

  function drill(route, local, read) {
    const bucket = drillBucket(route.source, route.scope);
    const matches = saved => saved && drillBucket(saved.source, saved.scope) === bucket;
    const clear = () => {
      if (matches(local.drillSaved)) local.drillSaved = null;
      clearDrillBucket(bucket);
    };
    const snapshot = (nextIndex = null) => {
      if (route.demo) return;
      const state = read();
      const {phase, index, sessionId, queue, ...meta} = state;
      if (phase === 'over' || !sessionId || !queue.length) return;
      const idx = Number.isInteger(nextIndex) ? nextIndex : phase === 'sheet' ? index + 1 : index;
      if (idx > queue.length) return; // 最后一题已答，恢复后直接结算，不能再答一遍。
      const snap = {source: route.source || 'mixed', scope: route.scope, size: route.size,
        returnTo: route.returnTo, task: route.task, sessionId, queue, index: idx, ...meta};
      local.drillSaved = snap;
      if (idx > 0 || snap.correct.length || snap.first.length) saveDrillBucket(bucket, snap);
    };
    const hide = () => { if (document.hidden) snapshot(); };
    const leave = () => snapshot();
    document.addEventListener?.('visibilitychange', hide);
    window.addEventListener?.('pagehide', leave);
    const stop = () => {
      document.removeEventListener?.('visibilitychange', hide);
      window.removeEventListener?.('pagehide', leave);
      snapshot();
    };
    const saved = loadDrillBucket(bucket) || (matches(local.drillSaved) ? local.drillSaved : null);
    const total = saved?.original || saved?.queue?.length || 0;
    const done = saved?.correct?.length || Math.min(saved?.index || 0, total);
    const label = total ? '已完成 ' + done + ' / ' + total + '，进度已自动保存。' : '进度还在这一页上。';
    return {clear, saved, label, snapshot, stop};
  }

  function explain(node, text) {
    if (pinkie.studyLecture) node.replaceWith(pinkie.studyLecture.lectureNode(text));
    else node.textContent = text;
  }

  pinkie.studyProgress = {guard, choice, drill, explain};
})();
