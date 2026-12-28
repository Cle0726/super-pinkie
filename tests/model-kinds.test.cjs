const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'ui/injections/laolao-model-kinds.js'), 'utf8');

class Node {
  constructor() { this.children = []; this.dataset = {}; this.attributes = new Map(); this.textContent = ''; this.parent = null; this.listeners = {}; }
  get isConnected() { return Boolean(this.parent); }
  get nextSibling() { return this.parent?.children[this.parent.children.indexOf(this) + 1] || null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  append(...nodes) { for (const node of nodes) { if (node.fragment) this.append(...node.children); else { node.parent = this; this.children.push(node); } } }
  insertBefore(node, before) { const at = this.children.indexOf(before); node.parent = this; if (at < 0) this.children.push(node); else this.children.splice(at, 0, node); }
  replaceChildren(fragment) { this.children = []; this.append(fragment); }
  remove() { if (!this.parent) return; this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  querySelectorAll() { return this.children; }
  click() { this.listeners.click?.({preventDefault() {}, stopPropagation() {}}); }
}

function load() {
  const document = {createElement: () => new Node(), createDocumentFragment: () => Object.assign(new Node(), {fragment: true})};
  const window = {};
  vm.runInNewContext(source, {window, document});
  return window.Pinkie.modelKinds;
}

const row = (value, selected = false, name = value.slice(value.indexOf('/') + 1)) => {
  const node = new Node();
  node.textContent = name;
  node.setAttribute('data-chat-model-option', value);
  node.setAttribute('aria-selected', String(selected));
  return node;
};

test('models are sorted by what they make, and chat models stay chat models', () => {
  const {of} = load();
  const table = {
    image: ['official/gpt-image-2', 'mm/gemini-3.1-flash-image', 'custom/dall-e-3', 'custom/flux.1-kontext-pro', 'custom/seedream-4.0', 'custom/imagen-4', 'official/qwen-image-edit', 'custom/jimeng-3.0', 'custom/kling-image-v2', 'custom/sd3.5-large'],
    video: ['official/veo-3.1-generate-preview', 'custom/sora-2', 'custom/wan2.2-t2v-plus', 'custom/doubao-seedance-1-5-pro', 'custom/kling-v2.1', 'custom/MiniMax-Hailuo-02', 'custom/grok-imagine-video', 'custom/cogvideox-5b', 'doubao-web/video'],
    voice: ['official/gpt-4o-mini-tts', 'custom/whisper-1', 'custom/speech-2.6-hd', 'custom/gemini-2.5-flash-preview-tts', 'custom/qwen3-asr-flash', 'custom/gpt-realtime'],
    music: ['custom/suno-v4', 'custom/lyria-2'],
    other: ['custom/text-embedding-3-large', 'custom/bge-reranker-v2-m3', 'custom/omni-moderation-latest'],
    chat: ['official/glm-5.2', 'official/hy4-flash', 'official/deepseek-v4.1-flash', 'custom/gpt-6-luna', 'custom/claude-sonnet-5-5', 'custom/qwen-vl-max', 'custom/glm-4v', 'custom/doubao-1.5-vision-pro', 'video-relay/kimi-k3', 'custom/sonar-pro', 'mm/gemini-3-pro', 'custom/mimo-v2'],
  };
  for (const [kind, refs] of Object.entries(table)) for (const ref of refs) assert.equal(of(ref), kind, ref);
  assert.equal(of('official/jm-3', '即梦生图'), 'image', 'a Chinese display name also counts');
  assert.equal(of('official/v-1', '可灵视频'), 'video');
});

test('the category bar only shows when there is something besides chat, and filters the rows', () => {
  const {render} = load();
  const menu = new Node(), browser = new Node();
  menu.append(browser);
  const state = {brand: 'common'};
  let redraws = 0;
  const run = (rows, query = '') => {
    const inKind = render({menu, before: browser, rows, state, query, redraw: () => { redraws += 1; }});
    return rows.map(inKind);
  };

  assert.deepEqual(run([row('official/glm-5.2', true), row('custom/gpt-6-luna')]), [true, true]);
  assert.deepEqual(menu.children, [browser], 'chat models only: the page is unchanged');

  const rows = [row('custom/gpt-6-luna', true), row('official/gpt-image-2'), row('official/veo-3'), row('custom/tts-1')];
  assert.deepEqual(run(rows), [true, false, false, false]);
  const [bar] = menu.children;
  assert.deepEqual(bar.children.map((tab) => tab.textContent), ['对话', '图片生成', '视频生成', '语音']);
  assert.deepEqual(bar.children.map((tab) => tab.getAttribute('aria-pressed')), ['true', 'false', 'false', 'false']);
  assert.deepEqual(menu.children, [bar, browser], 'no note on the chat category');

  bar.children[1].click();
  assert.equal(redraws, 1);
  assert.equal(state.brand, 'all', 'the recent list is about chat, so other categories list everything');
  assert.deepEqual(run(rows), [false, true, false, false]);
  assert.match(menu.children[1].textContent, /不一定能直接聊/);
  assert.deepEqual(run(rows, 'tts'), [true, true, true, true], 'search looks through every category');
  assert.deepEqual(menu.children, [bar, browser], 'no category note over mixed search results');

  bar.children[0].click();
  assert.equal(state.brand, 'common');
  run(rows);
  assert.deepEqual(menu.children, [bar, browser]);

  state.kind = '';
  assert.deepEqual(run([row('custom/gpt-6-luna'), row('official/veo-3', true)]), [false, true], 'opens on the category of the current model');

  run([row('custom/gpt-6-luna', true)]);
  assert.deepEqual(menu.children, [browser], 'the bar goes away with the last media model');
});
