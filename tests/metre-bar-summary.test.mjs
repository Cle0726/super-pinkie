import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('ui/injections/laolao-metre-backstage.js', 'utf8');
const window = {addEventListener() {}};
const document = {querySelector() { return null; }, addEventListener() {}, documentElement: {getAttribute() { return ''; }}};
vm.runInNewContext(source, {window, document, setTimeout, clearTimeout, Date, console});
const {describe, summary} = window.PinkieMetreBackstage;
const base = {conn: {online: true}, status: {active: false}, page: {busy: false, writing: false}, queue: 0, engines: {enabled: false}, voices: [], since: 0, now: 10000};
function result(changes = {}) {
  const input = {...base, ...changes};
  return JSON.parse(JSON.stringify(summary({...describe(input), conn: input.conn})));
}

test('后台摘要只显示最高优先级的异常', () => {
  const voices = [{tone: 'run'}, {tone: 'wait'}, {tone: 'fail'}];
  assert.deepEqual(result(), {tone: 'ok', text: ''});
  assert.deepEqual(result({conn: null}), {tone: 'off', text: ''});
  assert.deepEqual(result({voices: [{tone: 'run'}]}), {tone: 'run', text: '引擎 1 在跑'});
  assert.deepEqual(result({queue: 2, voices: [{tone: 'run'}]}), {tone: 'wait', text: '排队 2'});
  assert.deepEqual(result({queue: 2, voices: [{tone: 'wait'}, {tone: 'run'}]}), {tone: 'wait', text: '引擎 1 等你'});
  assert.deepEqual(result({queue: 2, voices}), {tone: 'fail', text: '引擎 1 失败'});
  assert.deepEqual(result({status: {active: true}, since: 1, voices, queue: 2}), {tone: 'fail', text: '不同步 · 同步'});
  assert.deepEqual(result({conn: {online: false}, status: {active: true}, since: 1, voices, queue: 2}), {tone: 'fail', text: '网关 断了'});
  assert.deepEqual(result({conn: {online: false, attempt: 2}, voices}), {tone: 'wait', text: '网关 重连 2'});
});

test('后台摘要边界：未超时不同步不报警，已完成引擎不算异常', () => {
  assert.deepEqual(result({status: {active: true}, since: 8000, voices: [{tone: 'done'}]}), {tone: 'ok', text: ''});
  assert.deepEqual(result({status: {active: false}, page: {busy: true, writing: true}, since: 1}), {tone: 'fail', text: '不同步 · 同步'});
  assert.deepEqual(result({status: null, page: {busy: true, writing: false}, since: 1}), {tone: 'ok', text: ''});
  assert.deepEqual(result({voices: [{tone: 'wait'}, {tone: 'wait'}, {tone: 'done'}]}), {tone: 'wait', text: '引擎 2 等你'});
});
