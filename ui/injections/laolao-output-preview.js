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
  const invalid = () => new Error('无法读取这份 Word 文档，请用默认应用打开。');

  // Read just word/document.xml from a DOCX. Do not resolve external resources,
  // attachments, macros, or unpack any paths to disk. Bound actual inflated bytes.
  async function wordXML(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = i => view.getUint16(i, true);
    const u32 = i => view.getUint32(i, true);
    const limit = 8 * 1024 * 1024;
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50) end--;
    if (end < 0 || u32(end) !== 0x06054b50) throw invalid();
    let i = u32(end + 16);
    for (let n = 0; n < Math.min(u16(end + 10), 4096); n++) {
      if (i + 46 > end || u32(i) !== 0x02014b50) throw invalid();
      const name = utf8(bytes.subarray(i + 46, i + 46 + u16(i + 28)));
      if (name === 'word/document.xml') {
        const offset = u32(i + 42), size = u32(i + 24), compressed = u32(i + 20);
        if (size > limit || u32(offset) !== 0x04034b50 || (u16(i + 8) & 1)) throw invalid();
        const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
        if (start + compressed > i) throw invalid();
        const raw = bytes.subarray(start, start + compressed);
        if (u16(i + 10) === 0 && size === raw.length) return utf8(raw);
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
        return utf8(output);
      }
      i += 46 + u16(i + 28) + u16(i + 30) + u16(i + 32);
    }
    throw invalid();
  }

  async function word(root, bytes) {
    const xml = await wordXML(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw invalid();
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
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

  async function pdf(root, bytes, title, signal) {
    const asset = p => window.__pinkieAsset ? window.__pinkieAsset(p) : p;
    await import(asset('/laolao-vendor-pdf-compat.js'));
    const api = await import(asset('/laolao-vendor-pdf.mjs'));
    if (signal.aborted) return;
    api.GlobalWorkerOptions.workerSrc = asset('/laolao-vendor-pdf-worker.mjs');
    const task = api.getDocument({data:bytes, isEvalSupported:false, cMapPacked:true,
      cMapUrl:'/laolao-vendor-pdf-cmaps/', standardFontDataUrl:'/laolao-vendor-pdf-standard-fonts/',
      wasmUrl:'/laolao-vendor-pdf-wasm/', maxImageSize:24000000});
    signal.addEventListener('abort', () => { void task.destroy().catch(() => {}); }, {once:true});
    const doc = await task.promise;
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
    const bytes = preview.encoding === 'base64' ? decode(preview.data) : null;
    if (ext === 'pdf') return pdf(root, bytes, title, signal);
    if (ext === 'docx') return word(root, bytes);
    const source = bytes ? utf8(bytes) : preview.data;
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

  function mountImage(card, item, version, open, readPreview) {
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

  const isDocument = path => ['md','markdown','docx','pdf'].includes(extensionOf(path));
  function fromNative(body, target, source, signal) {
    const encoded = /^data:[^,]+;base64,/i.exec(source);
    if (!encoded) throw new Error('预览数据不完整');
    return render(body, extensionOf(target.path), {encoding:'base64',data:source.slice(encoded[0].length)}, target.name, signal);
  }

  function bindTitle(name, target, open) {
    if (!isDocument(target.path)) return;
    name.tabIndex = 0;
    name.setAttribute('role', 'button');
    name.onclick = open;
    name.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); name.click(); }
    };
  }

  function offerDefault(body, target, open) {
    if (!isDocument(target.path)) return;
    const button = node('button', '用默认应用打开');
    button.type = 'button';
    button.className = 'laolao-material-menu__item';
    button.onclick = open;
    body.append(button);
  }

  hostApi.outputPreview = Object.freeze({render, fromNative, isDocument, bindTitle, offerDefault, mountImage, readPreview, findTurn});
})();
