// TEMPORARY（cle-core#578 工具步骤中文化）：真页面基线比较时临时忽略的区域。
// long-conversation 第一条回复的 read 工具行由 `from desktop/windows/runtime-manifest.json` 变成只剩路径，
// cle-core main 构建（C7，run 48003473626）在这一行差 0.2271% / 0.2251%（框 x=32..765 y=184..270），
// 而 super-pinkie 自己的 CI 钉的内核包还是旧文案：同一张基线两边不能同时绿，所以只在这一行忽略。
// 框比实测差异框四周各放 8px。K6 收尾、core-manifest 升到含 #578 的内核包并重采基线后删掉本条。
// 比较时把框内像素换成基线像素再比，框外照旧严格 <=0.1%；截图落盘、重复渲染比较都不受影响。
import {encodePng} from './png-diff.mjs';

export const REAL_IGNORE_BOXES = Object.freeze({
  'long-conversation': Object.freeze([
    Object.freeze({x0: 24, y0: 176, x1: 773, y1: 278, reason: 'cle-core#578 工具步骤行中文化（read 工具行去掉 from）'}),
  ]),
});

export function ignoreBoxesFor(sceneId) {
  return Object.hasOwn(REAL_IGNORE_BOXES, sceneId) ? REAL_IGNORE_BOXES[sceneId] : [];
}

// actual / baseline 是 decodePng 的结果；尺寸不同返回 null（交给 comparePng 报尺寸不符）。
export function maskIgnoredBoxes(actual, baseline, boxes) {
  if (actual.width !== baseline.width || actual.height !== baseline.height) return null;
  const data = Uint8Array.from(actual.data);
  for (const {x0, y0, x1, y1} of boxes) {
    const left = Math.max(0, x0);
    const right = Math.min(actual.width - 1, x1);
    if (right < left) continue;
    for (let y = Math.max(0, y0); y <= Math.min(actual.height - 1, y1); y += 1) {
      const start = (y * actual.width + left) * 4;
      const end = (y * actual.width + right + 1) * 4;
      data.set(baseline.data.subarray(start, end), start);
    }
  }
  return encodePng(actual.width, actual.height, data);
}
