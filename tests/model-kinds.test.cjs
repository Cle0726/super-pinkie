const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'ui/injections/laolao-model-kinds.js'), 'utf8');

function load() {
  const window = {};
  vm.runInNewContext(source, {window});
  return window.Pinkie.modelKinds;
}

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
