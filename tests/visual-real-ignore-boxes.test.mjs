// cle-core#578 临时忽略框：只盖 long-conversation 那一行，框外差异照样算；不许悄悄扩到别的场景。
import assert from 'node:assert/strict';
import test from 'node:test';
import {allBaselineNames} from './visual/lib/harness.mjs';
import {comparePng, decodePng, encodePng} from './visual/lib/png-diff.mjs';
import {ignoreBoxesFor, maskIgnoredBoxes, REAL_IGNORE_BOXES} from './visual/lib/real-ignore-boxes.mjs';

function solid(width, height, rgba) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return data;
}

function paint(data, width, x, y, rgba) {
  data.set(rgba, (y * width + x) * 4);
}

test('临时忽略框只登记 long-conversation，且写明 cle-core#578、框在 C7 差异框外围 8px 内', () => {
  assert.deepEqual(Object.keys(REAL_IGNORE_BOXES), ['long-conversation']);
  const names = allBaselineNames();
  assert.ok(names.includes('long-conversation-day') && names.includes('long-conversation-night'));
  const boxes = ignoreBoxesFor('long-conversation');
  assert.equal(boxes.length, 1);
  const [box] = boxes;
  assert.match(box.reason, /cle-core#578/);
  // C7 run 48003473626 实测差异框 x=32..765 y=184..270
  assert.ok(box.x0 <= 32 && box.x0 >= 24 && box.x1 >= 765 && box.x1 <= 773, `x 范围 ${box.x0}..${box.x1}`);
  assert.ok(box.y0 <= 184 && box.y0 >= 176 && box.y1 >= 270 && box.y1 <= 278, `y 范围 ${box.y0}..${box.y1}`);
  for (const id of ['home', 'toString', 'constructor', 'long-conversation-day']) {
    assert.deepEqual(ignoreBoxesFor(id), [], `${id} 不能有忽略框`);
  }
});

test('环境键忽略框：只给还没有这个键的内核、只在四个对话场景、只有按钮那一块', () => {
  const extra = (id, opts) => ignoreBoxesFor(id, opts).filter((box) => /cle-core#1675/.test(box.reason));
  const ids = [...new Set(allBaselineNames().map((name) => name.replace(/-(day|night)$/, '')))];
  assert.deepEqual(ids.filter((id) => extra(id, {envPanel: false}).length).sort(), ['long-conversation', 'model-picker', 'sidebar-collapsed', 'sidebar-expanded']);
  for (const id of ids) assert.deepEqual(extra(id, {envPanel: true}), [], `${id}：内核有环境键时要全图严格比`);
  const [box] = extra('model-picker', {envPanel: false});
  // CI job 160019636582 实测差异框 x=1216..1265 y=52..79
  assert.deepEqual([box.x0, box.y0, box.x1, box.y1], [1208, 44, 1273, 87]);
});

test('框内差异被盖掉、框外差异照算，截图原图不被改', () => {
  const width = 10, height = 6;
  const base = solid(width, height, [255, 255, 255, 255]);
  const actual = Uint8Array.from(base);
  paint(actual, width, 3, 2, [0, 0, 0, 255]); // 框内
  paint(actual, width, 5, 3, [0, 0, 0, 255]); // 框内（右下角）
  paint(actual, width, 6, 3, [0, 0, 0, 255]); // 框外：右边一列
  paint(actual, width, 0, 0, [0, 0, 0, 255]); // 框外：左上角
  const actualPng = encodePng(width, height, actual);
  const basePng = encodePng(width, height, base);
  const before = comparePng(actualPng, basePng, {channelTolerance: 0});
  assert.equal(before.diffPixels, 4);

  const decodedActual = decodePng(actualPng);
  const masked = maskIgnoredBoxes(decodedActual, decodePng(basePng), [{x0: 2, y0: 1, x1: 5, y1: 3}]);
  const after = comparePng(masked, basePng, {channelTolerance: 0});
  assert.equal(after.diffPixels, 2);
  assert.deepEqual(after.box, {x0: 0, y0: 0, x1: 6, y1: 3});
  assert.deepEqual(Array.from(decodedActual.data), Array.from(actual), '传进来的截图像素不能被就地改');
});

test('框越界被裁到画面内；尺寸不一致返回 null 交给 comparePng 报尺寸', () => {
  const a = {width: 4, height: 3, data: solid(4, 3, [0, 0, 0, 255])};
  const b = {width: 4, height: 3, data: solid(4, 3, [9, 9, 9, 255])};
  const masked = decodePng(maskIgnoredBoxes(a, b, [{x0: -5, y0: -5, x1: 99, y1: 99}]));
  assert.deepEqual(Array.from(masked.data), Array.from(b.data));
  assert.equal(maskIgnoredBoxes(a, {width: 5, height: 3, data: solid(5, 3, [0, 0, 0, 255])}, [{x0: 0, y0: 0, x1: 1, y1: 1}]), null);
});
