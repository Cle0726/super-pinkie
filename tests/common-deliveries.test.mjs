import {test} from 'node:test';
import assert from 'node:assert/strict';
import {zip,xlsx,pptx} from './helpers/delivery-docs.mjs';
import {mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ArtifactStore} from '../services/mode-architecture/artifacts.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';

async function previewFixture(page, html) {
  const url = 'http://127.0.0.1:30199/';
  await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
    ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'}) : route.abort());
  await page.route(new URL(url).origin + '/laolao-vendor-codicons/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (!['codicon.css', 'codicon.ttf'].includes(name)) return route.abort();
    return route.fulfill({path: 'ui/injections/laolao-vendor-codicons/' + name});
  });
  await page.goto(url);
  await page.setContent('<div id="preview-fixture"></div>');
  await bootControlUi(page, () => typeof window.Pinkie?.outputPreview?.mountExisting === 'function');
  // Direct renderer contract tests deliberately isolate their mock cards from
  // other booted modules (e.g. the production material-card hydrator).
  await page.evaluate(async html => {
    const root = document.getElementById('preview-fixture').attachShadow({mode: 'open'});
    // WebKit boot inlines the same shipped stylesheet (URLs normalized
    // by bootControlUi). Chromium retains stylesheet links.
    for (const style of document.head.querySelectorAll('style')) root.append(style.cloneNode(true));
    const styles = [...document.querySelectorAll('link[rel="stylesheet"][href*="/assets/"]')];
    const adopted = Promise.all(styles.map(link => new Promise((resolve, reject) => {
      const copy = link.cloneNode();
      copy.onload = resolve;
      copy.onerror = reject;
      root.append(copy);
    })));
    const content = document.createElement('template');
    content.innerHTML = html;
    root.append(content.content);
    await adopted;
  }, html);
}

test('交付扩展名：不收录普通源码编辑，交付文件和影音可按版本读取', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'delivery-')));
  t.after(()=>rmSync(root,{force:true,recursive:true}));
  const store = new ArtifactStore(join(root,'works'));
  const sessionKey = 'agent:metre:dashboard:example';
  for (const [name, src, mime] of [
    ['本周.xlsx',xlsx,'spreadsheetml.sheet'],['回顾.pptx',pptx,'presentationml.presentation'],
    ['录音.wav',Buffer.from([0,1,255]),'audio/wav'],['视频.mp4',Buffer.from([0,2,255]),'video/mp4'],
    ['内容.tsv','表头\t两列','text/plain'],['示例.js','<script>','text/plain'],['说明.txt','帮助','text/plain'],
  ]) {
    const file = join(root,name);
    writeFileSync(file,src);
    if (/\.(txt|js)$/.test(name)) assert.equal(store.record({file,sessionKey}),null);
    store.recordDelivery({files:[file],sessionKey});
    const item = store.list({mode:'all',sessionKey}).items.find(x=>x.title===name);
    assert.ok(item,name);
    const preview = store.read(item.id,1);
    assert.ok(preview.mime.endsWith(mime));
    assert.deepEqual(Buffer.from(preview.data,preview.encoding),Buffer.from(src));
  }
});

test('对话卡片与作品共用预览：表格换页、幻灯片切换、只读文本与音视频', async t => {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || process.env.PINKIE_VISUAL_ENGINE || 'webkit');
  t.after(()=>browser.close());
  const page = await browser.newPage({serviceWorkers:'block',viewport:{width:600,height:480}});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await previewFixture(page, '<main></main>');
  const show = (ext, data) => page.evaluate(async ({ext, b64}) => {
    const api = window.Pinkie.outputPreview;
    const target = {path:'C:/test/report.'+ext, name:'report.'+ext};
    if (!api.isDocument(target.path)) throw Error('not previewable: '+ext);
    await api.fromNative(document.querySelector('#preview-fixture').shadowRoot.querySelector('main'),target,'data:application/octet-stream;base64,'+b64,new AbortController().signal);
  }, {ext,b64:Buffer.from(data).toString('base64')});
  await show('xlsx',xlsx);
  assert.deepEqual(await page.locator('main td').allTextContents(),['门店','','3']);
  await page.getByLabel('选择工作表').selectOption({label:'上周'});
  await page.getByText('第二张表').waitFor({timeout:3000});
  await show('pptx',pptx);
  assert.equal(await page.locator('main h2').textContent(),'项目回顾');
  await page.getByRole('button',{name:'下一页'}).click();
  await page.getByText('新计划').waitFor({timeout:3000});
  await show('csv','\ufeff"A,B","行一\n行二","引号""例"\r\n'+'a,b,c\r\n'.repeat(49)+'最后一行');
  assert.deepEqual(await page.locator('main tr').nth(1).locator('td').allTextContents(),['A,B','行一\n行二','引号"例']);
  await page.getByText('下一页').click();
  assert.equal(await page.locator('main td').first().textContent(),'最后一行');
  await show('tsv','A\tB');
  assert.equal(await page.locator('main td').count(),2);
  for(const ext of ['txt','json','py','js']) {
    const sample = '<img src=x onerror=alert(1)> 1234567890123456789';
    await show(ext,sample);
    assert.equal(await page.locator('main pre').textContent(),sample);
    assert.equal(await page.locator('main img').count(),0);
  }
  for (const [ext, tag] of [['mp3','audio'],['mp4','video']]) {
    await show(ext,'media fixture');
    assert.equal(await page.locator('main '+tag+'[controls]:not([autoplay])').count(),1);
  }
  assert.deepEqual(await page.evaluate(() => ['demo.js','build.sh','demo.py','notes.docx','data.xlsx'].map(window.Pinkie.outputPreview.canOpen)),
    [false,false,false,true,true]);
  await assert.rejects(show('xlsx','invalid'));
  await assert.rejects(show('pptx',zip({'ppt/presentation.xml':'<!DOCTYPE p><p/>'})));
  assert.deepEqual(errors,[]);
});

