// Inspect and mount the packaged composer owner, not the retired Product scripts.
import fs from 'node:fs';
import path from 'node:path';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';
import {bootControlUi} from './control-ui-native.mjs';
export async function nativeComposerCode() {
  const {root,entry}=await controlAssets();
  const source=fs.readFileSync(path.join(root,entry.replace(/^\//,'')),'utf8');
  const can=source.indexOf('navigator.mediaDevices?.getDisplayMedia&&');
  const start=source.lastIndexOf('function ',can);
  const anchor=source.indexOf('工具箱：附件、联网、回答风格、深度研究等',can);
  const screenshotIconEnd=source.indexOf('take photo',can);
  const trayEnd=source.indexOf('__pinkieComposerTray',anchor);
  if(start<0||can<0||screenshotIconEnd<can||anchor<screenshotIconEnd||trayEnd<anchor)throw Error('Missing packaged native composer');
  // The screenshot flow and its icon precede the tray definitions. Separate
  // the pure flow from tray icon markup and DOM controller code.
  const icon=source.indexOf('http://www.w3.org/2000/svg',source.indexOf('没截到图：没抓到画面',start));
  const shotEnd=source.lastIndexOf('function ',icon);
  if(shotEnd<start)throw Error('Missing native screenshot icon boundary');
  return {shot:source.slice(start,shotEnd),tray:source.slice(shotEnd,trayEnd+1800)};
}
export async function bootNativeComposerTray(page) {
  await page.routeWebSocket('**/*',socket=>socket.close());
  await bootControlUi(page,()=>typeof window.__pinkieComposerTray?.mount==='function',{inlineStyles:true});
  await page.evaluate(()=>window.__pinkieComposerTray.mount());
}
