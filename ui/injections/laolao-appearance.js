// Desktop appearance is a local, reversible preview. The photo and its settings
// live in one transaction; no base64 strings in localStorage or chat attachments.
(() => {
  'use strict';
  const pinkie = window.Pinkie;
  if (!pinkie || pinkie.appearance) return;
  const root = document.documentElement;
  const defaults = {
    background: 'mode', color: '#a2cdd5', fit: 'cover', opacity: 55, photo: null,
    ambience: 'mode', light: 65,
  };
  const lights = {mode: '随模式', sun: '午后', aurora: '极光', stars: '星夜', off: '无'};
  const maxBytes = 12 * 1024 * 1024;
  const isClassic = () => root.dataset.laolaoMode !== 'metre';

  function normalize(value) {
    const data = {...defaults};
    if (!value || typeof value !== 'object') return data;
    if (typeof value.ambience === 'string' && Object.hasOwn(lights, value.ambience)) data.ambience = value.ambience;
    if (typeof value.color === 'string' && /^#[a-f0-9]{6}$/i.test(value.color)) data.color = value.color;
    if (value.fit === 'contain') data.fit = 'contain';
    for (const key of ['opacity', 'light']) {
      if (Number.isInteger(value[key])) data[key] = Math.min(100, Math.max(0, value[key]));
    }
    if (value.background === 'color') data.background = 'color';
    if (value.background === 'photo' && value.photo instanceof Blob &&
        value.photo.type === 'image/jpeg' && value.photo.size && value.photo.size <= maxBytes) {
      data.background = 'photo';
      data.photo = value.photo;
    }
    return data;
  }

  async function storage(value) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('pinkie-appearance', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('preferences');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('preferences', value ? 'readwrite' : 'readonly');
        const store = tx.objectStore('preferences');
        const request = value ? store.put(value, 'classic') : store.get('classic');
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }

  // Decode once on selection. Flattening strips metadata and keeps large
  // originals out of the paint path, even on a high-DPI screen.
  async function preparePhoto(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw Error('请选择 JPG、PNG 或 WebP 图片。');
    if (file.size > maxBytes) throw Error('图片超过 12 MB，请换一张小一点的图。');
    const image = new Image();
    const src = URL.createObjectURL(file);
    try {
      image.src = src;
      await image.decode();
      const w = image.naturalWidth, h = image.naturalHeight;
      if (!w || !h || w * h > 40000000) throw Error('resolution');
      const scale = Math.min(1, 2560 / Math.max(w, h));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .88));
      if (!photo || photo.size > maxBytes) throw Error('encode');
      return photo;
    } catch (err) {
      throw Error(err.message === 'resolution' ? '图片分辨率过高，请缩小后再试。' : '无法读取图片，请换一张试试。');
    } finally { URL.revokeObjectURL(src); }
  }

  const wall = document.createElement('div');
  wall.id = 'pinkie-appearance-wall';
  wall.setAttribute('aria-hidden', 'true');
  let saved = {...defaults}, dialog = null, photoUrl = '', shownPhoto = null;
  const setOption = (key, value) => {
    const attr = 'data-pinkie-' + key;
    if (value === 'mode') root.removeAttribute(attr);
    else if (root.getAttribute(attr) !== value) root.setAttribute(attr, value);
  };
  function apply(data) {
    const photo = data.background === 'photo' ? data.photo : null;
    if (photo !== shownPhoto) {
      if (photoUrl) URL.revokeObjectURL(photoUrl);
      photoUrl = photo ? URL.createObjectURL(photo) : '';
      shownPhoto = photo;
      wall.style.setProperty('--pa-image', photoUrl ? 'url("' + photoUrl + '")' : '');
    }
    const previous = root.dataset.pinkieAmbience;
    setOption('appearance-background', data.background);
    setOption('ambience', data.ambience);
    if (previous !== root.dataset.pinkieAmbience) window.__pinkieBuddy?.ambient?.sync();
    wall.style.setProperty('--pa-color', data.background === 'color' ? data.color : '');
    wall.style.setProperty('--pa-fit', data.fit);
    wall.style.setProperty('--pa-opacity', data.opacity / 100);
    wall.style.setProperty('--pa-light', data.light / 100);
    const needed = data.background !== 'mode' || !['mode', 'off'].includes(data.ambience);
    if (needed && !wall.isConnected) document.body.prepend(wall);
    if (!needed && wall.isConnected) wall.remove();
  }
  let readError = false;
  const ready = storage().then(value => {
    saved = normalize(value);
    if (value) apply(saved);
  }).catch(() => { readError = true; });

  const palette = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18c2 0 2.3-1.5 1.5-2.8-1-1.9.1-3.2 2-3.2H18c2.2 0 3-1.7 3-3.7C21 6.5 17 3 12 3Z"/><circle cx="7.4" cy="12.6" r=".8"/><circle cx="9.5" cy="8" r=".8"/><circle cx="15" cy="8.2" r=".8"/></svg>';
  const entry = document.createElement('button');
  entry.id = 'pinkie-appearance-entry';
  entry.type = 'button';
  entry.title = '外观定制';
  entry.setAttribute('aria-haspopup', 'dialog');
  entry.innerHTML = palette + '<span>外观定制</span>';
  entry.addEventListener('click', open);

  // The native renderer still owns both unpublished launchers. Reuse their
  // position without replacing nodes or competing with the shared rail sorter.
  function mount() {
    if (!isClassic()) {
      entry.remove();
      dialog?.close();
      return;
    }
    const anchor = document.getElementById('pinkie-roundtable-entry');
    if (anchor?.parentElement?.classList.contains('chat-workspace-rail')) {
      if (anchor.nextElementSibling !== entry) anchor.after(entry);
    } else if (entry.isConnected) entry.remove();
  }
  pinkie.domWatch.watch(null, () => {
    if (isClassic() && (!entry.isConnected || entry.previousElementSibling?.id !== 'pinkie-roundtable-entry')) mount();
  }, {immediate: true, attributes: false, characterData: false});
  window.addEventListener('laolao:modechange', mount);

  function options(key, values, samples = false) {
    return Object.entries(values).map(([value, text]) =>
      '<button type="button" data-key="' + key + '" data-value="' + value + '" aria-label="' + text + '" title="' + text + '">' +
      (samples ? '<i aria-hidden="true"></i>' : '') + text + '</button>').join('');
  }
  const range = (name, label) => '<label class="pa-range">' + label +
    '<input type="range" name="' + name + '" min="0" max="100" step="5"><output></output></label>';

  function panel() {
    const el = document.createElement('dialog');
    el.id = 'pinkie-appearance';
    el.setAttribute('aria-labelledby', 'pa-title');
    el.innerHTML = `
      <header><div class="pa-icon">${palette}</div>
        <div><h2 id="pa-title">外观定制</h2><small>五个经典模式通用 · 仅保存在本机</small></div>
        <button type="button" data-action="close" aria-label="关闭" autofocus>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </header>
      <div class="pa-body">
        <section>
          <h3>聊天背景</h3>
          <div class="pa-tiles pa-background" role="group" aria-label="聊天背景">
            ${options('background', {mode: '随模式', color: '自选底色', photo: '本地图片'}, true)}
          </div>
          <input type="file" name="file" hidden accept="image/jpeg,image/png,image/webp">
          <div class="pa-color pa-row" hidden><label for="pa-color">背景颜色</label><input id="pa-color" name="color" type="color"></div>
          <div class="pa-photo pa-row" hidden>
            <button type="button" data-action="upload">更换图片</button>
            <div class="pa-group" role="group" aria-label="图片适配">${options('fit', {cover: '铺满', contain: '适应'})}</div>
          </div>
          <div class="pa-opacity" hidden>${range('opacity', '背景浓度')}</div>
          <small class="pa-hint">背景向右渐隐，保留各模式的碧琪插画。</small>
        </section>
        <section>
          <h3>氛围光</h3>
          <div class="pa-tiles pa-lights" role="group" aria-label="氛围光">${options('ambience', lights, true)}</div>
          <div class="pa-light" hidden>${range('light', '光线强度')}</div>
          <small class="pa-hint pa-light-hint"></small>
        </section>
      </div>
      <div class="pa-status" role="status"></div>
      <footer><button type="button" data-action="reset">恢复默认</button>
        <button type="button" data-action="close">取消</button>
        <button type="button" data-action="save">保存</button>
      </footer>`;
    return el;
  }

  async function open() {
    await ready;
    if (dialog || !isClassic()) return;
    const el = dialog = panel();
    const find = selector => el.querySelector(selector);
    const file = find('[name=file]'), status = find('.pa-status');
    let draft = {...saved}, saving = false, loading = false;

    function render() {
      apply(draft);
      for (const button of el.querySelectorAll('[data-key]')) {
        button.setAttribute('aria-pressed', String(draft[button.dataset.key] === button.dataset.value));
      }
      for (const input of el.querySelectorAll('input[type=range]')) {
        input.value = draft[input.name];
        input.nextElementSibling.textContent = input.value + '%';
      }
      find('[name=color]').value = draft.color;
      find('.pa-background [data-value=color] i').style.backgroundColor = draft.color;
      const thumbnail = find('.pa-background [data-value=photo] i');
      thumbnail.style.backgroundImage = wall.style.getPropertyValue('--pa-image');
      thumbnail.classList.toggle('has-photo', Boolean(photoUrl));
      find('.pa-color').hidden = draft.background !== 'color';
      find('.pa-photo').hidden = draft.background !== 'photo';
      find('.pa-opacity').hidden = draft.background === 'mode';
      find('.pa-light').hidden = ['mode', 'off'].includes(draft.ambience);
      const quiet = root.hasAttribute('data-pinkie-lite-mode') || matchMedia('(prefers-reduced-motion: reduce)').matches;
      find('.pa-light-hint').textContent = draft.ambience === 'mode'
        ? (quiet ? '当前轻量模式或减少动效已暂停动态氛围。' : window.__pinkieBuddy?.prefs.ambient === false ? '动态氛围已在小伙伴菜单关闭。' : '跟随当前模式的动态效果。')
        : (draft.ambience === 'off' ? '已停止动态氛围并关闭氛围光。' : '静态光效，不播放动态氛围。');
    }

    el.addEventListener('click', async event => {
      const button = event.target.closest('button');
      if (!button || saving) return;
      const {action, key, value} = button.dataset;
      if (action === 'close') return el.close();
      if (loading) return;
      status.textContent = '';
      if (action === 'upload' || (key === 'background' && value === 'photo' && !draft.photo)) return file.click();
      if (action === 'save') {
        saving = true;
        el.inert = true;
        const next = normalize(draft);
        try {
          await storage(next);
          saved = next;
          readError = false;
          el.close();
        } catch {
          status.textContent = '未能保存到本机，请检查可用空间后重试。';
        } finally { saving = false; el.inert = false; }
        return;
      }
      if (action === 'reset') draft = {...defaults};
      else if (key) draft[key] = value;
      render();
    });
    el.addEventListener('input', event => {
      const input = event.target;
      if (input.type === 'range') {
        draft[input.name] = input.valueAsNumber;
        input.nextElementSibling.textContent = input.value + '%';
        wall.style.setProperty('--pa-' + input.name, input.valueAsNumber / 100);
      } else if (input.type === 'color') {
        draft.color = input.value;
        wall.style.setProperty('--pa-color', draft.color);
        find('.pa-background [data-value=color] i').style.backgroundColor = draft.color;
      }
    });
    file.addEventListener('change', async () => {
      const selected = file.files[0];
      if (!selected || loading) return;
      file.value = '';
      loading = true;
      status.textContent = '正在准备图片…';
      find('.pa-body').inert = true;
      find('[data-action=save]').disabled = true;
      try {
        const photo = await preparePhoto(selected);
        if (!el.open) return;
        draft.photo = photo;
        draft.background = 'photo';
        status.textContent = '';
        render();
      } catch (err) { status.textContent = err.message; }
      finally {
        loading = false;
        find('.pa-body').inert = false;
        find('[data-action=save]').disabled = false;
      }
    });
    el.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    el.addEventListener('close', () => {
      dialog = null;
      el.remove();
      apply(saved);
    }, {once: true});
    el.addEventListener('keydown', event => event.stopPropagation());
    document.body.append(el);
    render();
    if (readError) status.textContent = '未能读取本机外观设置。';
    el.showModal();
  }
  pinkie.appearance = {open};
})();
