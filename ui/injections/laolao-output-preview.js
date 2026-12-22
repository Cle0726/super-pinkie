// One read-only document renderer for chat deliveries and versioned works.
// It receives bytes, never a file path or an untrusted remote URL.
(() => {
  'use strict';
  const hostApi = window.Pinkie ||= {};
  const node = (tag, text) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const decode = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const utf8 = bytes => new TextDecoder().decode(bytes);
  const invalid = () => new Error('无法读取这份文档，请用默认应用打开。');

  // Only read requested XML parts. Never unpack paths, dereference external
  // links, evaluate spreadsheets or run macros. Bound both declared and actual output.
  function parts(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = i => view.getUint16(i, true), u32 = i => view.getUint32(i, true);
    const files = new Map();
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50) end--;
    if (end < 0 || u32(end) !== 0x06054b50 || u16(end + 10) > 4096) throw invalid();
    let i = u32(end + 16);
    for (let n = 0; n < u16(end + 10); n++) {
      if (i + 46 > end || u32(i) !== 0x02014b50) throw invalid();
      const name = utf8(bytes.subarray(i + 46, i + 46 + u16(i + 28)));
      if (files.has(name)) throw invalid();
      files.set(name, i);
      i += 46 + u16(i + 28) + u16(i + 30) + u16(i + 32);
    }
    async function read(name, limit = 8 * 1024 * 1024) {
      const i = files.get(name);
      if (i === undefined) throw invalid();
      const offset = u32(i + 42), size = u32(i + 24), compressed = u32(i + 20);
      if (size > limit || u32(offset) !== 0x04034b50 || (u16(i + 8) & 1)) throw invalid();
      const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
      if (start + compressed > i) throw invalid();
      const raw = bytes.subarray(start, start + compressed);
      if (u16(i + 10) === 0 && size === raw.length) return raw;
      if (u16(i + 10) !== 8) throw invalid();
      const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const output = new Uint8Array(size);
      let at = 0;
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          if (value.length > size - at) throw invalid();
          output.set(value, at);
          at += value.length;
        }
      } finally { await reader.cancel().catch(() => {}); }
      if (at !== size) throw invalid();
      return output;
    }
    async function xml(name) {
      const source = utf8(await read(name));
      if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw invalid();
      const doc = new DOMParser().parseFromString(source, 'application/xml');
      if (doc.querySelector('parsererror')) throw invalid();
      return doc;
    }
    return {xml, read, has: name => files.has(name)};
  }

  const tags = (doc, name) => doc.getElementsByTagNameNS('*', name);
  const runs = block => Array.from(tags(block, 't'), n => n.textContent).join('');
  const control = (text, fn) => {
    const button = node('button', text);
    button.type = 'button';
    button.addEventListener('click', fn);
    return button;
  };
  const maxRows = 2000, maxColumns = 80;
  function grid(host, rows, truncated = false) {
    if (!rows.length) { host.append(node('p', '空表格')); return; }
    const table = node('table'), frame = node('div'), pager = node('div');
    frame.className = 'pinkie-doc-scroll';
    pager.className = 'pinkie-doc-actions';
    frame.append(table);
    const width = Math.max(1, ...rows.map(row => row.length));
    let start = 0;
    const previous = control('上一页', () => { start -= 50; show(); });
    const next = control('下一页', () => { start += 50; show(); });
    const status = node('span');
    function show() {
      table.replaceChildren();
      const header = table.insertRow();
      header.append(node('th', '#'));
      for (let c = 0; c < width; c++) {
        const high = Math.floor(c / 26);
        header.append(node('th', (high ? String.fromCharCode(64 + high) : '') + String.fromCharCode(65 + c % 26)));
      }
      const end = Math.min(start + 50, rows.length);
      for (let i = start; i < end; i++) {
        const tr = table.insertRow();
        tr.append(node('th', rows[i].number || i + 1));
        for (let j = 0; j < width; j++) tr.insertCell().textContent = rows[i][j] ?? '';
      }
      status.textContent = (start + 1) + '–' + end + ' / ' + rows.length + ' 行';
      previous.disabled = start === 0;
      next.disabled = end >= rows.length;
      frame.scrollTop = frame.scrollLeft = 0;
    }
    if (rows.length > 50) pager.append(previous, next);
    pager.append(status);
    if (truncated) pager.append(node('small', '仅显示部分数据'));
    host.append(pager, frame);
    show();
  }

  function delimited(host, source, delimiter, limit = maxRows) {
    if (source.length > 4 * 1024 * 1024) throw invalid();
    const rows = [];
    let quoted = false, value = '', row = [], truncated = false;
    function field() {
      if (row.length < maxColumns) row.push(value);
      else truncated = true;
      value = '';
    }
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (quoted && c === '"' && source[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"' && (quoted || !value)) quoted = !quoted;
      else if (!quoted && c === delimiter) field();
      else if (!quoted && (c === '\r' || c === '\n')) {
        if (c === '\r' && source[i + 1] === '\n') i++;
        field();
        rows.push(row);
        row = [];
        if (rows.length >= limit) { truncated ||= i < source.length - 1; break; }
      } else value += c;
    }
    if (row.length || value) { field(); rows.push(row); }
    if (!host) return rows;
    grid(host, rows, truncated);
  }

  function sheet(host, doc, strings, limit = maxRows) {
    const rows = [];
    let truncated = false, remaining = 2000000;
    for (const line of tags(doc, 'row')) {
      if (rows.length >= limit || remaining <= 0) { truncated = true; break; }
      const values = [];
      values.number = line.getAttribute('r');
      for (const cell of line.children) {
        if (cell.localName !== 'c') continue;
        const letters = /^([A-Z]{1,3})\d+$/.exec(cell.getAttribute('r'))?.[1];
        const col = letters ? [...letters].reduce((v, c) => v * 26 + c.charCodeAt(0) - 64, 0) - 1 : values.length;
        if (col >= maxColumns) { truncated = true; continue; }
        const type = cell.getAttribute('t');
        const raw = tags(cell, 'v')[0]?.textContent;
        let text = raw ?? '';
        if (type === 's') text = strings[Number(raw)] ?? '';
        if (type === 'inlineStr') text = runs(cell);
        if (type === 'b') text = raw === '1' ? 'TRUE' : 'FALSE';
        if (raw == null && tags(cell, 'f').length) text = '=' + tags(cell, 'f')[0].textContent;
        if (text.length > Math.min(32768, remaining)) truncated = true;
        values[col] = text.slice(0, Math.min(32768, remaining));
        remaining -= values[col].length;
        if (!remaining) break;
      }
      rows.push(values);
    }
    if (!host) return rows;
    grid(host, rows, truncated);
  }

  // Use the package's order and titles, never assume that slide1 or sheet1 is first.
  async function officeBook(bytes, slides) {
    const zip = parts(bytes);
    const folder = slides ? 'ppt/' : 'xl/';
    const main = slides ? 'presentation.xml' : 'workbook.xml';
    const doc = await zip.xml(folder + main);
    const rels = await zip.xml(folder + '_rels/' + main + '.rels');
    const targets = new Map();
    for (const rel of tags(rels, 'Relationship')) {
      if (rel.getAttribute('TargetMode') === 'External') continue;
      const target = rel.getAttribute('Target') || '';
      const part = target.startsWith('/') ? target.slice(1) : folder + target;
      if (/^(xl\/worksheets|ppt\/slides)\/[^/]+\.xml$/.test(part) && zip.has(part)) targets.set(rel.getAttribute('Id'), part);
    }
    const pages = [];
    for (const item of tags(doc, slides ? 'sldId' : 'sheet')) {
      if (['hidden','veryHidden'].includes(item.getAttribute('state'))) continue;
      const rel = [...item.attributes].find(a => a.localName === 'id' && a.prefix);
      const file = targets.get(rel?.value);
      if (file && file.startsWith(folder)) pages.push({file, label:item.getAttribute('name') || '第 ' + (pages.length + 1) + ' 页'});
      if (pages.length >= 1000) break;
    }
    if (!pages.length) throw invalid();
    const strings = [];
    if (!slides && zip.has('xl/sharedStrings.xml')) {
      const shared = await zip.xml('xl/sharedStrings.xml');
      for (const si of tags(shared, 'si')) strings.push(runs(si));
    }
    return {zip, doc, pages, strings};
  }

  async function office(host, bytes, slides, signal) {
    const book = await officeBook(bytes, slides);
    const {zip, pages, strings} = book;
    const bar = node('div'), select = node('select'), view = node('section');
    bar.className = 'pinkie-doc-actions';
    select.setAttribute('aria-label', slides ? '选择幻灯片' : '选择工作表');
    pages.forEach(p => select.append(node('option', p.label)));
    const prev = control('上一' + (slides ? '页' : '张'), () => change(select.selectedIndex - 1));
    const next = control('下一' + (slides ? '页' : '张'), () => change(select.selectedIndex + 1));
    bar.append(prev, select, next, node('small', slides ? '幻灯片预览' : '工作表数据预览'));
    host.append(bar, view);
    let revision = 0;
    async function change(index) {
      const turn = ++revision;
      select.selectedIndex = index;
      prev.disabled = !index;
      next.disabled = index === pages.length - 1;
      view.replaceChildren(node('p','正在读取…'));
      try {
        const part = await zip.xml(pages[index].file);
        if (turn !== revision || signal?.aborted) return;
        view.replaceChildren();
        if (!slides) return sheet(view, part, strings);
        const face = node('span');
        face.className = 'pinkie-cover-page';
        face.dataset.format = 'pptx';
        await slideCover(face, book, part, index).catch(() => {});
        if (turn !== revision || signal?.aborted) return;
        const visual = face.classList.contains('is-positioned') || face.querySelector('img');
        const copy = visual ? node('details') : view;
        view.className = visual ? 'pinkie-doc-slide has-layout' : 'pinkie-doc-slide';
        if (visual) view.append(face);
        for (const p of tags(part, 'p')) {
          const text = runs(p);
          if (text.trim()) copy.append(node(copy.childElementCount ? 'p' : 'h2', text));
          if (copy.childElementCount >= 500) { copy.append(node('small','仅显示前 500 段')); break; }
        }
        if (visual && copy.childElementCount) {
          copy.prepend(node('summary','查看本页文字'));
          view.append(copy);
        }
        if (!view.childElementCount) view.append(node('p', '本页没有可预览的文字，请用演示软件查看图片或图表。'));
      } catch {
        if (turn === revision && !signal?.aborted) view.replaceChildren(node('p','本页读取失败，请用默认应用查看。'));
      }
    }
    select.addEventListener('change', () => change(select.selectedIndex));
    await change(0);
  }

  async function word(root, bytes) {
    const doc = await parts(bytes).xml('word/document.xml');
    const body = doc.getElementsByTagNameNS('*', 'body')[0];
    if (!body || doc.querySelector('parsererror')) throw invalid();
    const text = block => Array.from(block.getElementsByTagNameNS('*', 't'), t => t.textContent).join('');
    const children = (parent, tag) => Array.from(parent.children).filter(child => child.localName === tag);
    for (const block of body.children) {
      if (block.localName === 'p') {
        const style = block.getElementsByTagNameNS('*', 'pStyle')[0]?.getAttribute('w:val');
        const heading = /^(?:Heading|标题)\s*([123])$/i.exec(style);
        root.append(node(heading ? 'h' + heading[1] : 'p', text(block)));
      } else if (block.localName === 'tbl') {
        const table = node('table');
        for (const row of children(block, 'tr')) {
          const tr = table.insertRow();
          for (const cell of children(row, 'tc')) tr.insertCell().textContent = text(cell);
        }
        root.append(table);
      }
    }
    if (!root.textContent.trim()) throw invalid();
  }

  async function openPdf(bytes, signal) {
    const asset = p => window.__pinkieAsset ? window.__pinkieAsset(p) : p;
    await import(asset('/laolao-vendor-pdf-compat.js'));
    const api = await import(asset('/laolao-vendor-pdf.mjs'));
    if (signal.aborted) return;
    api.GlobalWorkerOptions.workerSrc = asset('/laolao-vendor-pdf-worker.mjs');
    const task = api.getDocument({data:bytes, isEvalSupported:false, cMapPacked:true,
      cMapUrl:'/laolao-vendor-pdf-cmaps/', standardFontDataUrl:'/laolao-vendor-pdf-standard-fonts/',
      wasmUrl:'/laolao-vendor-pdf-wasm/', maxImageSize:24000000});
    signal.addEventListener('abort', () => { void task.destroy().catch(() => {}); }, {once:true});
    return task.promise;
  }

  async function pdf(root, bytes, title, signal) {
    const doc = await openPdf(bytes, signal);
    if (signal.aborted) return;
    const bar = node('div'), prev = node('button','上一页'), next = node('button','下一页'), label = node('span');
    bar.className = 'pinkie-doc-pages';
    prev.type = next.type = 'button';
    label.setAttribute('aria-live','polite');
    bar.append(prev, label, next);
    const canvas = node('canvas');
    root.append(bar,canvas);
    let page = 1;
    async function show(number) {
      prev.disabled = next.disabled = true;
      label.textContent = '正在打开…';
      try {
        const sheet = await doc.getPage(number);
        if (signal.aborted) return;
        const box = sheet.getViewport({scale:1});
        const viewport = sheet.getViewport({scale:Math.min(2, 2600 / Math.max(box.width, box.height))});
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await sheet.render({canvasContext:canvas.getContext('2d'), viewport}).promise;
        sheet.cleanup();
        page = number;
        label.textContent = page + ' / ' + doc.numPages;
        canvas.setAttribute('aria-label', title + ' 第 ' + page + ' 页');
        root.scrollTop = 0;
      } catch {
        if (!signal.aborted) label.textContent = '本页暂时无法预览';
      } finally {
        prev.disabled = page <= 1;
        next.disabled = page >= doc.numPages;
      }
    }
    prev.onclick = () => show(page - 1);
    next.onclick = () => show(page + 1);
    await show(1);
  }

  async function render(host, ext, preview, title, signal) {
    const root = node('article');
    root.className = 'pinkie-doc-preview';
    root.setAttribute('aria-label', title);
    host.replaceChildren(root);
    if (media.has(ext)) {
      const player = node(['mp3','m4a','wav'].includes(ext) ? 'audio' : 'video');
      player.controls = true;
      player.preload = 'metadata';
      player.playsInline = true;
      player.setAttribute('aria-label', title);
      player.addEventListener('error', () => {
        if (!signal?.aborted) root.append(node('p','当前环境无法解码这份媒体，请用默认应用打开。'));
      }, {once:true});
      player.src = 'data:' + preview.mime + ';base64,' + preview.data;
      signal?.addEventListener('abort', () => { player.pause(); player.removeAttribute('src'); player.load(); }, {once:true});
      root.append(player);
      return;
    }
    const bytes = preview.encoding === 'base64' ? decode(preview.data) : null;
    if (ext === 'pdf') return pdf(root, bytes, title, signal);
    if (ext === 'docx') return word(root, bytes);
    if (ext === 'xlsx' || ext === 'pptx') return office(root, bytes, ext === 'pptx', signal);
    const source = bytes ? utf8(bytes) : preview.data;
    if (ext === 'csv' || ext === 'tsv') return delimited(root, source.replace(/^\uFEFF/, ''), ext === 'csv' ? ',' : '\t');
    if (ext !== 'md' && ext !== 'markdown') {
      // Keep large IDs, indentation and duplicate JSON fields exactly as written.
      if (source.length > 1000000) root.append(node('small', '仅显示前 100 万个字符'));
      root.append(node('pre', source.slice(0, 1000000)));
      return;
    }
    const markdown = window.PinkieSessionTools?.markdownToHtml;
    if (!markdown) { root.append(node('pre', source)); return; }
    // Parse in an inert template. Never fetch trackers embedded in documents.
    const template = node('template');
    template.innerHTML = markdown(source);
    for (const image of template.content.querySelectorAll('img')) {
      if (!/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(image.getAttribute('src'))) image.replaceWith(image.alt || '图片');
    }
    root.append(template.content);
  }
  const previewCache = new Map();
  async function readPreview(read, id, v, signal) {
    const cacheKey = id + '@' + (v || 'latest');
    let entry = previewCache.get(cacheKey);
    if (!entry || entry.expires < Date.now()) {
      // A rapid previous/next sequence shares the first read. Cache small
      // results only; stale errors expire so a reconnect can recover.
      entry = {expires:Infinity, pending:read(v ? {v} : {}).catch(error => ({ok:false,error:error.message}))};
      if (v) previewCache.set(cacheKey, entry);
      if (previewCache.size > 48) previewCache.delete(previewCache.keys().next().value);
    }
    try {
      const first = await entry.pending;
      if (!first.ok && entry.expires === Infinity) entry.expires = Date.now() + 3000;
      if (first.next || first.size > 256 * 1024) previewCache.delete(cacheKey);
      if (!first.next) return first;
      // The service splits on a multiple of 3 bytes (no intermediate base64 padding).
      const chunks = [first.data];
      let offset = first.next;
      while (offset) {
        signal?.throwIfAborted();
        const part = await read({v:first.v, offset});
        if (part.v !== first.v || part.size !== first.size || !part.data || (part.next && part.next <= offset)) throw new Error('文件已变化，请重新打开');
        chunks.push(part.data);
        offset = part.next;
      }
      return {...first, data:chunks.join('')};
    } catch (error) { return {ok:false,error:error.message}; }
  }

  // Chat covers are inert, bounded excerpts of the recorded version. Never resolve
  // arbitrary paths from messages, execute markup or trust a stale Office thumbnail.
  async function pdfCover(face, bytes, signal) {
    const doc = await openPdf(bytes, signal);
    if (signal.aborted) throw invalid();
    const page = await doc.getPage(1);
    const box = page.getViewport({scale:1});
    const scale = Math.min(1080 / box.width, 1800 / box.height);
    if (!(scale > 0 && Number.isFinite(scale))) throw invalid();
    const viewport = page.getViewport({scale});
    const canvas = node('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const task = page.render({canvasContext:canvas.getContext('2d'), viewport});
    try { await task.promise; } finally { page.cleanup(); }
    face.append(canvas);
    if (box.width / box.height < 1.4) face.classList.add('is-portrait');
    else face.style.aspectRatio = String(Math.min(2.5, box.width / box.height));
    return doc.numPages + ' 页';
  }

  function coverGrid(face, rows) {
    const width = Math.min(6, Math.max(0, ...rows.map(row => row.length)));
    if (!width) throw invalid();
    const grid = node('span');
    grid.className = 'pinkie-cover-grid';
    grid.style.gridTemplateColumns = 'repeat(' + width + ', minmax(0,1fr))';
    for (const [i,row] of rows.slice(0,7).entries()) {
      for (let col = 0; col < width; col++) {
        grid.append(node(i ? 'span' : 'b', (row[col] || '').slice(0,100)));
      }
    }
    face.append(grid);
  }

  // Only local raster images referenced by the first page/slide are eligible.
  // Check dimensions before decoding an untrusted image, including small ZIPs.
  function rasterSize(data) {
    const view = new DataView(data.buffer, data.byteOffset, data.length);
    if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a)
      return [view.getUint32(16), view.getUint32(20), 'png'];
    if (view.getUint16(0) !== 0xffd8) throw invalid();
    for (let i = 2; i + 9 < data.length && data[i] === 0xff;) {
      const tag = data[i+1], size = view.getUint16(i+2);
      if (size < 2 || tag === 0xda) break;
      if ([0xc0,0xc1,0xc2].includes(tag)) return [view.getUint16(i+7), view.getUint16(i+5), 'jpeg'];
      i += size + 2;
    }
    throw invalid();
  }

  async function coverImage(zip, file, block) {
    const blip = tags(block,'blip')[0];
    const id = blip && [...blip.attributes].find(a => a.localName === 'embed')?.value;
    if (!id) return;
    const relFile = file.replace(/([^/]+)$/, '_rels/$1.rels');
    if (!zip.has(relFile)) return;
    const rels = await zip.xml(relFile);
    const rel = [...tags(rels,'Relationship')].find(el => el.getAttribute('Id') === id);
    if (!rel || rel.getAttribute('TargetMode') === 'External') return;
    const path = (rel.getAttribute('Target') || '').replace(/^(?:\.\.\/|\/(?:ppt|word)\/)/,'');
    if (!/^media\/[\w .-]+\.(?:png|jpe?g)$/i.test(path)) return;
    const data = await zip.read(file.split('/')[0] + '/' + path, 4 * 1024 * 1024);
    const [w,h,type] = rasterSize(data);
    if (!w || !h || w * h > 12000000 || Math.max(w,h) > 12000) return;
    const img = node('img');
    img.alt = '';
    const url = URL.createObjectURL(new Blob([data], {type:'image/' + type}));
    try {
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  }

  async function wordCover(face, bytes) {
    const zip = parts(bytes), file = 'word/document.xml';
    const body = tags(await zip.xml(file), 'body')[0];
    if (!body) throw invalid();
    let imageTried = false, blocks = 0;
    for (const block of body.children) {
      if (++blocks > 60 || face.childElementCount >= 9) break;
      if (face.childElementCount && tags(block,'pageBreakBefore').length) break;
      if (block.localName === 'tbl') {
        const rows = Array.from(tags(block,'tr')).slice(0,5).map(row =>
          Array.from(tags(row,'tc')).slice(0,6).map(runs));
        if (rows.length && rows[0].length) coverGrid(face, rows);
      } else if (block.localName === 'p') {
        let text = '', end = false;
        for (const part of block.querySelectorAll('t, br, lastRenderedPageBreak')) {
          if (part.localName === 'lastRenderedPageBreak' || part.getAttribute('w:type') === 'page') { end = true; break; }
          if (text.length < 360) text += part.textContent.slice(0,360);
        }
        if (!imageTried && !end && tags(block,'blip').length) {
          imageTried = true;
          const img = await coverImage(zip, file, block).catch(() => null);
          if (img) face.append(img);
        }
        const style = tags(block,'pStyle')[0]?.getAttribute('w:val') || '';
        if (text.trim()) face.append(node(/^(title|heading|标题)/i.test(style) ? 'b' : 'span', text.trim()));
        if (end) break;
      }
    }
    if (!face.childElementCount) throw invalid();
    // app.xml often contains the template's page count, not the edited document's.
    return '正文预览';
  }

  // Preserve explicit slide geometry when available. Theme placeholders with
  // inherited positions use the readable title/subtitle fallback below.
  function positionSlide(face, book, slide, image, color) {
    const size = tags(book.doc, 'sldSz')[0];
    const width = Number(size?.getAttribute('cx')), height = Number(size?.getAttribute('cy'));
    if (!(width > 0 && height > 0 && width/height >= 1 && width/height <= 3)) return false;
    face.style.aspectRatio = String(width/height);
    const tree = tags(slide,'spTree')[0];
    if (!tree || tree.childElementCount > 60) return false;
    const layers = document.createDocumentFragment();
    let rendered = false;
    for (const shape of tree.children) {
      const pic = shape.localName === 'pic';
      if (!pic && shape.localName !== 'sp') continue;
      const props = tags(shape,'spPr')[0];
      const xfrm = props && tags(props,'xfrm')[0];
      if (!xfrm) return false;
      const off = tags(xfrm,'off')[0], ext = tags(xfrm,'ext')[0];
      if (!off || !ext) return false;
      const x = Number(off.getAttribute('x')), y = Number(off.getAttribute('y'));
      const w = Number(ext.getAttribute('cx')), h = Number(ext.getAttribute('cy'));
      if (!(w > 0 && h > 0 && w <= 4*width && h <= 4*height && Math.abs(x) <= 4*width && Math.abs(y) <= 4*height)) return false;
      const layer = node('span');
      Object.assign(layer.style, {left:x/width*100+'%', top:y/height*100+'%', width:w/width*100+'%', height:h/height*100+'%'});
      if (pic) {
        if (!image || tags(shape,'blip')[0] !== tags(slide,'blip')[0]) continue;
        layer.append(image);
        rendered = true;
      } else {
        const fill = [...props.children].find(el => el.localName === 'solidFill');
        if (fill) layer.style.backgroundColor = color(fill);
        if (tags(props,'prstGeom')[0]?.getAttribute('prst') === 'ellipse') layer.style.borderRadius = '50%';
        const anchor = tags(shape,'bodyPr')[0]?.getAttribute('anchor');
        layer.style.justifyContent = anchor === 'ctr' ? 'center' : anchor === 'b' ? 'end' : 'start';
        for (const p of tags(shape,'p')) {
          const text = runs(p).trim().slice(0,300);
          if (!text) continue;
          const line = node('span',text), font = tags(p,'rPr')[0] || tags(p,'defRPr')[0];
          const pts = Number(font?.getAttribute('sz')) / 100 || 18;
          const align = tags(p,'pPr')[0]?.getAttribute('algn');
          line.style.textAlign = align === 'ctr' ? 'center' : align === 'r' ? 'right' : 'left';
          line.style.fontSize = Math.min(20, pts * 12700 * 100 / width) + 'cqw';
          if (font?.getAttribute('b') === '1') line.style.fontWeight = 'bold';
          line.style.color = color(p);
          layer.append(line);
          rendered = true;
          if (layer.childElementCount >= 8) break;
        }
      }
      layers.append(layer);
    }
    if (!rendered) return false;
    face.classList.add('is-positioned');
    face.append(layers);
    return true;
  }

  async function slideCover(face, book, slide, index = 0) {
    const color = el => {
      const hex = el && tags(el,'srgbClr')[0]?.getAttribute('val');
      return /^[a-f0-9]{6}$/i.test(hex) ? '#' + hex : '';
    };
    const bg = color(tags(slide, 'bg')[0]);
    if (bg) {
      face.style.background = bg;
      const [r,g,b] = bg.slice(1).match(/../g).map(n => parseInt(n,16));
      if ((r*3+g*6+b)/10 < 140) face.style.color = '#fff';
    }
    const image = await coverImage(book.zip, book.pages[index].file, slide).catch(() => null);
    const label = book.pages.length + ' 张幻灯片';
    if (positionSlide(face, book, slide, image, color)) return label;
    const copy = node('span');
    for (const p of tags(slide,'p')) {
      const text = runs(p).trim().slice(0,160);
      if (text) {
        const line = node(copy.childElementCount ? 'span' : 'b', text);
        if (bg && color(p)) line.style.color = color(p);
        copy.append(line);
      }
      if (copy.childElementCount >= 5) break;
    }
    if (copy.childElementCount) face.append(copy);
    if (image) face.append(image);
    if (!face.childElementCount) throw invalid();
    return label;
  }

  async function drawCover(face, ext, preview, signal) {
    const bytes = preview.encoding === 'base64' ? decode(preview.data) : null;
    if (ext === 'pdf') return pdfCover(face, bytes, signal);
    if (ext === 'docx') return wordCover(face, bytes);
    if (ext === 'xlsx' || ext === 'pptx') {
      const book = await officeBook(bytes, ext === 'pptx');
      const first = await book.zip.xml(book.pages[0].file);
      if (ext === 'pptx') return slideCover(face, book, first);
      coverGrid(face, sheet(null, first, book.strings, 7));
      return book.pages.length + ' 张工作表';
    }
    const source = (bytes ? utf8(bytes) : preview.data).slice(0,16384).replace(/^\uFEFF/, '');
    if (!source.trim()) throw invalid();
    if (ext === 'tsv' || ext === 'csv') {
      coverGrid(face, delimited(null, source, ext === 'csv' ? ',' : '\t', 7));
      return '表格预览';
    }
    if (ext === 'md' || ext === 'markdown') {
      for (const line of source.split(/\r?\n/).filter(s => s.trim()).slice(0,9)) {
        const text = line.slice(0,320).replace(/^#{1,6}\s+/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replaceAll('**','');
        face.append(node(/^#/.test(line) ? 'b' : 'span', text));
      }
    } else face.append(node('span',source.slice(0,1400)));
    return '内容预览';
  }

  // Keep automatic reads bounded even when reopening a long conversation.
  // Scrolling only checks queued placeholders; no extra subtree observer.
  const pendingCovers = new Map();
  const mountedCovers = new WeakMap();
  let busy = 0, frame = 0;
  function scheduleCovers() {
    if (frame || busy >= 2) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      for (const [stage, run] of pendingCovers) {
        if (!stage.isConnected) { pendingCovers.delete(stage); continue; }
        const box = stage.getBoundingClientRect();
        if (!box.width || box.bottom < -360 || box.top > innerHeight + 360) continue;
        pendingCovers.delete(stage);
        busy++;
        void run().finally(() => { busy--; scheduleCovers(); });
        if (busy >= 2) break;
      }
      if (!pendingCovers.size) {
        document.removeEventListener('scroll',scheduleCovers,true);
        window.removeEventListener('resize',scheduleCovers);
      }
    });
  }

  function mountDocument(card, item, version, open, read) {
    const ext = extensionOf(item.path);
    const eligible = documents.has(ext) && version.size > 0 && version.size <= 20 * 1024 * 1024;
    const key = item.id + '@' + version.v;
    const prior = mountedCovers.get(card);
    if (eligible && prior?.key === key && (prior.failed || card.contains(prior.stage))) {
      if (pendingCovers.has(prior.stage)) scheduleCovers();
      return;
    }
    // Native cards can survive a version change, including one to a file
    // that cannot be previewed. Never leave its old clickable cover behind.
    if (prior) {
      pendingCovers.delete(prior.stage);
      prior.controller?.abort();
      prior.stage.remove();
      prior.detail.remove();
      mountedCovers.delete(card);
    }
    if (!eligible) return;
    const detail = node('span');
    const stage = control('', event => {
      event.preventDefault();
      event.stopPropagation();
      open();
    });
    const state = {key,stage,detail};
    mountedCovers.set(card,state);
    stage.className = 'pinkie-cover';
    stage.setAttribute('aria-label','预览文件：' + item.title);
    const face = node('span');
    face.className = 'pinkie-cover-page';
    face.dataset.format = ext;
    face.setAttribute('aria-hidden','true');
    stage.setAttribute('aria-busy','true');
    stage.append(face);
    card.prepend(stage);
    pendingCovers.set(stage, async () => {
      const controller = new AbortController();
      state.controller = controller;
      try {
        const preview = await read(item.id, version.v, controller.signal);
        if (!stage.isConnected || !preview?.data || preview.v !== version.v) throw invalid();
        const label = await drawCover(face, ext, preview, controller.signal);
        if (!stage.isConnected) return;
        stage.removeAttribute('aria-busy');
        detail.textContent = ' · ' + label;
        card.querySelector('.pinkie-file-card__meta,.laolao-delivery-card__meta')?.append(detail);
      } catch {
        // Keep the file actions available even for encrypted or malformed files.
        state.failed = true;
        stage.remove();
      } finally {
        controller.abort(); // release PDF worker and page caches, not the painted pixels
        state.controller = null;
      }
    });
    document.addEventListener('scroll',scheduleCovers,{capture:true,passive:true});
    window.addEventListener('resize',scheduleCovers);
    scheduleCovers();
  }

  // Native delivery cards already have actions. Only augment an exact match
  // to a recorded delivery, without asking the bridge to open a local path.
  function mountExisting(reply, entries, openViewer, read) {
    for (const [id, {item, version}] of entries) {
      const card = reply.querySelector(`.laolao-delivery-card[data-laolao-material-path="${CSS.escape(item.path)}"]`);
      if (!card) continue;
      mountDocument(card, item, version, () => openViewer(id,{v:version.v}), read);
      entries.delete(id);
    }
  }

  function mountCard(card, item, version, open, readPreview) {
    if (item.kind !== 'image') return mountDocument(card, item, version, open, readPreview);
    if (item.kind === 'image' && version.size <= 20 * 1024 * 1024) {
      card.classList.add('pinkie-output-image');
      const stage = node('button');
      stage.type = 'button';
      stage.setAttribute('aria-label', '查看大图：' + item.title);
      stage.className = 'pinkie-output-stage';
      stage.onclick = open;
      const img = node('img');
      img.alt = item.title;
      img.decoding = 'async';
      img.onerror = () => stage.remove();
      stage.append(img);
      card.prepend(stage);
      const load = async () => {
        const result = await readPreview(item.id, version.v);
        if (!stage.isConnected) return;
        if (!result.data || !/^image\//.test(result.mime)) { stage.remove(); return; }
        img.src = result.encoding === 'base64' ? 'data:' + result.mime + ';base64,' + result.data
          : 'data:' + result.mime + ';charset=utf-8,' + encodeURIComponent(result.data);
      };
      requestAnimationFrame(() => { if (stage.isConnected) void load(); });
    }
  }

  function findTurn(groups, item) {
    // A visible, exact path can tie an older/virtualized reply to a file
    // even when the corresponding user timestamp isn't in the DOM.
    const paths = [item.path, item.path.replace(/\\/g, '/')];
    const reply = groups.findLast(group => group.classList.contains('assistant') && !group.querySelector('.streaming') &&
      [...group.querySelectorAll('a[href],code,[data-laolao-material-path]')].some(n =>
      paths.includes(n.dataset.laolaoMaterialPath || n.getAttribute('href') || n.textContent.trim())));
    return reply ? {reply} : null;
  }

  const extensionOf = (value) => {
    const match = String(value || "").trim().match(/\.([a-z0-9]+)(?:[?#].*)?$/i);
    return match ? match[1].toLowerCase() : "";
  };

  const media = new Set('mp4 mov m4v webm mp3 m4a wav'.split(' '));
  const documents = new Set(('md markdown docx pdf xlsx pptx csv tsv txt text log json yaml yml xml toml ini conf ' +
    'swift py js mjs cjs ts tsx jsx css scss sh bash zsh c h cpp hpp rs go java kt rb php sql diff patch plist').split(' '));
  const isDocument = path => documents.has(extensionOf(path)) || media.has(extensionOf(path));
  function fromNative(body, target, source, signal) {
    const encoded = /^data:[^,]+;base64,/i.exec(source);
    if (!encoded) throw new Error('预览数据不完整');
    return render(body, extensionOf(target.path), {encoding:'base64',mime:source.slice(5,source.indexOf(';')),data:source.slice(encoded[0].length)}, target.name, signal);
  }

  function bindTitle(name, target, open) {
    if (target.kind === 'external' || (!target.kind && !isDocument(target.path))) return;
    name.tabIndex = 0;
    name.setAttribute('role', 'button');
    name.onclick = open;
    name.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); name.click(); }
    };
  }

  // A preview is not consent to run a delivered script. Restrict shell handoff
  // to ordinary document/media types, even in the failed-preview path.
  const canOpen = path => /\.(?:pdf|docx|xlsx|pptx|csv|tsv|txt|md|markdown|json|log|html?|png|jpe?g|gif|webp|svg|bmp|avif|mp[34]|mov|m4[av]|wav|webm)$/i.test(path);
  function offerDefault(body, target, open) {
    if (!isDocument(target.path) || !canOpen(target.path)) return;
    const button = node('button', '用默认应用打开');
    button.type = 'button';
    button.className = 'laolao-material-menu__item';
    button.onclick = open;
    body.append(button);
  }

  hostApi.outputPreview = Object.freeze({render, fromNative, isDocument, canOpen, bindTitle, offerDefault, mountCard, mountExisting, readPreview, findTurn});
})();
