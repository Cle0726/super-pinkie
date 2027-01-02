// 一件成品长什么样：只取看得出来的数（尺寸、颜色、字体、字号、每页多少字），写成几行大白话。
//
// 用在两处：用户满意的成品存成「样子」，下次做同类的照着来，换了电脑没有原件也照得出来；
// 用户自己改了碧琪交的文件、或退回旧版，比一比前后差在哪（taste.mjs）。
// 不取正文内容。读不懂的文件返回空，不猜。
import fs from 'node:fs';
import path from 'node:path';
import {inflateRawSync, inflateSync} from 'node:zlib';

export const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PART = 4 * 1024 * 1024, MAX_PIXELS = 12_000_000, MAX_SLIDES = 30;
const extOf = file => path.extname(file).slice(1).toLowerCase();
const FONT = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,39}$/u;

// ── 压缩包（pptx、docx、xlsx）：只读用得到的几个小文件 ──
function unzip(bytes) {
  const end = bytes.lastIndexOf(Buffer.from([80, 75, 5, 6])), files = new Map();
  if (end < 0) return files;
  let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left > 0 && at + 46 <= end && bytes.readUInt32LE(at) === 0x02014b50; left -= 1) {
    const name = bytes.toString('utf8', at + 46, at + 46 + bytes.readUInt16LE(at + 28));
    files.set(name, {method: bytes.readUInt16LE(at + 10), packed: bytes.readUInt32LE(at + 20), size: bytes.readUInt32LE(at + 24), offset: bytes.readUInt32LE(at + 42)});
    at += 46 + bytes.readUInt16LE(at + 28) + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return files;
}
function part(bytes, files, name) {
  const entry = files.get(name);
  if (!entry || entry.size > MAX_PART) return '';
  const from = entry.offset + 30 + bytes.readUInt16LE(entry.offset + 26) + bytes.readUInt16LE(entry.offset + 28), raw = bytes.subarray(from, from + entry.packed);
  return (entry.method === 8 ? inflateRawSync(raw, {maxOutputLength: MAX_PART}) : raw).toString('utf8');
}

// ── 数一数，谁最多 ──
const add = (map, key, weight = 1) => { if (key) map.set(key, (map.get(key) || 0) + weight); };
const top = (map, count = 1) => [...map].sort((a, b) => b[1] - a[1]).slice(0, count).map(([key]) => key);
const hex = value => `#${value.toUpperCase()}`;
const rgb = value => [1, 3, 5].map(index => Number.parseInt(value.slice(index, index + 2), 16));
const gray = value => { const [r, g, b] = rgb(value); return Math.max(r, g, b) - Math.min(r, g, b) < 24; };
const far = (a, b) => rgb(a).reduce((sum, part, index) => sum + Math.abs(part - rgb(b)[index]), 0);
// 同一个颜色的深浅几档算一个，留出真正不一样的几个。
const distinct = (colors, count) => colors.reduce((kept, color) => kept.length < count && kept.every(other => far(other, color) > 60) ? [...kept, color] : kept, []);
const decode = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const ratio = (width, height) => {
  const value = width / height;
  const known = [[16 / 9, '16:9'], [4 / 3, '4:3'], [9 / 16, '9:16'], [3 / 4, '3:4'], [1, '1:1'], [1.414, 'A4 横'], [0.707, 'A4 竖']].find(([wanted]) => Math.abs(wanted - value) < 0.012);
  return known ? known[1] : value > 1 ? '横版' : '竖版';
};
const fact = (label, value) => value ? [`${label}：${value}`] : [];
const fontList = (map, count = 2) => top(map, 6).map(decode).filter(name => FONT.test(name)).slice(0, count).join('、');

