// 本机 WebKit 画得上却编码不出：toBlob 回 null、toDataURL 回 'data:,' 都不抛错。
// 应用图标（laolao-desktop-apps.js drawIcon）和白板导出（laolao-whiteboard.js exportPng）都要走图表那份 pngOf 退路。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {withNativeWhiteboard} from './helpers/native-whiteboard.mjs';
import {withNativeDesktopApps} from './helpers/native-desktop-apps.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const chart = path.join(ROOT, 'ui/roundtable/assets/laolao-rich-chart.js');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const {pngOf} = await import(pathToFileURL(chart).href);

function pixels(w, h) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < px.length; i++) px[i] = (i * 37 + (i >> 2)) & 255;
  return px;
}

// WebKit 坏掉的样子：toBlob → null，toDataURL → 'data:,'，像素照样读得出
function brokenCanvas(w, h, {px = pixels(w, h), readFails = false} = {}) {
  const ctx = {
    getImageData: () => { if (readFails) throw new Error('getImageData'); return {data: px}; },
    beginPath() {}, roundRect() {}, rect() {}, fill() {}, fillText() {},
  };
  return {width: w, height: h, px, getContext: () => ctx, toBlob: cb => cb(null), toDataURL: () => 'data:,'};
}

function decodePng(bytes) {
  const buf = Buffer.from(bytes);
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'PNG 签名');
  let at = 8, w = 0, h = 0;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8), data = buf.subarray(at + 8, at + 8 + len);
    assert.equal(buf.readUInt32BE(at + 8 + len), zlib.crc32(buf.subarray(at + 4, at + 8 + len)), type + ' CRC');
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); assert.deepEqual([...data.subarray(8)], [8, 6, 0, 0, 0]); }
    if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    assert.equal(raw[y * (w * 4 + 1)], 0, '每行 filter 0');
    out.set(raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1)), y * w * 4);
  }
  return {w, h, px: out};
}

test('pngOf：toBlob 回 null、toDataURL 回 data:, 时用像素自拼出能解回原像素的 PNG', async () => {
  const canvas = brokenCanvas(300, 7);
  const blob = await pngOf(canvas);
  assert.equal(blob.type, 'image/png');
  const png = decodePng(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual([png.w, png.h], [300, 7]);
  assert.deepEqual([...png.px], [...canvas.px]);
});

test('pngOf 反例：像素也读不出时 reject，不回空图', async () => {
  await assert.rejects(pngOf(brokenCanvas(4, 4, {readFails: true})), /getImageData/);
});

// Exercise drawIcon through the packaged native desktop-app controller's
// actual viewer/install flow, intercepting only its canvas encoder and
// synthetic gateway. No application can be installed on the host.
const ICON_RE = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;
async function nativeIcon(canvasCase, inspect) {
  await withNativeDesktopApps(async page => {
    await page.evaluate(canvasCase => {
      const qa=window.fixtureApp;qa.canvasCase=canvasCase;qa.fallbackCalls=0;
      const getContext=HTMLCanvasElement.prototype.getContext;
      const toDataURL=HTMLCanvasElement.prototype.toDataURL;
      const toBlob=HTMLCanvasElement.prototype.toBlob;
      const iconCanvas=canvas=>canvas.width===256&&canvas.height===256;
      HTMLCanvasElement.prototype.toDataURL=function(...args){
        if(!iconCanvas(this))return toDataURL.apply(this,args);
        return canvasCase==='good'?'data:image/png;base64,iVBORw0KGgo=':'data:,';
      };
      HTMLCanvasElement.prototype.toBlob=function(cb,...args){
        if(!iconCanvas(this))return toBlob.call(this,cb,...args);
        qa.fallbackCalls++;
        cb(null);
      };
      HTMLCanvasElement.prototype.getContext=function(...args){
        const ctx=getContext.apply(this,args);
        if(iconCanvas(this)&&ctx&&args[0]==='2d'){
          ctx.getImageData=()=>{
            if(canvasCase==='readFails')throw Error('getImageData');
            const data=new Uint8ClampedArray(256*256*4);
            for(let i=0;i<data.length;i++)data[i]=(i*37+(i>>2))&255;
            return{data};
          };
        }
        return ctx;
      };
      const actions=document.querySelector('#actions');
      window.dispatchEvent(new CustomEvent('pinkie:art-viewer',{detail:{item:{id:'fixture-art',kind:'html',name:'单词小游戏'},actions}}));
    },canvasCase);
    await page.locator('#actions .pk-apps-install').click();
    await page.locator('.pinkie-art-confirm .pk-apps-dialog').getByRole('button',{name:'装到桌面',exact:true}).click();
    await page.waitForFunction(()=>window.fixtureApp.icons.length===1);
    const result=await page.evaluate(()=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
      // The old direct-encoder-only path on this exact failing canvas.
      return {icon:window.fixtureApp.icons[0],fallbackCalls:window.fixtureApp.fallbackCalls,withoutFallback:canvas.toDataURL('image/png')};
    });
    await inspect(result);
  });
}

