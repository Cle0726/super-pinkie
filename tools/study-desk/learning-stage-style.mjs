// The #931 screenshot isolates the quiz stage from the full chat shell.
// Select its actual emitted owner, including media queries and keyframes;
// do not pull in the full-shell rail override from the later boot stylesheet.
import {controlStyles} from './control-assets.mjs';

export async function learningStageStyle() {
  const css = await controlStyles();
  const start = css.search(/:root\s*\{\s*--learning-pink:/);
  const nextOwner = /\.laolao-learning-notes\s*\{\s*position:\s*fixed/.exec(css.slice(start));
  if (start < 0 || !nextOwner) throw Error('Missing native learning-stage stylesheet');
  return css.slice(start, start + nextOwner.index);
}
