/* laolao-token-format —— 数字格式统一（12-01 00:52 协调者派活第 4 条）：所有模式、所有用量展示共用一套
 * 令牌 / 百分比格式函数，不各自再写一份。<1000 原样，k / M 最多一位小数、整数不带 .0。
 * common 区域、纯函数，不碰 DOM、不发网关请求；Node 和浏览器都能直接 import，供 node --test 用。
 * null / undefined 当作「没有数据」，和合法的 0 分开：不把缺失值显示成 0。 */
(() => {
  'use strict';
  function tokens(n) {
    if (n === null || n === undefined) return null;
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return null;
    if (v >= 1e6) return trimZero((v / 1e6).toFixed(1)) + 'M';
    if (v >= 1e3) return trimZero((v / 1e3).toFixed(1)) + 'k';
    return String(Math.round(v));
  }
  function trimZero(s) { return s.replace(/\.0$/, ''); }
  function percent(ratio) {
    if (ratio === null || ratio === undefined) return null;
    const v = Number(ratio);
    if (!Number.isFinite(v)) return null;
    return Math.round(v * 100) + '%';
  }
  const api = {tokens, percent};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;
  const ns = (window.Pinkie = window.Pinkie || {});
  if (!ns.tokenFormat) ns.tokenFormat = Object.freeze(api);
})();
