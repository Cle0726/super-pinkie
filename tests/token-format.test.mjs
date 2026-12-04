import test from 'node:test';
import assert from 'node:assert/strict';
import {tokens, percent} from '../services/token-format/format.mjs';

test('小于 1000 的数原样显示为整数', () => {
  assert.equal(tokens(0), '0');
  assert.equal(tokens(845), '845');
  assert.equal(tokens(999), '999');
});

test('千位用 k，最多一位小数，整数不写 .0', () => {
  assert.equal(tokens(12300), '12.3k');
  assert.equal(tokens(9100), '9.1k');
  assert.equal(tokens(1000), '1k');
  assert.equal(tokens(12050), '12.1k');
});

test('百万位用 M，规则同千位', () => {
  assert.equal(tokens(1234567), '1.2M');
  assert.equal(tokens(2000000), '2M');
});

test('非法或缺失数值返回 null，不编造数字', () => {
  assert.equal(tokens(null), null);
  assert.equal(tokens(undefined), null);
  assert.equal(tokens(NaN), null);
  assert.equal(tokens('abc'), null);
});

test('百分比四舍五入到整数', () => {
  assert.equal(percent(0.74), '74%');
  assert.equal(percent(0), '0%');
  assert.equal(percent(1), '100%');
  assert.equal(percent(null), null);
});
