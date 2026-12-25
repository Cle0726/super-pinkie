// Scope negative contracts to the shipped rail stylesheet, not unrelated
// application CSS. Both boundary rules ship in the hashed Core entry sheet.
import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';
export async function nativeSideLayoutCss() {
  const css = await controlStyles('--laolao-window-rail-reserve', '.pinkie-rail-quick');
  const start = /html\[data-laolao-classic-shell=["']?1["']?\]\s*\{\s*--laolao-window-rail-reserve:\s*44px;?\s*\}/.exec(css);
  const end = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.chat-workspace-rail\s*>\s*\.pinkie-rail-quick\s*\{\s*transition:\s*none;?\s*\}\s*\}/.exec(css);
  assert.ok(start && end && start.index < end.index, 'compiled native rail CSS bounds');
  return css.slice(start.index, end.index + end[0].length);
}
