// Standalone workbench fixtures do not boot the full app: apply its workbench
// rules only. Keep the native cascade (including media rules and keyframes),
// not an approximation assembled from fixture-only declarations.
import {controlStyles} from './control-assets.mjs';

let pending;
export function workbenchStyle() {
  return pending ??= controlStyles().then(css => {
    const start = css.search(/html\[data-pinkie-wb=["']?on["']?\]\s+main\.content\.content--chat\s*\{/);
    const stop = css.indexOf('.chat-workspace-rail[data-laolao-workspace-focus', start);
    if (start < 0 || stop <= start || !css.slice(start, stop).includes('.pk-wb-panel__tab')) {
      throw new Error('Shipped workbench CSS section not found');
    }
    // Codicons are a Product vendor asset, served by each isolated fixture.
    const font = css.match(/@import\s*(?:url\(\s*)?["']?([^"'\s)]+laolao-vendor-codicons\/codicon\.css[^"'\s)]*)/);
    if (!font) throw new Error('Shipped codicon stylesheet import not found');
    return '@import url("' + font[1] + '");\n' + css.slice(start, stop);
  });
}

// Return the exact rule(s), accepting both source and minified selector spelling.
export async function workbenchRules(selector) {
  const normalize = s => s.replace(/["']/g, '').replace(/\s*([>,+~()=])\s*/g, '$1').replace(/\s+/g, ' ').trim();
  const target = normalize(selector);
  return [...(await workbenchStyle()).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([,sel]) => normalize(sel) === target)
    .map(([,sel,body]) => ({selector: sel.trim(), body, decl:Object.fromEntries(body.split(';').filter(part => part.includes(':')).map(part => {
      const i = part.indexOf(':');
      return [part.slice(0,i).trim(), part.slice(i+1).trim()];
    }))}));
}
