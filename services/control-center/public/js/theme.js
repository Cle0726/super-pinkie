// 在样式生效前定好日夜，避免闪一下。localStorage.theme: auto | day | night
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const read = () => { try { return localStorage.getItem('theme') || 'auto'; } catch { return 'auto'; } };
  const apply = () => {
    const t = read();
    document.documentElement.dataset.theme = t === 'night' || (t === 'auto' && dark.matches) ? 'night' : 'day';
  };
  apply();
  dark.addEventListener('change', apply);
  window.pinkieTheme = {
    get: read,
    cycle() {
      const next = { auto: 'day', day: 'night', night: 'auto' }[read()];
      try { localStorage.setItem('theme', next); } catch { /* 无痕模式 */ }
      apply();
      return next;
    },
  };
})();
