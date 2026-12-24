import assert from 'node:assert/strict';

// 按花括号配对取出每个 @keyframes 的完整块，再列出其中所有被动画的属性名。
export function keyframeBlocks(css) {
  const blocks = [];
  const re = /@keyframes\s+([\w-]+)\s*\{/g;
  let m;
  while ((m = re.exec(css))) {
    let depth = 1, i = re.lastIndex;
    for (; i < css.length && depth > 0; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
    }
    assert.equal(depth, 0, `@keyframes ${m[1]} 花括号不配对`);
    const body = css.slice(re.lastIndex, i - 1);
    const props = [...body.matchAll(/([{;]|^)\s*([-a-z]+)\s*:/g)].map(p => p[2]);
    blocks.push({name: m[1], props});
    re.lastIndex = i;
  }
  return blocks;
}

// The built stylesheet contains the complete Control UI. Select just the
// native Study Desk drill/reward rules, not unrelated pages or animations.
export function drillStyleRules(css) {
  const classes = /\.pk-(?:bank|blank|chip|choice|combo|done(?:-[\w-]+)?|drill(?:-[\w-]+)?|enter|eraser-[\w-]+|fade|fly-[\w-]+|hl|jar(?:-[\w-]+)?|margin-line|order-[\w-]+|pair(?:s|-[\w-]+)|press|rate|react(?:-host)?|seal(?:-[\w-]+)?|shake|sheet(?:-[\w-]+)?|sr|stick|streak-[\w-]+|week(?:-cell)?)(?![\w-])/;
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector]) => selector.trim().startsWith('#pinkie-study-desk') && classes.test(selector))
    .map(match => match[0]).join('\n');
}

export function drillKeyframes(css) {
  return keyframeBlocks(css).filter(({name}) => /^(?:pk-drill|pk-reward)-/.test(name));
}
