// Read the exact runtime frame contract from the compiled Control UI. No
// copying an old injection or substituting the approved oracle for production.
import {metrePage} from './metre-page.mjs';

export async function nativeCatFrames(t, {drawVectors = false} = {}) {
  const page = await metrePage(t, () => typeof window.LaolaoMetreCat?.draw === 'function');
  return page.evaluate(withVectors => {
    const {SIZE,PALETTE,OUTLINE,STATES,ACTS,HEAD,draw} = window.LaolaoMetreCat;
    const data = {SIZE,PALETTE,OUTLINE,STATES,ACTS,HEAD};
    const vectors = [];
    if (withVectors) {
      for (const dark of [false,true]) {
        for (const def of [...Object.values(STATES),...Object.values(ACTS)]) {
          for (const frame of def.frames) {
            const rects = [];
            const ctx = {fillStyle:'',fillRect(...args) {rects.push([this.fillStyle,...args]);}};
            draw(ctx,frame,2,{dark,x:3,y:4});
            vectors.push(rects);
          }
        }
      }
    }
    return {data,vectors};
  },drawVectors);
}
