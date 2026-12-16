import test from 'node:test';
import assert from 'node:assert/strict';
import {usageLine, sessionTotals, sessionTotalLine} from '../services/chat-usage/metrics.mjs';

test('一条回复的 usage 四项齐全时按顺序拼接，缓存读带命中率', () => {
  assert.equal(usageLine({input: 1000, output: 200, cacheRead: 3000, cacheWrite: 0}),
    '输入 1k · 输出 200 · 缓存读 3k (75%) · 缓存写 0');
});

test('没有缓存字段时不显示命中率，也不显示缓存行', () => {
  assert.equal(usageLine({input: 100, output: 50}), '输入 100 · 输出 50');
});

test('usage 整个缺失或为空对象时返回 null，不显示占位符', () => {
  assert.equal(usageLine(null), null);
  assert.equal(usageLine(undefined), null);
  assert.equal(usageLine({}), null);
});

test('只有部分字段时跳过缺失字段，不补 0', () => {
  assert.equal(usageLine({input: 500}), '输入 500');
  assert.equal(usageLine({cacheWrite: 0}), '缓存写 0');
});

test('缓存读为 0 时命中率是 0%，不是没有缓存', () => {
  assert.equal(usageLine({input: 100, cacheRead: 0, cacheWrite: 0}),
    '输入 100 · 缓存读 0 (0%) · 缓存写 0');
});

test('本会话合计只累加 assistant 角色消息的 usage', () => {
  const messages = [
    {role: 'user', usage: {input: 999}},
    {role: 'assistant', usage: {input: 100, output: 20, cacheRead: 10, cacheWrite: 0}},
    {role: 'assistant', usage: {input: 200, output: 30, cacheRead: 0, cacheWrite: 5}},
  ];
  const totals = sessionTotals(messages);
  assert.deepEqual(totals, {input: 300, output: 50, cacheRead: 10, cacheWrite: 5, rate: 10 / 315});
});

test('没有任何 assistant usage 时合计返回 null', () => {
  assert.equal(sessionTotals([{role: 'user', usage: {input: 5}}]), null);
  assert.equal(sessionTotals([]), null);
  assert.equal(sessionTotals([{role: 'assistant'}]), null);
});

test('本会话合计行加前缀，有缓存命中率才加第三项', () => {
  const withCache = [{role: 'assistant', usage: {input: 1000, output: 200, cacheRead: 500, cacheWrite: 0}}];
  assert.equal(sessionTotalLine(withCache), '本会话 输入 1k · 输出 200 · 缓存命中 33%');
  const noCache = [{role: 'assistant', usage: {input: 1000, output: 200}}];
  assert.equal(sessionTotalLine(noCache), '本会话 输入 1k · 输出 200');
  assert.equal(sessionTotalLine([]), null);
});
