import {test} from 'node:test';
import assert from 'node:assert/strict';
import {crc32, deflateRawSync} from 'node:zlib';
import {mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ArtifactStore} from '../services/mode-architecture/artifacts.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

function zip(files) {
  const data = [], records = [];
  let offset = 0;
  for (const [path, xml] of Object.entries(files)) {
    const name = Buffer.from(path), src = Buffer.from(xml), buf = deflateRawSync(src);
    const header = Buffer.alloc(30), record = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20,4);
    header.writeUInt16LE(8,8); header.writeUInt32LE(crc32(src),14);
    header.writeUInt32LE(buf.length,18); header.writeUInt32LE(src.length,22); header.writeUInt16LE(name.length,26);
    record.writeUInt32LE(0x02014b50); header.copy(record,6,4); record.writeUInt32LE(offset,42);
    data.push(header,name,buf); records.push(record,name);
    offset += header.length + name.length + buf.length;
  }
  const tail = Buffer.alloc(22), directory = Buffer.concat(records);
  tail.writeUInt32LE(0x06054b50); tail.writeUInt16LE(records.length / 2,8); tail.writeUInt16LE(records.length / 2,10);
  tail.writeUInt32LE(directory.length,12); tail.writeUInt32LE(offset,16);
  return Buffer.concat([...data,directory,tail]);
}

const xlsx = zip({
  'xl/workbook.xml': '<workbook xmlns:r="urn:rel"><sheets><sheet name="本周" r:id="one"/><sheet name="上周" r:id="two"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="two" Target="worksheets/sheet1.xml"/><Relationship Id="one" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><r><t>门</t></r><r><t>店</t></r></si></sst>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="3"><c r="A3" t="s"><v>0</v></c><c r="C3"><f>SUM(1,2)</f><v>3</v></c></row></sheetData></worksheet>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>第二张表</t></is></c></row></sheetData></worksheet>',
});
const pptx = zip({
  'ppt/presentation.xml': '<p:presentation xmlns:p="urn:p" xmlns:r="urn:rel"><p:sldIdLst><p:sldId id="4" r:id="a"/><p:sldId id="5" r:id="b"/></p:sldIdLst></p:presentation>',
  'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="b" Target="slides/slide1.xml"/><Relationship Id="a" Target="slides/slide2.xml"/></Relationships>',
  'ppt/slides/slide2.xml':'<s xmlns:a="urn:a"><a:p><a:r><a:t>项目回顾</a:t></a:r></a:p></s>',
  'ppt/slides/slide1.xml':'<s xmlns:a="urn:a"><a:p><a:r><a:t>新计划</a:t></a:r></a:p></s>',
});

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
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'webkit'].launch({headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:600,height:480}});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<main></main>');
  await page.addScriptTag({path:'ui/injections/laolao-output-preview.js'});
  await page.addStyleTag({path:'ui/injections/laolao-output-preview.css'});
  const show = (ext, data) => page.evaluate(async ({ext, b64}) => {
    const api = window.Pinkie.outputPreview;
    const target = {path:'C:/test/report.'+ext, name:'report.'+ext};
    if (!api.isDocument(target.path)) throw Error('not previewable: '+ext);
    await api.fromNative(document.querySelector('main'),target,'data:application/octet-stream;base64,'+b64,new AbortController().signal);
  }, {ext,b64:Buffer.from(data).toString('base64')});
  await show('xlsx',xlsx);
  assert.deepEqual(await page.locator('td').allTextContents(),['门店','','3']);
  await page.getByLabel('选择工作表').selectOption({label:'上周'});
  await page.getByText('第二张表').waitFor({timeout:3000});
  await show('pptx',pptx);
  assert.equal(await page.locator('h2').textContent(),'项目回顾');
  await page.getByRole('button',{name:'下一页'}).click();
  await page.getByText('新计划').waitFor({timeout:3000});
  await show('csv','\ufeff"A,B","行一\n行二","引号""例"\r\n'+'a,b,c\r\n'.repeat(49)+'最后一行');
  assert.deepEqual(await page.locator('tr').nth(1).locator('td').allTextContents(),['A,B','行一\n行二','引号"例']);
  await page.getByText('下一页').click();
  assert.equal(await page.locator('td').first().textContent(),'最后一行');
  await show('tsv','A\tB');
  assert.equal(await page.locator('td').count(),2);
  for(const ext of ['txt','json','py','js']) {
    const sample = '<img src=x onerror=alert(1)> 1234567890123456789';
    await show(ext,sample);
    assert.equal(await page.locator('pre').textContent(),sample);
    assert.equal(await page.locator('main img').count(),0);
  }
  for (const [ext, tag] of [['mp3','audio'],['mp4','video']]) {
    await show(ext,'media fixture');
    assert.equal(await page.locator(tag+'[controls]:not([autoplay])').count(),1);
  }
  assert.deepEqual(await page.evaluate(() => ['demo.js','build.sh','demo.py','notes.docx','data.xlsx'].map(window.Pinkie.outputPreview.canOpen)),
    [false,false,false,true,true]);
  await assert.rejects(show('xlsx','invalid'));
  await assert.rejects(show('pptx',zip({'ppt/presentation.xml':'<!DOCTYPE p><p/>'})));
  assert.deepEqual(errors,[]);
});

test('聊天缩略图：只读首张和首表、换版本、原生卡片复用、错误降级与屏外延迟', async t => {
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'webkit'].launch({headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:366,height:640}});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<main></main>');
  await page.addScriptTag({path:'ui/injections/laolao-output-preview.js'});
  await page.addStyleTag({path:'ui/injections/laolao-output-preview.css'});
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
    const main = document.querySelector('main');
    const mount = (name, v = 1) => {
      let card = document.getElementById(name);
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
  await page.evaluate(data=>window.Pinkie.outputPreview.render(document.querySelector('main'),'pptx',
    {encoding:'base64',data},'layout.pptx',new AbortController().signal),layout.toString('base64'));
  await page.locator('.pinkie-doc-slide .is-positioned').getByText('指定位置').waitFor();
  await page.locator('.pinkie-doc-slide summary').click();
  await page.locator('.pinkie-doc-slide details h2').getByText('指定位置').waitFor();
  assert.deepEqual(errors,[]);
});
