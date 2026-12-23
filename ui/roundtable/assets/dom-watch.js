// Roundtable's whiteboard only uses the cancellable every/poll timer contract.
// The standalone page owns its DOM; it needs no global document observer or
// subtree discovery. Schedule the next tick before running the callback so
// stopping from inside the callback works and one callback error cannot stop
// subsequent ticks. Keep the legacy hidden-page option explicit.
(() => {
  'use strict';
  const pinkie = (window.Pinkie = window.Pinkie || {});
  if (pinkie.domWatch) return;
  const timers = new Set();
  function every(ms, handler, options = {}) {
    const pause = options?.pauseWhenHidden === true;
    let active = true;
    let timer;
    const entry = {
      stop() {
        if (!active) return;
        active = false;
        clearTimeout(timer);
        timers.delete(entry);
      },
    };
    function tick() {
      if (!active) return;
      timer = setTimeout(tick, ms);
      if (!pause || !document.hidden) handler();
    }
    timers.add(entry);
    timer = setTimeout(tick, ms);
    return entry;
  }
  pinkie.domWatch = Object.freeze({
    every,
    poll: (handler, ms, options) => every(ms, handler, options),
    stats: () => ({createdObservers: 0, timerCount: timers.size}),
  });
})();
