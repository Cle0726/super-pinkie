// cle-core#624 把 laolao-learning-stage.js 迁成原生 learning-stage-boot.ts。原生已发布
// Pinkie.learning.notes 时，旧注入只把 __pinkieLearningNotes 指向同一个对象（学习台还在读它）并让位：
// 不碰 DOM、不另起一份 notes。原生不在时旧注入照旧自己装。不起浏览器。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../ui/injections/laolao-learning-stage.js', import.meta.url), 'utf8');

function run(window, document) {
  vm.runInContext(SRC, vm.createContext({window, document, console}), {filename: 'laolao-learning-stage.js'});
}

const untouchable = () => new Proxy({}, {get(_, key) { throw new Error(`document.${String(key)} touched after yield`); }});

test('原生 Pinkie.learning.notes 在时：旧全局指向同一个对象，不碰 DOM', () => {
  const notes = Object.freeze({open() {}, close() {}, quiz() {}, retry() {}, correction() {}});
  const window = {Pinkie: {learning: {notes}}};
  run(window, untouchable());
  assert.equal(window.__pinkieLearningNotes, notes);
  assert.deepEqual(Object.keys(window).toSorted(), ['Pinkie', '__pinkieLearningNotes']);
});

test('只有 Pinkie、没有 learning.notes 时不让位（越过守卫往下走，假环境里随即报错）', () => {
  const window = {Pinkie: {learning: {}}};
  assert.throws(() => run(window, untouchable()));
  assert.equal(window.__pinkieLearningNotes, undefined);
});

test('守卫是文件第一条语句（在任何 DOM / 全局读写之前）', () => {
  const body = SRC.split('\n').slice(1).filter((l) => l.trim() && !l.trim().startsWith('//'));
  assert.equal(body[0].trim(), '"use strict";');
  assert.match(body[1], /^\s*if \(window\.Pinkie\?\.learning\?\.notes\) \{ window\.__pinkieLearningNotes = window\.Pinkie\.learning\.notes; return; \}$/);
});
