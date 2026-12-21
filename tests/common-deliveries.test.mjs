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
