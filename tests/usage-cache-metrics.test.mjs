import test from 'node:test';
import assert from 'node:assert/strict';
import {cacheMetrics, aggregateCacheMetrics} from '../services/usage-cache/metrics.mjs';

test('普通输入、缓存读取及缓存写入共同构成输入；合计按令牌加权', () => {
  const a = {input: 20, cacheRead: 70, cacheWrite: 10};
  const b = {input: 100, cacheRead: 0, cacheWrite: 0};
  assert.deepEqual(cacheMetrics(a), {totalInput: 100, cacheRead: 70, cacheWrite: 10, rate: 0.7});
  assert.deepEqual(aggregateCacheMetrics([{totals: a}, {totals: b}]),
    {totalInput: 200, cacheRead: 70, cacheWrite: 10, rate: 0.35});
});

test('明确的零命中与零输入不同', () => {
  assert.equal(cacheMetrics({input: 100, cacheRead: 0, cacheWrite: 0}).rate, 0);
  assert.equal(cacheMetrics({input: 0, cacheRead: 0, cacheWrite: 0}).rate, null);
});

test('缺字段、非法数值与空合计保持未知，不编造 0%', () => {
  assert.deepEqual(cacheMetrics({input: 100, cacheWrite: 0}),
    {totalInput: null, cacheRead: null, cacheWrite: 0, rate: null});
  assert.equal(cacheMetrics({input: -1, cacheRead: 1, cacheWrite: 0}).rate, null);
  assert.equal(cacheMetrics({input: 1, cacheRead: NaN, cacheWrite: 0}).rate, null);
  assert.equal(aggregateCacheMetrics([]).rate, null);
  assert.equal(aggregateCacheMetrics([{totals: {input: 100, cacheRead: 1, cacheWrite: 0}},
    {totals: {input: 10, cacheWrite: 0}}]).rate, null);
});

test('网关给出的零缓存按零计算，合计不会对各模型的百分比取平均', () => {
  const models = [
    {totals: {input: 10, cacheRead: 90, cacheWrite: 0}},
    {totals: {input: 900, cacheRead: 0, cacheWrite: 0}},
  ];
  assert.equal(aggregateCacheMetrics(models).rate, 0.09);
  assert.equal(cacheMetrics({input: 100, cacheRead: 0, cacheWrite: 0}).rate, 0);
});

test('过大数值无法可靠计数时，不显示命中率', () => {
  assert.equal(cacheMetrics({input: Number.MAX_SAFE_INTEGER, cacheRead: 1, cacheWrite: 0}).rate, null);
  assert.equal(aggregateCacheMetrics([
    {totals: {input: Number.MAX_SAFE_INTEGER, cacheRead: 0, cacheWrite: 0}},
    {totals: {input: 1, cacheRead: 0, cacheWrite: 0}},
  ]).rate, null);
});