test('drawIcon：WebKit 回 data:, 时改走 pngOf，得到网关 decodeIcon 认得的 256×256 PNG', async () => {
  await nativeIcon('broken', ({icon,fallbackCalls})=>{
    const match=ICON_RE.exec(icon);
    assert.ok(match,'形如 data:image/png;base64,…');
    assert.ok(fallbackCalls>0,'编码失败时确实走退路');
    const bytes=Buffer.from(match[1],'base64');
    assert.ok(bytes.length<=512*1024,'不超 APP_LIMITS.iconBytes');
    const png=decodePng(bytes);
    assert.deepEqual([png.w,png.h],[256,256]);
    assert.deepEqual([...png.px],[...pixels(256,256)]);
  });
});

test('drawIcon：toDataURL 正常时原样返回，不去加载图表模块', async () => {
  await nativeIcon('good',({icon,fallbackCalls})=>{
    assert.equal(icon,'data:image/png;base64,iVBORw0KGgo=');
    assert.equal(fallbackCalls,0,'正常编码不走退路');
  });
});

test('drawIcon 反例：退路也失败时回空串；换回直接 toDataURL 的旧写法会把 data:, 交给网关', async () => {
  await nativeIcon('readFails',({icon,withoutFallback,fallbackCalls})=>{
    assert.equal(icon,'');
    assert.ok(fallbackCalls>0,'像素读取失败的反例真的尝试了退路');
    assert.equal(withoutFallback,'data:,');
    assert.equal(ICON_RE.test(withoutFallback),false,'旧写法网关 decodeIcon 认不得，图标会丢');
  });
});

// 白板导出依赖真 DOM（SVG → Image → canvas），这里静态卡住：只许走 pngOf，不许再直接 toBlob / toDataURL
const guarded = src => !/canvas\.(toBlob|toDataURL)\(/.test(src) && /import\(new URL\(\(window\.__pinkieAsset \|\| \(p => p\)\)\('\.\/laolao-rich-chart\.js'\), document\.baseURI\)\.href\)\)\.pngOf\(canvas\)/.test(src);

test('白板 exportPng 走 pngOf；圆桌页能取到 /laolao-rich-chart.js', () => {
  const wb = read('ui/roundtable/assets/whiteboard.js');
  assert.ok(guarded(wb));
  const server = read('services/roundtable/server.py');
  assert.match(server, /'\/laolao-rich-chart\.js': ROOT\/'ui\/roundtable\/assets\/laolao-rich-chart\.js'/);
  assert.ok(guarded(read('ui/roundtable/assets/whiteboard.js')));
  assert.equal(fs.existsSync(path.join(ROOT, 'ui/injections/laolao-rich-chart.js')), false, '主应用不再携带独立圆桌的图表编码器');
  assert.match(server, /img-src 'self' data:; style-src 'self'; script-src 'self'/, "CSP script-src 'self' 允许同源模块");
});

test('白板反例：换回只走 toBlob 的旧写法时静态检查变红', () => {
  const wb = read('ui/roundtable/assets/whiteboard.js');
  const old = wb.replace(/const blob = await \(await import\([^\n]*\.pngOf\(canvas\);/,
    "const blob = await new Promise((resolve, reject) => canvas.toBlob(v => (v ? resolve(v) : reject(new Error('没导出来'))), 'image/png'));");
  assert.notEqual(old, wb, '旧写法替换成功');
  assert.equal(guarded(old), false);
});

test('原生白板导出：外壳无旧图表模块，编码两退后仍输出无损 PNG，像素亦不可读则不下载', async () => {
  await withNativeWhiteboard(async page => {
    for (const broken of [false,true]) {
      const result = await page.evaluate(async broken => {
        const proto=HTMLCanvasElement.prototype, ctx=CanvasRenderingContext2D.prototype;
        const saved=[proto.toBlob,proto.toDataURL,ctx.getImageData,HTMLAnchorElement.prototype.click];
        const calls=[],downloads=[];
        try {
          proto.toBlob=function(cb){calls.push('blob');cb(null);};
          proto.toDataURL=function(){calls.push('url');return 'data:,';};
          ctx.getImageData=function(x,y,w,h){
            calls.push('pixels'); if(broken) throw Error('fixture cannot read pixels');
            const data=new Uint8ClampedArray(w*h*4);
            for(let i=0;i<data.length;i++)data[i]=(i*37+(i>>2))&255;
            return {data};
          };
          HTMLAnchorElement.prototype.click=function(){downloads.push(this.download);};
          const blob=await window.Pinkie.whiteboard.exportPng();
          return {calls,downloads,type:blob?.type||null,
            bytes:blob?Array.from(new Uint8Array(await blob.arrayBuffer())):null,
            status:document.querySelector('.pk-whiteboard__status').textContent};
        } finally { [proto.toBlob,proto.toDataURL,ctx.getImageData,HTMLAnchorElement.prototype.click]=saved; }
      },broken);
      assert.deepEqual(result.calls,['blob','url','pixels']);
      if(broken){
        assert.equal(result.bytes,null);assert.deepEqual(result.downloads,[]);assert.match(result.status,/导出没成功/);
      }else{
        assert.equal(result.type,'image/png');assert.equal(result.downloads.length,1);
        assert.match(result.downloads[0],/^白板-\d{8}-\d{4}\.png$/);
        const png=decodePng(Buffer.from(result.bytes));
        assert.ok(png.w>0&&png.h>0);
        assert.deepEqual(Buffer.from(png.px),Buffer.from(pixels(png.w,png.h)));
      }
    }
  });
});
