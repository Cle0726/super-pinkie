import fs from 'node:fs';
import path from 'node:path';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';

// Extract the actual compiled workspace rules, not a copy of the legacy CSS.
// The shared Metre skin's higher-specificity declarations stay out of this
// component-specific contract; the installed browser tests exercise the cascade.
export async function nativeWorkspaceCss() {
  const {root,styles}=await controlAssets();
  const rules=styles.flatMap(file=>{
    const text=fs.readFileSync(path.join(root,file),'utf8');
    return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([,sel,body])=>{
      sel=sel.trim().replace(/\[([\w-]+)=([\w-]+)\]/g,'[$1="$2"]');
      if(!/^(?:html\[data-laolao-mode="metre"\]|html:not\(\[data-laolao-mode="metre"\]\))/.test(sel)||sel.includes('#_m1'))return [];
      if(!/(?:pk-mw-filter|pk-metre-nav--filter)/.test(sel))return [];
      return [sel+' { '+body.trim().replace(/(^|;)([\w-]+):(?=\S)/g,'$1$2: ').replace(/,(?=var\()/g,', ').replace(/;(?=\S)/g,'; ').replace(/;?$/,';')+' }'];
    });
  });
  if(rules.length<18)throw Error('compiled native workspace rules missing: '+rules.length);
  return rules.join('\n');
}
