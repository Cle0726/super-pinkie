import assert from 'node:assert/strict';
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';

// Read precisely the two artifact rules shipped in the actual Control UI.
// The before-state overlay changes only their historically regressed values;
// the rest of the native stylesheet stays installed.
export async function artifactContrastRules() {
  const css = await controlStyles('.pinkie-art-chip', '.pinkie-art-more');
  const chip = css.match(/\.pinkie-art-chip\[aria-pressed=(?:"true"|true)\]\s*\{[^}]*\}/)?.[0];
  const more = css.match(/\.pinkie-art-more\s*\{[^}]*\}/)?.[0];
  assert.ok(chip && more, '找到原生两条规则');
  assert.doesNotMatch(chip, /var\(--pa-accent\)\s*82%/);
  assert.match(chip, /color:\s*color-mix\(in srgb,\s*var\(--pa-accent\) 60%,\s*var\(--pa-text\)\)/);
  assert.match(more, /border:\s*1px solid var\(--pa-edge\)/);
  assert.doesNotMatch(chip + more, /!important/);
  const oldChip = chip.replace('var(--pa-accent) 60%', 'var(--pa-accent) 82%');
  const oldMore = more.replace(/border:\s*1px solid var\(--pa-edge\)/, 'border:1px solid var(--pa-line)');
  assert.notEqual(oldChip, chip, '选中键反例替换命中');
  assert.notEqual(oldMore, more, '更多边框反例替换命中');
  return {chip, more, old: oldChip + '\n' + oldMore};
}
