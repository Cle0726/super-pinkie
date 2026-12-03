// 模型名显示的共用小工具（common 区域；#760 模型名乱码 + 版本号丢点）：
// 把 id 按 - 切开再首字母大写拼回去时，版本号常写成「5-5」这样用 - 分隔的一两位数字段（代表 5.5），
// 不先合并就会拆成「5 5」两个独立单词而不是「5.5」。只合并相邻的 1-2 位数字对，
// 像日期尾巴（claude-opus-4-20250514）那样的长数字不会被误合并。model-sync.mjs 的
// joinVersionDigits 是同一套规则（服务端各自一份，浏览器端这里挂一份给三处注入共用）。
(() => {
  "use strict";
  const ns = (window.Pinkie = window.Pinkie || {});
  function joinVersionDigits(parts) {
    const merged = [];
    for (const part of parts) {
      const prev = merged.at(-1);
      if (prev !== undefined && /^\d{1,2}$/.test(prev) && /^\d{1,2}$/.test(part)) merged[merged.length - 1] = `${prev}.${part}`;
      else merged.push(part);
    }
    return merged;
  }
  function normalizeLabel(label, keepDate = false) {
    let value = String(label).replace(/(^|\s)(\d{1,2})\s+(\d{1,2})(?=\s|$|\s*·)/g, '$1$2.$3');
    if (!keepDate) value = value.replace(/\s+\d{8}(?=\s*(?:·|$))/, '');
    return value;
  }
  ns.modelNameUtil = Object.freeze({joinVersionDigits, normalizeLabel});
})();
