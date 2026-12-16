// 用 openRealScenePage 的 initScript 先于页面脚本装捕获器。页面的早期监听器也计入处理时间。
// 只在本次点击后观察 shell 的 class 和它的直接替换；rAF 仍确认开态，不再用采样时刻充当提交时刻。
export function installDrawerClickProbe(win = window) {
  const key = Symbol.for('pinkie.test.armDrawerClick');
  const getShell = () => win.document.querySelector('.shell');
  const isOpen = shell => shell?.classList.contains('shell--nav-drawer-open');
  let pending;
  win[key] = (selector, frames) => {
    if (isOpen(getShell())) throw new Error('点击前抽屉已打开，无法验证本次点击');
    const result = {};
    pending = {selector, frames, result};
    return result;
  };

  win.addEventListener('click', function capture(event) {
    if (!pending) return;
    const start = win.performance.now();
    const {selector, frames, result} = pending;
    win.removeEventListener('click', capture, true);
    delete win[key];
    const expected = win.document.querySelector(selector);
    if (!event.isTrusted || !expected || !event.composedPath().includes(expected)) {
      result.error = `实际点击未命中 ${selector} 或其子元素`;
      return;
    }
    let shell = getShell();
    if (!shell || isOpen(shell)) {
      result.error = '点击时找不到关闭的抽屉';
      return;
    }

    result.timing = (async () => {
      let openedAt, bubbledAt;
      // DOM 已变也不能漏掉同一点击后续的同步监听器。遮挡反例本身可以截断冒泡。
      const onBubble = e => { if (e === event) bubbledAt = win.performance.now(); };
      win.addEventListener('click', onBubble);
      let unstable = false;
      const parent = shell.parentNode;
      const classChanges = {attributeFilter: ['class'], attributeOldValue: true};
      const observer = new win.MutationObserver(records => {
        const current = getShell();
        // 同一批次内开后又关、或已观察的开态被替换，不能沿用旧时刻或让遮挡反例误过。
        const wasOpen = r => r.oldValue?.split(/\s+/).includes('shell--nav-drawer-open');
        let sawOpen = openedAt !== undefined;
        for (const r of records) {
          if (r.target !== shell) continue;
          if (sawOpen && !wasOpen(r)) unstable = true;
          if (wasOpen(r)) sawOpen = true;
        }
        if (sawOpen && (current !== shell || !isOpen(current))) unstable = true;
        if (current && current !== shell) {
          if (current.parentNode !== parent) unstable = true;
          shell = current;
          observer.observe(shell, classChanges);
        }
        if (isOpen(current)) openedAt ??= win.performance.now();
      });
      observer.observe(shell, classChanges);
      observer.observe(parent, {childList: true});
      try {
        for (let i = 0; i < frames; i++) {
          await new Promise(resolve => win.requestAnimationFrame(resolve));
          if (unstable || getShell() !== shell || isOpen(shell) !== (openedAt !== undefined)) {
            return {error: '抽屉开态不稳定或缺少对应的 DOM 提交记录'};
          }
          if (openedAt !== undefined) {
            if (bubbledAt === undefined) return {error: '缺少同次点击的冒泡记录，无法确认处理耗时'};
            const sampledAt = win.performance.now();
            const readyAt = Math.max(openedAt, bubbledAt);
            return {
              frame: i + 1, elapsed: readyAt - start, commit: openedAt - start, bubble: bubbledAt - start,
              queue: start - event.timeStamp, sample: sampledAt - readyAt, wall: sampledAt - event.timeStamp,
            };
          }
        }
        return {elapsed: -1, frame: -1};
      } finally {
        observer.disconnect();
        win.removeEventListener('click', onBubble);
      }
    })();
  }, true);
}

export async function clickAndMeasureDrawer(page, rect, selector, frames) {
  const probe = await page.evaluateHandle(({selector, frames}) =>
    window[Symbol.for('pinkie.test.armDrawerClick')](selector, frames), {selector, frames});
  try {
    await page.mouse.click(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const timing = await probe.evaluate(result => result.error ? {error: result.error} : result.timing);
    if (!timing || timing.error) throw new Error(timing?.error ?? '未捕获本次真实点击');
    return timing;
  } finally {
    await probe.dispose();
  }
}
