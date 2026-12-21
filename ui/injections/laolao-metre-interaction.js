// Metre 的可中断交互：分隔条手势、任务状态跳动、像素舞台灯。由各自视图调用，不观察页面。
(() => {
  'use strict';
  const root = document.documentElement;
  const pinkie = window.Pinkie ||= {};
  if (pinkie.metreInteraction) return;

  function splitter(grip, page, {key, min, get, set}) {
    let endDrag = null, maxWidth = min;
    grip.tabIndex = 0;
    grip.setAttribute('aria-controls', page.id);
    grip.title = '拖动或按左右键调宽度，双击或回车恢复默认';
    const save = () => {
      try {
        if (get()) localStorage.setItem(key, String(get()));
        else localStorage.removeItem(key);
      } catch { /* 当前窗口仍生效 */ }
    };
    const resize = value => {
      const next = value ? Math.max(min, Math.min(maxWidth, value)) : 0;
      if (get() === next) return;
      set(next);
    };
    const reset = () => { resize(0); save(); };
    grip.addEventListener('dblclick', reset);
    grip.addEventListener('keydown', event => {
      if (event.altKey || event.metaKey || event.ctrlKey || !page.classList.contains('is-docked')) return;
      if (endDrag) {
        if (event.key === 'Escape') { endDrag(false); event.preventDefault(); }
        return;
      }
      const width = parseInt(page.style.width, 10), step = event.shiftKey ? 48 : 16;
      const values = {ArrowLeft: width + step, ArrowRight: width - step, Home: min, End: maxWidth, Enter: 0};
      if (!Object.hasOwn(values, event.key)) return;
      event.preventDefault();
      resize(values[event.key]);
      save();
    });
    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0 || endDrag || !page.classList.contains('is-docked')) return;
      event.preventDefault();
      const id = event.pointerId, before = get(), left = event.clientX;
      const start = parseInt(page.style.width, 10);
      let frame = 0, next = start;
      const move = ev => {
        if (ev.pointerId !== id) return;
        next = Math.round(start + left - ev.clientX);
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; resize(next); });
      };
      const finish = ev => {
        if (ev.pointerId === id) {
          if (ev.type === 'pointerup') move(ev);
          endDrag(ev.type === 'pointerup');
        }
      };
      grip.setPointerCapture(id);
      page.classList.add('is-resizing');
      endDrag = commit => {
        endDrag = null;
        cancelAnimationFrame(frame);
        grip.removeEventListener('pointermove', move);
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) grip.removeEventListener(type, finish);
        if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
        page.classList.remove('is-resizing');
        if (commit && next !== start) { resize(next); save(); }
        else if (get() !== before) { set(before); }
      };
      grip.addEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) grip.addEventListener(type, finish);
    });
    return {
      cancel() {
        if (!endDrag) return false;
        endDrag(false);
        return true;
      },
      update(width, max) {
        maxWidth = max;
        grip.setAttribute('aria-valuemin', min);
        grip.setAttribute('aria-valuemax', max);
        grip.setAttribute('aria-valuenow', width);
        grip.setAttribute('aria-valuetext', width + ' 像素');
      },
    };
  }

  const pulses = new Set();
  function pulse(node) {
    const effect = node.animate?.([{opacity: .68, translate: '0 3px'}, {opacity: 1, translate: '0 0'}],
      {duration: 200, easing: 'cubic-bezier(.2,.75,.2,1)'});
    if (!effect) return;
    pulses.add(effect);
    effect.onfinish = effect.oncancel = () => pulses.delete(effect);
  }
  window.addEventListener('pinkie:motion-change', () => {
    if (root.hasAttribute('data-pinkie-reduce-motion')) for (const effect of pulses) effect.cancel();
  });

  async function illuminate({src, cv, cols, rows, cellCss, cellDev, Q, E8, S32, frame, clamp, anchor, active}) {
    const g = cv.getContext('2d', {willReadFrequently: true});
    const low = document.createElement('canvas'); low.width = cols; low.height = rows;
    const lg = low.getContext('2d', {willReadFrequently: true});
    if (!g || !lg || !cols || !rows) return;
    lg.imageSmoothingEnabled = false;
    const [br, bgc, bb] = (getComputedStyle(root).backgroundColor.match(/[\d.]+/g) || [247, 246, 243]).map(Number);
    const bandCss = parseFloat(getComputedStyle(root).getPropertyValue('--metre-band')) || rows * cellCss * 0.4;
    const bandRows = Math.round(bandCss / cellCss), y0 = rows - bandRows, floorY = y0 + Math.round(bandRows * 0.4);
    const cx = cols / 2, OFF = 0.12, PODIUM = Q * 1.5;
    // 指挥台在哪：backdrop 画场景时记下的锚点（buildScene 的 anchors.podX，格坐标）；没有就当在正中
    const podX = Number.isFinite(anchor) ? anchor : cx;
    const floorH = rows - floorY, fy = floorY + floorH * 0.55;
    const lamps = Array.from({length: 8}, (_, k) => ({x: ((k + 0.5) / 8) * cols, y: fy, rx: (cols / 8) * 0.9, ry: floorH * 0.9, at: E8 + k * S32}))
      .filter((l) => Math.abs(l.x - podX) > cols * 0.08);
    lamps.push({x: podX, y: fy, rx: cols * 0.1, ry: floorH * 1.05, at: PODIUM});
    const N = cols * rows, zone = new Uint8Array(N), wallAt = new Float32Array(N), near = new Uint8Array(N), dist = new Float32Array(N);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const p = y * cols + x;
      if (y < floorY) { wallAt[p] = (Math.abs(x - cx) / cx) * 260; continue; }
      zone[p] = 1;
      let best = 9, bi = 0;
      for (let i = 0; i < lamps.length; i++) {
        const l = lamps[i], dx = (x - l.x) / l.rx, dy = (y - l.y) / l.ry;
        const d = dx * dx + dy * dy;
        if (d < best) { best = d; bi = i; }
      }
      near[p] = bi; dist[p] = Math.sqrt(best);
    }
    const soft = (d) => (d < 0 ? OFF : d < 70 ? 0.4 : d < 140 ? 0.75 : 1);
    const pop = (d) => (d < 0 ? 0 : d < 50 ? 0.6 : d < 130 ? 1.25 : 1);            // 灯一亮先冲一下再稳住
    const pool = (d) => (d < 0.45 ? 1 : d < 0.75 ? 0.62 : d < 1 ? 0.34 : 0);        // 一圈光的三档
    const mix = (c, b, f) => Math.max(0, Math.min(255, b + (c - b) * f));
    src.style.opacity = '0';
    const t0 = performance.now(), END = PODIUM + 380;
    let t, prev = -Infinity;
    while (active() && src.isConnected && (t = performance.now() - t0) < END) {
      // 像素灯只需 30fps，不能在高刷屏每帧都回读整张底图。
      if (t - prev < 32) { await frame(); continue; }
      prev = t;
      const all = clamp((t - PODIUM - 60) / 240);
      lg.clearRect(0, 0, cols, rows);
      lg.drawImage(src, 0, 0, cols * cellDev, rows * cellDev, 0, 0, cols, rows);
      const img = lg.getImageData(0, 0, cols, rows), d = img.data;
      for (let p = 0, i = 0; p < N; p++, i += 4) {
        if (!d[i + 3]) continue;
        let f;
        if (!zone[p]) f = soft(t - wallAt[p]);
        else {
          const l = lamps[near[p]];                  // 指挥台亮了以后，整台灯全开
          f = Math.max(OFF + (1 - OFF) * all, OFF + (1 - OFF) * pool(dist[p]) * pop(t - l.at));
        }
        if (f === 1) continue;
        d[i] = mix(d[i], br, f); d[i + 1] = mix(d[i + 1], bgc, f); d[i + 2] = mix(d[i + 2], bb, f);
      }
      g.putImageData(img, 0, 0);
      await frame();
    }
  }

  pinkie.metreInteraction = Object.freeze({splitter, pulse, illuminate});
})();
