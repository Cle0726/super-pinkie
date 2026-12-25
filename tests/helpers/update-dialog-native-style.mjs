// Native updater foreground/background and real compiled Core CSS, served
// on a local synthetic fixture. No external URLs, updater or desktop host.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import http from 'node:http';
import path from 'node:path';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';
const sessions = new WeakMap();
export async function mountNativeUpdateStyle(page) {
  await sessions.get(page)?.();
  const {root,styles}=await controlAssets();
  const assetRoot=path.resolve(root,'assets');
  const links=styles.map(file=>`<link rel="stylesheet" href="/${file.replace(/^\.\//,'').replace(/^\//,'')}">`).join('');
  const html=(await page.content()).replace('</head>',links+'</head>').replace(/<html([^>]*)>/,(_,attrs)=>`<html${attrs} data-theme-mode="${attrs.includes('data-pinkie-night')?'dark':'light'}">`);
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);return;}
    const file=path.resolve(root,'.'+url.pathname);
    if(file.startsWith(assetRoot+path.sep)&&fs.statSync(file,{throwIfNoEntry:false})?.isFile()){
      res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png'})[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));return;
    }
    res.statusCode=404;res.end();
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const route=r=>new URL(r.request().url()).origin===origin?r.continue():r.abort();
  let done=false;
  const clean=async()=>{if(done)return;done=true;server.closeAllConnections();server.close();if(!page.isClosed())await page.unroute('**/*',route);};
  sessions.set(page,clean);page.once('close',clean);
  try{await page.context().routeWebSocket('**/*',socket=>socket.close());await page.route('**/*',route);await page.goto(origin);}
  catch(error){await clean();throw error;}
  // The exact stylesheet, not a hand-written rule or a source-level surrogate.
  if(!await page.evaluate(()=>[...document.styleSheets].some(s=>{try{return [...s.cssRules].some(r=>r.selectorText==='#pinkie-update-v2')}catch{return false}})))throw Error('compiled update stylesheet missing');
  return origin;
}

// Mount the shipped foreground and background modules, not a second dialog
// implementation. The enclosing server only serves local fixture assets.
export async function bootNativeUpdater(page) {
  const {entry}=await controlAssets();
  await page.addScriptTag({path:fileURLToPath(new URL('../../ui/injections/laolao-dom-watch.js',import.meta.url))});
  await page.addScriptTag({type:'module',url:new URL(entry, new URL('/', page.url())).href});
  await page.waitForFunction(()=>typeof window.Pinkie?.updates?.run==='function' && typeof window.__pinkieUpdateDialog?.open==='function');
}
