// M3 rework: Thin wrapper over native MutationObserver and window.setInterval
// exposed at window.Pinkie.domWatch (no window.__* globals, no eager root observer).
// createObserver/observe/watchTree/every/poll preserve native semantics; watch() shares one lazy observer.
(() => {
  'use strict';
  const rootNs = (window.Pinkie = window.Pinkie || {});
  if (rootNs.domWatch) return;
  const timers = new Set(), watchEntries = new Set();
  let createdObservers = 0, watchObserver = null, watchAttrs = false, watchChar = false, watchRafScheduled = false, watchDomReadyBound = false;

  function createObserver(callback) {
    const observer = new MutationObserver(callback);
    createdObservers += 1;
    observer.watch = function watch(target, options) {
      if (options !== undefined && options !== null && typeof options !== 'object') return this.observe(target, options);
      return this.observe(target, {...options, subtree: true});
    };
    return observer;
  }

  function observe(target, callback, options) {
    const observer = createObserver(callback);
    observer.observe(target, options);
    return observer;
  }

  function watchTree(target, callback, options = {}) {
    const observer = createObserver(callback);
    if (target) observer.watch(target, options);
    return {
      disconnect: () => observer.disconnect(),
      reconnect: (nextTarget, nextOptions) => observer.watch(nextTarget, nextOptions || options),
      takeRecords: () => observer.takeRecords(),
    };
  }

  function flushWatchHub() {
    watchRafScheduled = false;
    if (watchEntries.size === 0) return;
    const snapshot = Array.from(watchEntries), queryCache = new Map();
    for (let i = 0; i < snapshot.length; i += 1) {
      const entry = snapshot[i];
      if (!entry.active || !entry.dirty) continue;
      const batch = entry.pending;
      entry.pending = []; entry.dirty = false;
      let nodes = null;
      if (typeof entry.selector === 'string' && entry.selector) {
        nodes = queryCache.get(entry.selector);
        if (!nodes) { nodes = Array.from(document.querySelectorAll(entry.selector)); queryCache.set(entry.selector, nodes); }
      }
      if (!nodes || nodes.length > 0 || entry.always) { try { entry.handler(nodes ? nodes.slice() : [], batch); } catch (err) { console.error('[dom-watch]', err); } }
    }
  }

  function scheduleWatchHub() {
    if (watchRafScheduled || watchEntries.size === 0) return;
    watchRafScheduled = true;
    if (typeof requestAnimationFrame === 'function' && !document.hidden) requestAnimationFrame(flushWatchHub);
    else Promise.resolve().then(flushWatchHub);
  }

  function syncWatchHubObserver() {
    if (watchEntries.size === 0) {
      if (watchObserver) { watchObserver.disconnect(); watchObserver = null; }
      watchAttrs = false; watchChar = false;
      return;
    }
    let needAttrs = false, needChar = false;
    for (const entry of watchEntries) { if (entry.attributes) needAttrs = true; if (entry.characterData) needChar = true; }
    const start = () => {
      if (watchEntries.size === 0 || !document.documentElement) return;
      if (!watchObserver) {
        watchObserver = createObserver((records) => {
          if (watchEntries.size === 0) return;
          let anyDirty = false;
          for (const entry of watchEntries) {
            if (!entry.active) continue;
            for (let i = 0; i < records.length; i += 1) {
              const r = records[i];
              if (!r.type || r.type === 'childList' || (r.type === 'attributes' && entry.attributes) || (r.type === 'characterData' && entry.characterData)) {
                entry.pending.push(r); entry.dirty = true; anyDirty = true;
              }
            }
          }
          if (anyDirty) scheduleWatchHub();
        });
      } else if (watchAttrs === needAttrs && watchChar === needChar) return;
      else watchObserver.disconnect();
      watchAttrs = needAttrs; watchChar = needChar;
      watchObserver.watch(document.documentElement, {childList: true, attributes: needAttrs, characterData: needChar});
    };
    if (document.documentElement) start();
    else if (!watchDomReadyBound) {
      watchDomReadyBound = true;
      document.addEventListener('DOMContentLoaded', () => { watchDomReadyBound = false; syncWatchHubObserver(); }, {once: true});
    }
  }

  function watch(selector, handler, options = {}) {
    const entry = {
      selector, handler, always: Boolean(options && options.always),
      attributes: !(options && options.attributes === false), characterData: !(options && options.characterData === false),
      pending: [], dirty: Boolean(options && options.immediate), active: true,
    };
    watchEntries.add(entry);
    syncWatchHubObserver();
    if (options && options.immediate) scheduleWatchHub();
    return {
      disconnect() {
        if (!entry.active) return;
        entry.active = false; entry.dirty = false; entry.pending = [];
        watchEntries.delete(entry);
        syncWatchHubObserver();
      },
    };
  }

  function every(ms, handler, options = {}) {
    const pauseWhenHidden = Boolean(options && options.pauseWhenHidden === true);
    const fn = pauseWhenHidden ? () => { if (!document.hidden) handler(); } : handler;
    let active = true;
    const id = window.setInterval(fn, ms);
    const entry = {
      stop() {
        if (!active) return;
        active = false;
        window.clearInterval(id);
        timers.delete(entry);
      },
    };
    timers.add(entry);
    return entry;
  }

  function poll(handler, ms, options = {}) { return every(ms, handler, options); }

  rootNs.domWatch = {
    createObserver, observe, watchTree, watch, every, poll,
    placeInRail: (rail, el) => { const order = ['pinkie-night-rail-entry', 'pinkie-laser-rail-entry', 'laolao-browser-workspace-entry', 'pinkie-whiteboard-entry', 'pinkie-party-entry', 'pinkie-roundtable-entry', 'pinkie-power-entry']; return rail.insertBefore(el, [...rail.children].find((n) => order.indexOf(n.id) > order.indexOf(el.id)) || null); }, // 右栏入口固定顺序，谁先挂上都一样（各自只认自己的锚点时，先挂的会被挤到尾巴）
    stats() { return {createdObservers, timerCount: timers.size}; },
  };
})();
