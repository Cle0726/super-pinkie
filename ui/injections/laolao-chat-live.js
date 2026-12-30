// Feather only newly rendered text. The process-card observer already sees Lit's
// paragraph replacements; no second observer or background timer is needed.
(() => {
  'use strict';
  const ns = window.Pinkie ||= {};
  if (ns.chatLive || !window.CSS?.highlights || !window.Highlight || !window.StaticRange || !Intl.Segmenter) return;
  // 2027.1.13 leaves the command's one-shot marker set. Newer stages
  // already clear it on the title before the event bubbles here.
  function clearCommandBump(event) {
    if (event.animationName === 'tr-update' && event.target.matches('.cle-run[data-bump] > b')) {
      event.target.parentElement.removeAttribute('data-bump');
    }
  }
  document.addEventListener('animationend', clearCommandBump);
  document.addEventListener('animationcancel', clearCommandBump);
  const selector = '.chat-bubble.streaming:not(.chat-bubble--tool-shell) .chat-text';
  const segmenter = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
  const previous = new WeakMap();
  const active = new Map();
  const steps = 7, interval = 28, limit = 96;
  const keys = Array.from({length:steps}, (_, i) => 'pinkie-ink-' + i);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => document.hidden || document.documentElement.hasAttribute('data-pinkie-reduce-motion')
    || motion.matches;
  let frame = 0, nextPaint = 0;

  // Work backwards, never reading the entire reply or measuring layout.
  function tail(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let last = root;
    while (last.lastChild) last = last.lastChild;
    walker.currentNode = last;
    let text = '';
    const nodes = [];
    for (let n = last; n && text.length < limit; n = walker.previousNode()) {
      if (n.nodeType !== 3 || !n.length) continue;
      const offset = Math.max(0, n.length + text.length - limit);
      nodes.unshift({n, offset});
      text = n.data.slice(offset) + text;
    }
    return {text, nodes};
  }

  function refresh(root, now) {
    const {text, nodes} = tail(root);
    const bubble = root.closest('.chat-bubble');
    if (!bubble) return;
    const prev = previous.get(bubble);
    // Markdown may recreate the last paragraph (or its inline links) on each
    // chunk. Rebind ranges to the new nodes but keep the old letters' ages.
    let keep = Math.min(text.length, prev?.text.length || 0);
    while (keep && !prev.text.endsWith(text.slice(0, keep))) keep--;
    // Resolving markdown syntax can change a prefix in-place. Keep text
    // before that edit visible, even if the old suffix no longer matches.
    let times = keep ? prev.times.slice(-keep) : [];
    if (!keep && prev) {
      while (keep < text.length && text[keep] === prev.text[keep]) keep++;
      times = prev.times.slice(0, keep);
    }
    const fresh = Array.from(segmenter.segment(text.slice(keep)));
    const spacing = Math.min(13, 115 / Math.max(1, fresh.length));
    for (const [i, {segment}] of fresh.entries()) {
      for (let j = 0; j < segment.length; j++) times.push(now + spacing * i);
    }
    previous.set(bubble, {text, times});
    active.set(root, {nodes, times});
  }

  function clear() {
    cancelAnimationFrame(frame);
    frame = 0;
    active.clear();
    for (const key of keys) CSS.highlights.delete(key);
  }

  function paint(now) {
    frame = 0;
    if (reduced()) return clear();
    if (now < nextPaint) { frame = requestAnimationFrame(paint); return; }
    nextPaint = now + 22;
    const bands = [];
    for (const [root, {nodes, times}] of active) {
      let pending = false, i = 0;
      if (root.isConnected && root.matches(selector)) {
        for (const {n, offset} of nodes) {
          if (!n.isConnected) break;
          const skip = n.parentElement.closest('pre,code,button,svg,a');
          for (let j = offset; j < n.length && i < times.length;) {
            const level = () => Math.max(0, Math.floor((now - times[i]) / interval));
            const k = level(), start = j;
            do { j++; i++; } while (j < n.length && i < times.length && level() === k);
            if (k >= steps || skip) continue;
            const range = new StaticRange({startContainer:n, startOffset:start, endContainer:n, endOffset:j});
            (bands[k] ||= new Highlight()).add(range);
            pending = true;
          }
        }
      }
      if (!pending) active.delete(root);
    }
    keys.forEach((key,i) => bands[i] ? CSS.highlights.set(key,bands[i]) : CSS.highlights.delete(key));
    if (active.size) frame = requestAnimationFrame(paint);
  }

  function update(records) {
    const changed = new Set();
    for (const {type, target, addedNodes} of records) {
      if (type === 'characterData') {
        const parent = target.parentElement;
        if (parent?.classList.contains('markdown-plain-text-fallback')) {
          const root = parent.closest(selector);
          if (root) changed.add(root);
        }
        continue;
      }
      if (type !== 'childList' || !addedNodes?.length) continue;
      const root = target.closest?.('.chat-text');
      if (root) {
        if (root.matches(selector)) changed.add(root);
        continue;
      }
      for (const node of addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.classList.contains('chat-text') && node.matches(selector)) changed.add(node);
        else if (node.matches('.chat-group.assistant,.chat-bubble.streaming,.chat-group-messages,.chat-thread-inner,.pinkie-public-progress')) {
          node.querySelectorAll(selector).forEach(el => changed.add(el));
        }
      }
    }
    if (!changed.size) return;
    if (reduced()) {
      for (const root of changed) {
        const bubble = root.closest('.chat-bubble');
        if (bubble) previous.delete(bubble);
      }
      return;
    }
    const now = performance.now();
    for (const root of changed) if (root.isConnected) refresh(root, now);
    if (!frame) frame = requestAnimationFrame(paint);
  }
  ns.chatLive = {update};
  document.addEventListener('visibilitychange', clear);
  window.addEventListener('pinkie:motion-change', clear);
})();