function pptx(bytes) {
  const files = unzip(bytes), deck = part(bytes, files, 'ppt/presentation.xml'), theme = part(bytes, files, 'ppt/theme/theme1.xml');
  const [, width, height] = (/<p:sldSz[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(deck) || []).map(Number);
  const slides = [...files.keys()].filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => a.localeCompare(b, 'en', {numeric: true}));
  if (!width || !height || !slides.length) return null;
  const named = name => new RegExp(`<a:${name}>\\s*<a:s(?:rgb|ys)Clr[^>]*(?:lastClr|val)="([0-9A-Fa-f]{6})"`).exec(theme)?.[1];
  const scheme = {bg1: named('lt1') || 'FFFFFF', tx1: named('dk1') || '000000', bg2: named('lt2'), tx2: named('dk2'), ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`accent${n}`, named(`accent${n}`)]))};
  Object.assign(scheme, {lt1: scheme.bg1, dk1: scheme.tx1, lt2: scheme.bg2, dk2: scheme.tx2});
  const colorIn = xml => { const found = /<a:srgbClr val="([0-9A-Fa-f]{6})"|<a:schemeClr val="(\w+)"/.exec(xml || ''); const value = found?.[1] || scheme[found?.[2]]; return value ? hex(value) : ''; };
  const grounds = new Map(), fills = new Map(), inks = new Map(), fonts = new Map(), bodies = new Map(), titles = new Map(), lines = [];
  let characters = 0, pictures = 0, charts = 0;
  for (const name of slides.slice(0, MAX_SLIDES)) {
    const xml = part(bytes, files, name);
    let ground = colorIn(/<p:bg>[\s\S]*?<\/p:bg>/.exec(xml)?.[0]), biggest = 0;
    pictures += (xml.match(/<p:pic>/g) || []).length;
    charts += (xml.match(/<c:chart\b/g) || []).length;
    for (const [shape] of xml.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g)) {
      const look = /<p:spPr[^>]*[^/]>[\s\S]*?<\/p:spPr>|<p:spPr>[\s\S]*?<\/p:spPr>/.exec(shape)?.[0] || '', [, cx, cy] = (/<a:ext cx="(\d+)" cy="(\d+)"/.exec(look) || []).map(Number);
      const area = cx && cy ? cx * cy / (width * height) : 0, fill = colorIn(/^[\s\S]*?<a:solidFill>([\s\S]*?)<\/a:solidFill>/.exec(look.replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, ''))?.[1]);
      if (fill && area > 0.9) ground = fill; else if (fill) add(fills, fill, Math.max(area, 0.002));
      const title = /<p:ph[^>]*type="(?:title|ctrTitle)"/.test(shape);
      for (const [paragraph] of shape.matchAll(/<a:p>[\s\S]*?<\/a:p>/g)) {
        let line = '';
        for (const [run] of paragraph.matchAll(/<a:r>[\s\S]*?<\/a:r>/g)) {
          const text = decode(/<a:t>([\s\S]*?)<\/a:t>/.exec(run)?.[1] || ''), size = Number(/<a:rPr[^>]*\bsz="(\d+)"/.exec(run)?.[1] || 0) / 100;
          line += text;
          const weight = [...text].length;
          add(inks, colorIn(/<a:rPr[\s\S]*?<a:solidFill>([\s\S]*?)<\/a:solidFill>/.exec(run)?.[1]), weight);
          for (const [, face] of run.matchAll(/<a:(?:latin|ea)[^>]*typeface="([^"+][^"]*)"/g)) add(fonts, face, weight);
          if (size) { add(bodies, size, weight); if (title) add(titles, size, weight); biggest = Math.max(biggest, size); }
        }
        if (line.trim()) { lines.push(line.trim()); characters += [...line.trim()].length; }
      }
    }
    add(grounds, ground || hex(scheme.bg1));
    if (biggest) add(titles, biggest, 1);
  }
  for (const face of [/<a:majorFont>[\s\S]*?<a:ea typeface="([^"]+)"/, /<a:minorFont>[\s\S]*?<a:ea typeface="([^"]+)"/, /<a:majorFont>[\s\S]*?<a:latin typeface="([^"]+)"/]) if (!fonts.size) add(fonts, face.exec(theme)?.[1]);
  const shown = Math.min(slides.length, MAX_SLIDES), ground = top(grounds)[0], body = top(bodies)[0], title = top(titles)[0];
  return {lines, look: [
    `尺寸：${ratio(width, height)}，${slides.length} 页`, `底色：${ground}`,
    ...fact('主要颜色', distinct([...top(fills, 12), ...top(inks, 6).filter(color => !gray(color))].filter(color => far(color, ground) > 60), 3).join('、')),
    ...fact('文字颜色', top(inks)[0]), ...fact('字体', fontList(fonts)),
    ...fact('字号', [title && title !== body && `标题 ${title}pt`, body && `正文 ${body}pt`].filter(Boolean).join('，')),
    `每页：平均 ${Math.round(characters / shown)} 字${pictures ? `，图 ${pictures} 张` : ''}${charts ? `，图表 ${charts} 个` : ''}`,
  ]};
}