test('聊天缩略图：只读首张和首表、换版本、原生卡片复用、错误降级与屏外延迟', async t => {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || process.env.PINKIE_VISUAL_ENGINE || 'webkit');
  t.after(()=>browser.close());
  const page = await browser.newPage({serviceWorkers:'block',viewport:{width:366,height:640}});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await previewFixture(page, '<main></main>');
  const docx = zip({
    'word/document.xml':'<document><body><p><t>前言</t></p><p><br w:type="page" xmlns:w="urn:w"/><t>第二页</t></p></body></document>',
    'docProps/app.xml':'<Properties><Pages>1</Pages></Properties>'
  });
  const layout = zip({
    'ppt/presentation.xml':'<presentation xmlns:r="urn:r"><sldSz cx="12000000" cy="6750000"/><sldId r:id="one"/></presentation>',
    'ppt/_rels/presentation.xml.rels':'<Relationships><Relationship Id="one" Target="slides/cover.xml"/></Relationships>',
    'ppt/slides/cover.xml':'<sld><spTree><sp><spPr><xfrm><off x="1200000" y="0"/><ext cx="6000000" cy="3375000"/></xfrm></spPr>' +
      '<p><rPr sz="2400"><srgbClr val="123456"/></rPr><t>指定位置</t></p></sp></spTree></sld>'
  });
  await page.evaluate(files=>{
    const api = window.Pinkie.outputPreview;
    const main = document.querySelector('#preview-fixture').shadowRoot.querySelector('main');
    const mount = (name, v = 1) => {
      let card = document.querySelector('#preview-fixture').shadowRoot.getElementById(name);
      if (!card) {
        card = document.createElement('div');
        card.id = name;
        card.className = 'pinkie-file-card';
        card.innerHTML = '<span class="pinkie-file-card__meta"></span><button>预览</button>';
        main.append(card);
      }
      const item = {id:name,title:name,path:'C:/test/'+name};
      const version = {v,size:files[name].length};
      const read = async (id,version) => {
        main.dataset.reads = (main.dataset.reads || '') + id + '@' + version + ';';
        return {v:version,encoding:'base64',data:version === 2 ? files['new.csv'] : files[id]};
      };
      if (name === 'native.xlsx') {
        card.className = 'laolao-delivery-card';
        card.dataset.laolaoMaterialPath = item.path;
        const entries = new Map([[name,{item,version}]]);
        api.mountExisting(main,entries,(id,opt)=>{main.dataset.opened = id+'@'+opt.v;},read);
        if (entries.size) throw new Error('duplicate native delivery');
      } else api.mountCard(card,item,version,()=>{},read);
    };
    for (const id of ['s.pptx','native.xlsx','c.csv','a.docx','bad.pdf']) mount(id);
    mount('native.xlsx');
    main.addEventListener('replace',()=>mount('c.csv',2));
    const spacer = document.createElement('div');
    spacer.style.height = '2400px';
    main.append(spacer);
    mount('later.txt');
    mount('layout.pptx');
  },Object.fromEntries(Object.entries({
    's.pptx':pptx,'native.xlsx':xlsx,'c.csv':'"A,B",C\n1,2','new.csv':'内容已更新','a.docx':docx,
    'bad.pdf':'bad','later.txt':'<img src=x onerror=alert(1)>','layout.pptx':layout
  }).map(([name,data])=>[name,Buffer.from(data).toString('base64')])));
  const thumb = name => page.getByRole('button',{name:'预览文件：'+name,exact:true});
  await thumb('s.pptx').getByText('项目回顾').waitFor();
  assert.doesNotMatch(await thumb('s.pptx').innerText(),/新计划/);
  await thumb('native.xlsx').getByText('门店').waitFor();
  await thumb('native.xlsx').click();
  assert.equal(await page.locator('main').getAttribute('data-opened'),'native.xlsx@1');
  await thumb('c.csv').getByText('A,B').waitFor();
  await thumb('a.docx').getByText('前言').waitFor();
  assert.doesNotMatch(await thumb('a.docx').innerText(),/第二页/);
  assert.equal(await page.locator('[id="a.docx"] .pinkie-file-card__meta').innerText(),'· 正文预览');
  await thumb('bad.pdf').waitFor({state:'detached'});
  assert.equal(await page.locator('[id="bad.pdf"] button').innerText(),'预览');
  assert.equal(await page.locator('main').getAttribute('data-reads').then(s=>s.split('native.xlsx@1').length),2);
  assert.doesNotMatch(await page.locator('main').getAttribute('data-reads'),/later/);
  await page.locator('main').dispatchEvent('replace');
  await thumb('c.csv').getByText('内容已更新').waitFor();
  await thumb('later.txt').scrollIntoViewIfNeeded();
  await thumb('later.txt').getByText('<img src=x onerror=alert(1)>').waitFor();
  assert.equal(await page.locator('main img').count(),0);
  await thumb('layout.pptx').scrollIntoViewIfNeeded();
  const line = thumb('layout.pptx').getByText('指定位置');
  assert.deepEqual(await line.evaluate(el=>[el.parentElement.style.left,el.parentElement.style.width,getComputedStyle(el).color]),['10%','50%','rgb(18, 52, 86)']);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth <= innerWidth),true);
  await page.evaluate(data=>window.Pinkie.outputPreview.render(document.querySelector('#preview-fixture').shadowRoot.querySelector('main'),'pptx',
    {encoding:'base64',data},'layout.pptx',new AbortController().signal),layout.toString('base64'));
  await page.locator('.pinkie-doc-slide .is-positioned').getByText('指定位置').waitFor();
  await page.locator('.pinkie-doc-slide summary').click();
  await page.locator('.pinkie-doc-slide details h2').getByText('指定位置').waitFor();
  assert.deepEqual(errors,[]);
});

