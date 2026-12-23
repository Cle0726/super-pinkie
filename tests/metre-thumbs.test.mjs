import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
test('改前缺口：laolao-image-viewer.js 的选择器不含输入框缩略图（K5-5 后原生模板随 cle-core 分发）', () => {
  const viewer = read('ui/injections/laolao-image-viewer.js');
  const sel = /closest\?\.\("([^"]+)"\)/.exec(viewer)?.[1] || '';
  assert.ok(sel.includes('.chat-message-image'), sel);
  assert.ok(!/chat-attachment/.test(sel), '看图器本身不管输入框缩略图：' + sel);
});

test('Metre 缩略图由内核接管，移除、文件和其他模式保留原生行为', async t => {
  assert.doesNotMatch(read('ui/injections/laolao-head.fragment.html'), /laolao-metre-thumbs\.(?:js|css)/);
  assert.doesNotMatch(read('ui/injections/regions.json'), /laolao-metre-thumbs\.js/);
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://thumb.test/**', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="metre"><body></body></html>'}));
  await page.goto('http://thumb.test/');
  await page.evaluate(() => {
    localStorage.setItem('laolao:active-mode', 'metre');
    window.opened = [];
    window.__laolaoImageViewer = {open: (...args) => window.opened.push(args)};
  });
  await bootControlUi(page, () => !!window.Pinkie?.metreThumbs);
  const result = await page.evaluate(() => {
    const strip = document.createElement('section');
    const source = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    strip.innerHTML = `<div class="chat-attachments-preview">
      <div class="chat-attachment-thumb"><img src="${source}"><button class="chat-attachment-remove">移除</button></div>
      <div class="chat-attachment-thumb chat-attachment-thumb--file"><span>文件</span><button class="chat-attachment-remove">移除</button></div>
      </div><textarea></textarea><img>`;
    document.body.prepend(strip);
    const [image, message] = strip.querySelectorAll('img');
    const [remove, removeFile] = strip.querySelectorAll('button');
    const input = strip.querySelector('textarea');
    const file = removeFile.parentElement;
    const setMode = name => {
      if (name) document.documentElement.dataset.laolaoMode = name;
      else delete document.documentElement.dataset.laolaoMode;
      window.dispatchEvent(new Event('laolao:modechange'));
    };
    const fire = (target, init = {}) => {
      const options = {bubbles: true, cancelable: true, ...init};
      const event = init.key ? new KeyboardEvent('keydown', options) : new MouseEvent('click', options);
      let reached = false;
      const mark = () => { reached = true; };
      target.addEventListener(event.type, mark);
      target.dispatchEvent(event);
      target.removeEventListener(event.type, mark);
      if (event.defaultPrevented === reached) throw Error('捕获与阻止默认行为不一致 ' + target.outerHTML);
      return event.defaultPrevented;
    };
    const ignored = [remove, file, file.firstElementChild, removeFile, input, message].map(node => fire(node));
    for (const flag of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) ignored.push(fire(image, {[flag]: true}));
    ignored.push(fire(image, {button: 2}), fire(image, {key: 'a'}));
    const clean = () => image.getAttributeNames().join() === 'src' && image.parentElement.getAttributeNames().join() === 'class';
    const modes = [];
    for (const mode of ['chat', 'baton', 'project', 'study', 'infinite', null]) {
      setMode(mode);
      image.dispatchEvent(new Event('pointerover', {bubbles: true}));
      input.dispatchEvent(new FocusEvent('focusin', {bubbles: true}));
      modes.push(!fire(image) && !fire(image, {key: 'Enter'}) && !fire(input, {key: 'Tab'}) && clean());
    }
    setMode('metre');
    const focus = [input, remove, removeFile].map(target => {
      const fresh = document.createElement('img');
      fresh.src = source;
      image.parentElement.append(fresh);
      target.dispatchEvent(new FocusEvent('focusin', {bubbles: true}));
      const armed = fresh.tabIndex === 0 && fresh.getAttribute('role') === 'button';
      fresh.remove();
      return armed;
    });
    const handled = [fire(image), fire(image.parentElement), fire(image, {key: 'Enter'}), fire(image, {key: ' '})];
    const roles = [image.getAttribute('role'), image.getAttribute('aria-label'), image.tabIndex,
      remove.getAttribute('role'), image.nextElementSibling === remove, file.firstElementChild.getAttribute('tabindex')];
    const late = image.cloneNode(false);
    for (const attr of late.getAttributeNames()) if (attr !== 'src') late.removeAttribute(attr);
    image.after(late);
    ignored.push(fire(input, {key: 'Tab', shiftKey: true}));
    const tab = late.tabIndex;
    setMode('chat');
    const restored = clean();
    setMode('metre');
    window.__laolaoImageViewer.open = undefined;
    ignored.push(fire(image), fire(image, {key: 'Enter'}));
    return {ignored, modes, handled, focus, roles, tab, restored, opened: window.opened, source};
  });
  assert.ok(result.ignored.every(value => !value));
  assert.ok(result.modes.every(Boolean));
  assert.ok(result.handled.every(Boolean));
  assert.ok(result.focus.every(Boolean));
  assert.deepEqual(result.roles, ['button', '点开放大', 0, null, true, null]);
  assert.equal(result.tab, 0);
  assert.ok(result.restored);
  assert.deepEqual(result.opened, Array(4).fill([result.source, '输入框里的图片']));
});
