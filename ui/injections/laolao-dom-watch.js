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

  // Only an empty result is reusable. For these selectors new matches can
  // only come from an insertion or a class/id/data change, not text or scroll.
  function missCheck(selector) {
    const parts = (typeof selector === 'string' ? selector : '').split(/,\s*|\s+/);
    if (!parts.every(s => /^(?:[.#][\w-]+|\[data-[a-z0-9-]+\])$/.test(s))) return null;
    const triggers = parts.join(',');
    return r => {
      if (r.type === 'childList') {
        for (const n of r.addedNodes) if (n.nodeType === 1 && (n.matches(selector) || n.querySelector(selector))) return true;
        return false;
      }
      const name = r.attributeName;
      // Changing an ancestor can enable a descendant selector.
      return (name === 'class' || name === 'id' || parts.includes('[' + name + ']')) && r.target.matches(triggers);
    };
  }

  function collect(records) {
    if (!records.length) return;
    for (const entry of watchEntries) {
      for (const r of records) {
        if ((r.type === 'attributes' && !entry.attributes) || (r.type === 'characterData' && !entry.characterData)) continue;
        (entry.pending ||= []).push(r);
      }
      if (entry.pending) scheduleWatchHub();
    }
  }

  const fastQuery = (s) => { const id = /^#[\w-]+$/.test(s) && typeof document.getElementById === 'function' ? document.getElementById(s.slice(1)) : undefined;
    return id !== undefined ? (id ? [id] : []) : Array.from(/^(?:\.[\w-]+)+$/.test(s) && typeof document.getElementsByClassName === 'function' ? document.getElementsByClassName(s.slice(1).replace(/\./g, ' ')) : /^[a-z][a-z0-9-]*$/i.test(s) && typeof document.getElementsByTagName === 'function' ? document.getElementsByTagName(s) : document.querySelectorAll(s)); };
  function flushWatchHub() {
    watchRafScheduled = false;
    const batches = new Map(), queryCache = new Map();
    for (const entry of watchEntries) { if (entry.pending) batches.set(entry, entry.pending); entry.pending = null; }
    for (const [entry, batch] of batches) {
      if (!watchEntries.has(entry)) continue;
      const {selector} = entry;
      let nodes = null;
      if (typeof selector === 'string' && selector) {
        // A preceding handler can mount a menu synchronously: invalidate before skipping, deliver next batch.
        if (!(nodes = queryCache.get(selector))) {
          if (entry.empty) collect(watchObserver.takeRecords());
          const absent = entry.empty && !batch.some(entry.check) && !entry.pending?.some(entry.check);
          queryCache.set(selector, nodes = absent ? [] : fastQuery(selector));
        }
        entry.empty = !!entry.check && !nodes.length && !!watchObserver?.takeRecords;
      }
      if (!nodes || nodes.length || entry.always) try { entry.handler(nodes ? nodes.slice() : [], batch); } catch (err) { console.error('[dom-watch]', err); }
    }
  }

  function scheduleWatchHub() {
    if (watchRafScheduled || !watchEntries.size) return;
    watchRafScheduled = true;
    if (typeof requestAnimationFrame === 'function' && !document.hidden) requestAnimationFrame(flushWatchHub);
    else Promise.resolve().then(flushWatchHub);
  }

  function syncWatchHubObserver() {
    const entries = [...watchEntries];
    if (!entries.length) { watchObserver?.disconnect(); watchObserver = null; return; }
    if (!document.documentElement) {
      if (!watchDomReadyBound) document.addEventListener('DOMContentLoaded', syncWatchHubObserver, {once: true});
      watchDomReadyBound = true;
      return;
    }
    const attributes = entries.some(e => e.attributes), characterData = entries.some(e => e.characterData);
    if (watchObserver && watchAttrs === attributes && watchChar === characterData) return;
    watchObserver ||= createObserver(collect);
    watchAttrs = attributes; watchChar = characterData;
    watchObserver.watch(document.documentElement, {childList: true, attributes, characterData});
  }

  function watch(selector, handler, options = {}) {
    const attributes = options?.attributes !== false;
    const entry = {
      selector, handler, attributes, always: Boolean(options?.always), characterData: options?.characterData !== false,
      pending: options?.immediate ? [] : null,
      check: attributes && missCheck(selector),
    };
    watchEntries.add(entry);
    syncWatchHubObserver();
    if (entry.pending) scheduleWatchHub();
    return {disconnect() { entry.pending = null; if (watchEntries.delete(entry)) syncWatchHubObserver(); }};
  }

  function every(ms, handler, options = {}) {
    const fn = options?.pauseWhenHidden === true ? () => { if (!document.hidden) handler(); } : handler;
    const id = window.setInterval(fn, ms);
    const entry = {stop() { if (timers.delete(entry)) window.clearInterval(id); }};
    timers.add(entry);
    return entry;
  }

  rootNs.domWatch = {
    createObserver, observe, watchTree, watch, every, poll: (handler, ms, options) => every(ms, handler, options),
    placeInRail: (rail, el) => { const order = ['pinkie-night-rail-entry', 'pinkie-laser-rail-entry', 'laolao-browser-workspace-entry', 'pinkie-whiteboard-entry', 'pinkie-party-entry', 'pinkie-roundtable-entry', 'pinkie-power-entry']; return rail.insertBefore(el, [...rail.children].find((n) => order.indexOf(n.id) > order.indexOf(el.id)) || null); }, // 右栏入口固定顺序，谁先挂上都一样（各自只认自己的锚点时，先挂的会被挤到尾巴）
    stats() { return {createdObservers, timerCount: timers.size}; },
  };
})();