function docx(bytes) {
  const files = unzip(bytes), body = part(bytes, files, 'word/document.xml'), styles = part(bytes, files, 'word/styles.xml');
  if (!body) return null;
  const fonts = new Map(), sizes = new Map(), colors = new Map(), lines = [];
  const styleOf = id => new RegExp(`<w:style [^>]*w:styleId="${id}"[\\s\\S]*?</w:style>`).exec(styles)?.[0] || '';
  // 正文样式写了的先算，没写才看全文默认。
  const plain = [styleOf('Normal') || styleOf('a'), /<w:docDefaults>[\s\S]*?<\/w:docDefaults>/.exec(styles)?.[0] || ''], usual = read => read(plain[0]) || read(plain[1]);
  const faceOf = xml => /w:eastAsia="([^"]+)"/.exec(/<w:rFonts[^>]*>/.exec(xml)?.[0] || '')?.[1] || /w:ascii="([^"]+)"/.exec(/<w:rFonts[^>]*>/.exec(xml)?.[0] || '')?.[1] || '';
  const sizeOf = xml => Number(/<w:sz w:val="(\d+)"/.exec(xml)?.[1] || 0) / 2, colorOf = xml => { const value = /<w:color w:val="([0-9A-Fa-f]{6})"/.exec(xml)?.[1]; return value ? hex(value) : ''; };
  let headings = 0, headingLook = '';
  for (const [paragraph] of body.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(paragraph)?.[1] || '', heading = /^(?:Heading|标题)?\s*[1-3]$|^Title$/i.test(style);
    let line = '';
    for (const [run] of paragraph.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)) {
      const text = decode([...run.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map(match => match[1]).join('')), weight = [...text].length, own = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(run)?.[0] || '';
      line += text;
      if (!weight) continue;
      if (!heading) { add(fonts, faceOf(own) || usual(faceOf), weight); add(sizes, sizeOf(own) || usual(sizeOf), weight); }
      const color = colorOf(own) || (heading ? colorOf(styleOf(style)) : '');
      if (color && !gray(color)) add(colors, color, weight);
      if (heading && !headingLook) headingLook = [faceOf(own) || faceOf(styleOf(style)), sizeOf(own) || sizeOf(styleOf(style)) ? `${sizeOf(own) || sizeOf(styleOf(style))}pt` : ''].filter(name => name && FONT.test(name)).join(' ');
    }
    if (line.trim()) { lines.push(line.trim()); if (heading) headings += 1; }
  }
  const page = /<w:pgSz[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/.exec(body), margin = /<w:pgMar[^>]*>/.exec(body)?.[0] || '', mm = side => Math.round(Number(new RegExp(`w:${side}="(\\d+)"`).exec(margin)?.[1] || 0) / 56.7);
  const spacing = Number(/<w:spacing[^>]*w:line="(\d+)"/.exec(body)?.[1] || /<w:spacing[^>]*w:line="(\d+)"/.exec(plain.join(''))?.[1] || 0) / 240, size = top(sizes)[0];
  return {lines, look: [
    ...fact('纸张', page && `${ratio(Number(page[1]), Number(page[2]))}${margin ? `，页边距上 ${mm('top')} 下 ${mm('bottom')} 左 ${mm('left')} 右 ${mm('right')} 毫米` : ''}`),
    ...fact('正文', [fontList(fonts, 1), size && `${size}pt`, spacing >= 1 && spacing < 4 && `${Math.round(spacing * 100) / 100} 倍行距`].filter(Boolean).join('，')),
    ...fact('标题', headingLook), ...fact('颜色', distinct(top(colors, 6), 2).join('、')),
    `结构：${lines.length} 段${headings ? `，${headings} 个标题` : ''}${/<w:tbl>/.test(body) ? `，${(body.match(/<w:tbl>/g) || []).length} 张表` : ''}`,
  ]};
}

function xlsx(bytes) {
  const files = unzip(bytes), styles = part(bytes, files, 'xl/styles.xml'), sheet = part(bytes, files, 'xl/worksheets/sheet1.xml');
  if (!styles || !sheet) return null;
  const fonts = new Map(), fills = new Map();
  for (const [, face] of styles.matchAll(/<(?:name|rFont) val="([^"]+)"/g)) add(fonts, face);
  for (const [, color] of (/<fills[\s\S]*?<\/fills>/.exec(styles)?.[0] || '').matchAll(/<fgColor rgb="(?:[0-9A-Fa-f]{2})?([0-9A-Fa-f]{6})"/g)) add(fills, hex(color));
  const size = Number(/<sz val="([\d.]+)"/.exec(styles)?.[1] || 0);
  return {lines: [], look: [...fact('字体', [fontList(fonts, 1), size && `${size}pt`].filter(Boolean).join('，')), ...fact('底色', distinct(top(fills, 6), 3).join('、')),
    ...fact('表头', /<pane[^>]*state="frozen"/.test(sheet) ? '冻结' : ''), ...fact('筛选', /<autoFilter\b/.test(sheet) ? '开着' : '')]};
}

const CSS_COLOR = /#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi;
function colorsIn(text) {
  const found = new Map();
  for (const [, code, r, g, b] of text.matchAll(CSS_COLOR)) add(found, code ? hex(code.length === 3 ? [...code].map(part => part + part).join('') : code) : hex([r, g, b].map(value => Math.min(255, Number(value)).toString(16).padStart(2, '0')).join('')));
  return found;
}
function markup(source) {
  const css = [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(match => match[1]).join('\n'), inline = [...source.matchAll(/\b(?:style|fill|stroke|stop-color)="([^"]*)"/gi)].map(match => match[1]).join(';\n'), all = `${css}\n${inline}`;
  const vars = Object.fromEntries([...css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map(match => [match[1], match[2].trim()])), real = value => String(value || '').replace(/var\((--[\w-]+)[^)]*\)/g, (_, name) => vars[name] || '');
  const rule = (selector, property) => real(new RegExp(`(?:^|[},\\s])${selector}\\s*(?:,[^{]*)?\\{[^}]*?\\b${property}\\s*:\\s*([^;}]+)`, 'i').exec(css)?.[1]), one = value => top(colorsIn(value))[0] || '';
  const ground = one(rule('body', 'background(?:-color)?')) || one(rule('html', 'background(?:-color)?')) || one(rule(':root', 'background(?:-color)?')), ink = one(rule('body', 'color'));
  const fonts = new Map();
  for (const [, family] of all.matchAll(/font-family\s*[:=]\s*"?([^;}"]+)/gi)) add(fonts, real(family).split(',').map(name => name.trim().replace(/^['"]|['"]$/g, '')).find(name => name && !/^(?:inherit|sans-serif|serif|monospace|system-ui|-apple-system|ui-|BlinkMac)/i.test(name)));
  const radius = new Map();
  for (const [, value] of css.matchAll(/border-radius\s*:\s*(\d+)px/gi)) add(radius, Number(value));
  const colors = top(colorsIn(real(all)), 16), box = /viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"/.exec(source), width = Number(/max-width\s*:\s*(\d{3,4})px/.exec(css)?.[1] || 0);
  const text = source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<\/(?:p|h[1-6]|li|div|section|td|button|a|text)>|<br\s*\/?>/gi, '\n').replace(/<[^>]{0,4096}>/g, ' ');
  return {lines: decode(text).split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean), look: [
    ...fact('尺寸', box ? `${Math.round(box[1])}×${Math.round(box[2])}，${ratio(Number(box[1]), Number(box[2]))}` : width ? `内容最宽 ${width}px` : ''),
    ...fact('底色', ground), ...fact('主要颜色', distinct(colors.filter(color => !gray(color) && (!ground || far(color, ground) > 60)), 3).join('、')), ...fact('文字颜色', ink || (ground ? '' : colors.find(gray))),
    ...fact('字体', fontList(fonts)), ...fact('大标题', rule('h1', 'font-size').slice(0, 40)), ...(radius.size ? [`圆角：${top(radius)[0]}px`] : css ? ['圆角：没有'] : []),
  ]};
}

// PNG 自己解：缩着看，数出占得最多的几个颜色。别的图片格式只有尺寸。
function png(bytes) {
  if (bytes.length < 33 || bytes.readUInt32BE(0) !== 0x89504e47) return null;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20), depth = bytes[24], type = bytes[25], channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[type], size = `尺寸：${width}×${height}，${ratio(width, height)}`;
  if (!width || !height || depth !== 8 || !channels || bytes[28] || width * height > MAX_PIXELS) return {lines: [], look: [size]};
  const data = [];
  let palette = null;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at), name = bytes.toString('latin1', at + 4, at + 8), body = bytes.subarray(at + 8, at + 8 + length);
    if (name === 'IDAT') data.push(body); else if (name === 'PLTE') palette = body; else if (name === 'IEND') break;
    at += 12 + length;
  }
  const stride = width * channels, raw = inflateSync(Buffer.concat(data), {maxOutputLength: (stride + 1) * height}), found = new Map(), step = Math.max(1, Math.floor(Math.sqrt(width * height / 20_000)));
  let before = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)], row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? row[x - channels] : 0, b = before[x], c = x >= channels ? before[x - channels] : 0;
      if (filter === 1) row[x] += a; else if (filter === 2) row[x] += b; else if (filter === 3) row[x] += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); row[x] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    }
    if (y % step === 0) for (let x = 0; x < width; x += step) {
      const at = x * channels, pixel = type === 3 ? palette?.subarray(row[at] * 3, row[at] * 3 + 3) : type === 0 || type === 4 ? [row[at], row[at], row[at]] : row.subarray(at, at + 3);
      if (pixel?.length === 3) add(found, hex([...pixel].map(value => Math.min(255, Math.round(value / 12) * 12).toString(16).padStart(2, '0')).join('')));
    }
    before = row;
  }
  const colors = distinct(top(found, 60), 4);
  return {lines: [], look: [size, ...fact('底色', colors[0]), ...fact('主要颜色', colors.slice(1).join('、'))]};
}

