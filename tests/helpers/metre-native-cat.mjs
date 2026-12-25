// A synthetic composer on the compiled Core entry: control the cat's own
// production timer callback and observe its real canvas. No injected cat code.
import {metrePage} from './metre-page.mjs';

export async function nativeCatController(t) {
  const page = await metrePage(t, () => !!window.__pinkieMetreCat?.stateFor && window.catProbe?.loop && document.querySelector('.pk-metre-perch canvas'), () => {
    document.body.innerHTML = '<div class="pk-run"><div class="pk-run__body"></div></div><div class="agent-chat__composer-combobox" style="width:400px"></div>';
    const realSet = window.setTimeout.bind(window), realClear = window.clearTimeout.bind(window);
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    const ctx = HTMLCanvasElement.prototype.getContext;
    const raf = window.requestAnimationFrame.bind(window);
    let inRaf = false;
    const probe = window.catProbe = {time: 10_000_000, random: .65, draws: 0, loop: null, pending: null, active: null, hidden: false, rafDraws:0, otherContexts:[]};
    Date.now = () => probe.time;
    Math.random = () => probe.random;
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => probe.hidden});
    window.requestAnimationFrame = fn => raf((...args)=>{inRaf=true;try {fn(...args);} finally {inRaf=false;}});
    HTMLCanvasElement.prototype.getContext=function(type,...args){if(this.matches('.pk-metre-cat--perch') && type!=='2d')probe.otherContexts.push(type);return ctx.apply(this,[type,...args]);};
    window.setTimeout = function(fn, delay, ...args) {
      if(typeof fn!=='function')return realSet(fn,delay,...args);
      const callback = () => {
        probe.active = fn;
        try {fn(...args);} finally {probe.active = null;}
      };
      if (fn === probe.loop) {
        // Hold only the already identified cat timer. Other boot/runtime timers
        // retain normal scheduling, avoiding artificial global quiescence.
        const id = realSet(() => {}, 1_000_000_000);
        probe.pending = {id, delay: Number(delay), callback};
        return id;
      }
      return realSet(callback, delay);
    };
    window.clearTimeout = function(id) {
      if (probe.pending?.id === id) probe.pending = null;
      return realClear(id);
    };
    CanvasRenderingContext2D.prototype.drawImage = function(...args) {
      if (this.canvas.matches('.pk-metre-cat--perch')) {
        probe.draws++;
        if(inRaf)probe.rafDraws++;
        if (probe.active) probe.loop = probe.active;
      }
      return draw.apply(this, args);
    };
    probe.fire = (advance = true) => {
      const next = probe.pending;
      if (!next) throw Error('native cat has no scheduled frame');
      realClear(next.id); probe.pending = null;
      if (advance) probe.time += next.delay;
      next.callback();
    };
  });
  return page;
}
