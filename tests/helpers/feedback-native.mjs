// Real packaged feedback boot on an isolated loopback origin. The fixture's
// sidebar is always an inert synthetic RPC stub; no external requests or
// desktop environment can be reached.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {controlAssets} from '../../tools/study-desk/control-assets.mjs';

export async function openNativeFeedbackPage(browser, html, options = {}, initialize) {
  const {root,entry,styles}=await controlAssets();
  const assetRoot=path.resolve(root,'assets');
  const repo=fileURLToPath(new URL('../../',import.meta.url));
  const links=styles.map(href=>`<link rel="stylesheet" href="${href}">`).join('');
  const boot=`<script src="/laolao-dom-watch.js"></script><script>window.addEventListener('fixture-feedback-boot',()=>{const s=document.createElement('script');s.type='module';s.src=${JSON.stringify(entry)};document.head.append(s)},{once:true})</script>`;
  const fixture=html.includes('</head>')?html.replace('</head>',links+boot+'</head>'):html.replace('<body>',links+boot+'<body>');
  const mime={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
  const server=http.createServer((req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1');
    if(u.pathname==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);return;}
    if(u.pathname==='/laolao-dom-watch.js'){res.setHeader('Content-Type','text/javascript');res.end(fs.readFileSync(path.join(repo,'ui/injections/laolao-dom-watch.js')));return;}
    if(u.pathname.startsWith('/assets/')){
      const file=path.resolve(root,'.'+u.pathname);
      if(file.startsWith(assetRoot+path.sep)&&fs.statSync(file,{throwIfNoEntry:false})?.isFile()){
        res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));return;
      }
    }
    res.statusCode=404;res.end();
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin=`http://127.0.0.1:${server.address().port}`;
  let page;
  const cleanup=()=>{server.closeAllConnections();server.close();};
  try{
    page=await browser.newPage({...options,serviceWorkers:'block'});
    page.once('close',cleanup);
    await page.context().routeWebSocket('**/*',socket=>socket.close());
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.goto(origin);
    if(initialize)await initialize(page);
    await page.evaluate(()=>window.dispatchEvent(new Event('fixture-feedback-boot')));
    await page.waitForFunction(()=>!!window[Symbol.for('cle-core.feedback.boot')]);
    return page;
  }catch(error){await page?.close();cleanup();throw error;}
}