/** 一段文字（文案、邮件、讲稿）写成什么样。只数长短和写法，不带原文。 */
export function proseLook(text) {
  const body = String(text || '').trim(), rows = body.split(/\n+/).map(row => row.trim()).filter(Boolean), count = [...body.replace(/\s/g, '')].length;
  if (count < 40) return [];
  const emoji = (body.match(/\p{Extended_Pictographic}/gu) || []).length, tags = (body.match(/#[^\s#]{1,20}/g) || []).length, bullets = rows.filter(row => /^(?:[-*•·]|\d+[.、)）])\s*/.test(row)).length, first = [...rows[0].replace(/^#+\s*/, '')].length;
  return [`长短：${count} 字，${rows.length} 段，一段平均 ${Math.round(count / rows.length)} 字`, `第一行：${first} 字${/[?？]/.test(rows[0]) ? '，用问句开头' : /^\d|[\d一二三四五六七八九十]+[个条点步]/.test(rows[0]) ? '，带数字' : ''}`,
    `写法：${bullets * 2 > rows.length ? '分点列' : '成段写'}，${emoji ? `表情 ${emoji} 个` : '不用表情'}${tags ? `，标签 ${tags} 个` : ''}${/[!！]/.test(body) ? '' : '，不用感叹号'}`];
}

const READERS = {pptx, docx, xlsx, png, html: bytes => markup(bytes.toString('utf8')), svg: bytes => markup(bytes.toString('utf8'))};
READERS.htm = READERS.html;
for (const ext of ['md', 'markdown', 'txt']) READERS[ext] = bytes => { const text = bytes.toString('utf8'); return {lines: text.split('\n').map(line => line.trim()).filter(Boolean), look: proseLook(text)}; };
export const readable = file => Object.hasOwn(READERS, extOf(file));

/** {look: 几行特点, lines: 正文每一行（只在本机比对用）}；读不了返回 null。 */
export function inspectLook(file, ext = extOf(file)) {
  try {
    if (!Object.hasOwn(READERS, ext) || fs.statSync(file).size > MAX_BYTES) return null;
    const found = READERS[ext](fs.readFileSync(file));
    return found && {...found, look: found.look.filter(Boolean)};
  } catch { return null; }
}

const clip = (text, limit = 48) => { const chars = [...text]; return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : text; };
/** 前后两版差在哪：先说样子，再挑几行改过的字。没看出差别返回空。 */
export function describeChange(from, to, ext = extOf(to)) {
  const before = inspectLook(from, ext), after = inspectLook(to, ext);
  if (!before || !after) return [];
  const split = look => new Map(look.map(line => [line.slice(0, line.indexOf('：')), line.slice(line.indexOf('：') + 1)])), old = split(before.look), now = split(after.look), out = [];
  for (const [label, value] of now) if (old.has(label) && old.get(label) !== value && !['每页', '结构', '长短'].includes(label)) out.push(`${label} ${old.get(label)} → ${value}`);
  const had = new Set(before.lines), has = new Set(after.lines), gone = before.lines.filter(line => !has.has(line)), fresh = after.lines.filter(line => !had.has(line));
  for (let index = 0; index < Math.min(4, Math.max(gone.length, fresh.length)); index += 1) out.push(gone[index] && fresh[index] ? `「${clip(gone[index])}」→「${clip(fresh[index])}」` : gone[index] ? `删了「${clip(gone[index])}」` : `加了「${clip(fresh[index])}」`);
  return out.slice(0, 8);
}
