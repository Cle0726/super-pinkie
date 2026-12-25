// 在样式生效前定好日夜，避免闪一下。localStorage.theme: day | night | auto（默认日间）
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const read = () => {
    try {
      const saved = localStorage.getItem('theme');
      return saved === 'night' || saved === 'auto' || saved === 'day' ? saved : 'day';
    } catch { return 'day'; }
  };
  const apply = () => {
    const t = read();
    document.documentElement.dataset.theme = t === 'night' || (t === 'auto' && dark.matches) ? 'night' : 'day';
  };
  apply();
  dark.addEventListener('change', apply);
  window.pinkieTheme = {
    get: read,
    cycle() {
      const next = { day: 'night', night: 'auto', auto: 'day' }[read()] || 'day';
      try { localStorage.setItem('theme', next); } catch { /* 无痕模式 */ }
      apply();
      return next;
    },
  };
})();
