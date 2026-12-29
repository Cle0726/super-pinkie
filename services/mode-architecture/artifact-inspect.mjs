// Additional formats are delivery-only. Never collect arbitrary workspace edits.
export const PREVIEW_TEXT = new Set('text log jsonl toml ini conf php cs lua r vue svelte scala dart zig pl ex exs graphql tex diff patch ipynb mmd mermaid mindmap mm drawio srt vtt ics vcf obj'.split(' '));
export const PREVIEW_FILES = new Set('doc ppt xls wps et dps rtf odt odp ods epub ofd ico heic heif tif tiff psd mkv avi flac ogg aac zip 7z rar tar tgz gz stl glb dwg ai sketch xmind ttf otf woff woff2 eml msg'.split(' '));
let running = 0;
export async function inspectArtifact(input) {
  if (running >= 2) throw new Error('正在打开其他文件，请稍后重试');
  running++;
  try {
    const {Worker} = await import('node:worker_threads');
    return await new Promise((resolve,reject) => {
      const worker = new Worker(new URL('./artifact-parser.mjs', import.meta.url), {
        workerData:{...input,systemRoot:process.env.SystemRoot,programFiles:process.env.ProgramFiles}, execArgv:[], resourceLimits:{maxOldGenerationSizeMb:80,maxYoungGenerationSizeMb:12,stackSizeMb:3},
      });
      const timer = setTimeout(() => {
        reject(new Error('解析超时，已停止预览'));
        void worker.terminate();
      }, /^(doc|xls|ppt|wps|et|dps)$/.test(input.ext) ? 18000 : 6000);
      worker.once('message', result => { clearTimeout(timer); resolve(result); });
      worker.once('error', () => { clearTimeout(timer); reject(new Error('文件损坏或超出预览限制')); });
      worker.once('exit', () => { clearTimeout(timer); reject(new Error('预览线程已退出')); });
    });
  } finally { running--; }
}