test('原生卡片复用：新版本为空、超限、损坏或还在读取时，不得残留旧封面或旧打开按钮', async t=>{
  const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || process.env.PINKIE_VISUAL_ENGINE || 'webkit');
  t.after(()=>browser.close());
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:480,height:720}});
  page.setDefaultTimeout(4000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await previewFixture(page, '<div class="laolao-delivery-card" data-laolao-material-path="D:/报告.xlsx"><span class="laolao-delivery-card__meta"></span><button>打开文件</button></div>');
  await page.context().setOffline(true);
  await page.evaluate(data=>{
    const item={id:'file',title:'报告.xlsx',path:'D:/报告.xlsx'};
    window.reads=[];
    window.opened=[];
    window.mount=(v,size)=>{
      const entries=new Map([[item.id,{item,version:{v,size}}]]);
      window.Pinkie.outputPreview.mountExisting(document.querySelector('#preview-fixture').shadowRoot,entries,(_id,opt)=>window.opened.push(opt.v),
        async(_id,v,signal)=>{
          window.reads.push(v);
          if(v===4) await new Promise(resolve=>{window.finishOld=resolve;window.oldSignal=signal;});
          return {v,encoding:'base64',data:v===6?'YmFk':data};
        });
    };
  },xlsx.toString('base64'));
  const mount=(v,size=xlsx.length)=>page.evaluate(([v,size])=>window.mount(v,size),[v,size]);
  const cover=page.getByRole('button',{name:'预览文件：报告.xlsx'});
  const meta=page.locator('.laolao-delivery-card__meta');
  await mount(1);
  await cover.getByText('门店').waitFor();
  await mount(2,0);
  assert.equal(await cover.count(),0);
  assert.equal(await meta.innerText(),'');
  await mount(3);
  await cover.getByText('门店').waitFor();
  await mount(4);
  await page.waitForFunction(()=>window.finishOld!==undefined);
  await mount(5,20*1024*1024+1);
  assert.equal(await page.evaluate(()=>window.oldSignal.aborted),true);
  await page.evaluate(()=>window.finishOld());
  assert.equal(await cover.count(),0);
  await mount(6);
  await page.waitForFunction(()=>window.reads.includes(6));
  await cover.waitFor({state:'detached'});
  await page.getByRole('button',{name:'打开文件'}).waitFor();
  await mount(7);
  await cover.getByText('门店').click();
  assert.deepEqual(await page.evaluate(()=>[window.reads,window.opened]),[[1,3,4,6,7],[7]]);
  assert.deepEqual(errors,[]);
});
