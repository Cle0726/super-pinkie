import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {playwright} from '../study-desk/harness.mjs';
const output=process.env.PINKIE_WORK_OUTPUT;if(!output)throw Error('PINKIE_WORK_OUTPUT is required');
const filename = 'native-markdown.html';
const html = fs.readFileSync(path.join(output, filename));
const csp="default-src 'none'; script-src 'nonce-isolated-markdown-nonce'; style-src 'unsafe-inline'; img-src clekk-material: data:; object-src 'none'; base-uri 'none'; form-action 'none'";
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.setHeader('Content-Security-Policy',csp);res.end(html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
// The staged bytes identify the input, not the program that produced it.
const report = {
  status: 'pending', engines: {}, document: filename,
  documentBytes: html.byteLength,
  documentSha256: createHash('sha256').update(html).digest('hex'),
};
try{
 const {chromium, webkit} = playwright();
 const channel = process.env.PINKIE_UI_CHANNEL || 'chrome';
 for(const [engine,type] of Object.entries({chromium,webkit})){
  const browser=await type.launch(engine==='chromium'?{channel,headless:true}:{headless:true}),page=await browser.newPage({viewport:{width:1000,height:900}}),errors=[],external=[];
  page.on('pageerror',error=>errors.push(String(error)));await page.route('**/*',route=>{if(route.request().url().startsWith(base))return route.continue();external.push(route.request().url());return route.abort();});
  try{
   await page.goto(base);
   const article = page.locator('#pinkie-markdown-document[data-rendered=markdown]');
   await article.waitFor();
   for (const selector of ['h1', 'table', 'pre code']) {
     assert.equal(await article.locator(selector).count(), 1, 'Markdown article: ' + selector);
   }
   for (const selector of ['h2', 'strong', 'th', 'blockquote']) {
     assert.ok(await article.locator(selector).count() > 0, 'Markdown article: ' + selector);
   }
   assert.match(await article.locator('pre code').innerText(), /### literal/);
   // Isolation and layout are still checked across the whole page.
   assert.equal(await page.evaluate(()=>Boolean(window.bad)),false);assert.equal(await page.locator('a[href^="javascript:"]').count(),0);assert.equal(external.length,0);
   const colors=[];
   for(const theme of ['light','dark']){await page.emulateMedia({colorScheme:theme});colors.push(await page.locator('body').evaluate(node=>getComputedStyle(node).backgroundColor));if(engine==='chromium')await page.screenshot({path:path.join(output,'file-markdown-'+theme+'.png')});}
   assert.notEqual(colors[0],colors[1]);await page.setViewportSize({width:360,height:800});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   assert.deepEqual(errors,[]);report.engines[engine]={status:'passed',headingsTablesCode:true,dayNight:true,narrowWindow:true,scriptIsolation:true,externalRequests:external.length,errors};
  }finally{await browser.close();}
 }
 report.status='passed';
}catch(error){report.status='failed';report.error=String(error.stack||error);throw error;}
finally{server.close();fs.writeFileSync(path.join(output,'markdown-file-acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));}
