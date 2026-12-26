// Usage: node tools/live-driver/export-engraving.mjs <cle-core checkout>
// Export only the finished linework, before the phone's WebP colour reveal.
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

if (!process.argv[2]) throw new Error('Pass the cle-core checkout containing PinkieInk.');
const source = 'apps/shared/PinkieInk/engraving/letter.json';
const {art} = JSON.parse(readFileSync(join(process.argv[2],source),'utf8'));

function commands(values) {
  const parts=[];
  for(let i=0;i<values.length;) {
    const op=values[i++];
    const count=[2,2,4,6,0][op];
    if(count===undefined || i+count>values.length) throw new Error('Unexpected PinkieInk path');
    parts.push('MLQCZ'[op]+values.slice(i,i+count).join(' '));
    i+=count;
  }
  return parts.join(' ');
}

const paths=art.map(({path,clip,w,color,fill,t,d})=>{
  if(clip.length) throw new Error('Clipped strokes are not supported by the desktop ribbon');
  return `  <path d="${commands(path)}" stroke="${color}" stroke-width="${w}" fill="${fill||'none'}" data-t="${t}" data-d="${d}"/>`;
});
const svg=[
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1122 1402" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke fill">',
  '<!-- Generated from PinkieInk/engraving/letter.json by tools/live-driver/export-engraving.mjs -->',
  ...paths,
  '</svg>',
  '',
].join('\n');
writeFileSync(new URL('../../services/mode-architecture/pinkie-signature.svg',import.meta.url),svg);
