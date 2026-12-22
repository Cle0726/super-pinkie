import {crc32, deflateRawSync} from 'node:zlib';

export function zip(files) {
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

export const xlsx = zip({
  'xl/workbook.xml': '<workbook xmlns:r="urn:rel"><sheets><sheet name="本周" r:id="one"/><sheet name="上周" r:id="two"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="two" Target="worksheets/sheet1.xml"/><Relationship Id="one" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><r><t>门</t></r><r><t>店</t></r></si></sst>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="3"><c r="A3" t="s"><v>0</v></c><c r="C3"><f>SUM(1,2)</f><v>3</v></c></row></sheetData></worksheet>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>第二张表</t></is></c></row></sheetData></worksheet>',
});
export const pptx = zip({
  'ppt/presentation.xml': '<p:presentation xmlns:p="urn:p" xmlns:r="urn:rel"><p:sldIdLst><p:sldId id="4" r:id="a"/><p:sldId id="5" r:id="b"/></p:sldIdLst></p:presentation>',
  'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="b" Target="slides/slide1.xml"/><Relationship Id="a" Target="slides/slide2.xml"/></Relationships>',
  'ppt/slides/slide2.xml':'<s xmlns:a="urn:a"><a:p><a:r><a:t>项目回顾</a:t></a:r></a:p></s>',
  'ppt/slides/slide1.xml':'<s xmlns:a="urn:a"><a:p><a:r><a:t>新计划</a:t></a:r></a:p></s>',
});

export function word() {
  const xml = Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>正文测试</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格测试</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>');
  return zip({'word/document.xml':xml});
}

export function pdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    ...[1,2].map(()=> '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 120] /Resources << >> /Contents 5 0 R >>'),
    '<< /Length 22 >>\nstream\n0 0 1 rg 0 0 40 40 re f\nendstream'];
  let text = '%PDF-1.4\n';
  const entries = objects.map((body,i) => {
    const offset = text.length;
    text += (i+1)+' 0 obj\n'+body+'\nendobj\n';
    return String(offset).padStart(10,'0')+' 00000 n \n';
  });
  return Buffer.from(text+'xref\n0 6\n0000000000 65535 f \n'+entries.join('')+
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+text.length+'\n%%EOF');
}
