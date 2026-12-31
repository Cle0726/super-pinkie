// 全站同一把「刻度尺」：红墨是用掉的量，细针是这段时间走到了哪。
import { h } from './ui.js';

const WEEK = 7 * 24 * 3600e3;

export const level = (percent) => (percent >= 100 ? 'full' : percent >= 80 ? 'high' : 'ok');

export function elapsed(resetsAt, span = WEEK) {
  if (!resetsAt) return null;
  return Math.min(1, Math.max(0, 1 - (resetsAt - Date.now()) / span));
}

export function measure(percent, { pace = null, label = '已用', off = false } = {}) {
  const p = Math.min(100, Math.max(0, Math.round(Number(percent) || 0)));
  const node = h('div', {
    class: `measure ${off ? 'none' : level(p)}`,
    role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(p), 'aria-label': label,
    'aria-valuetext': off ? '无' : `${p}%`,
  }, h('i', { class: 'ink', style: { '--v': `${off ? 0 : p}%` } }));
  if (!off && pace !== null) node.append(h('b', { class: 'needle', style: { '--at': `${(pace * 100).toFixed(1)}%` }, title: `时间过了 ${Math.round(pace * 100)}%` }));
  return node;
}
