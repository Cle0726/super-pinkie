// 只处理浏览器真正请求的小图。Photon 解码占用 CPU，放到独立线程串行做，空闲后连同 WASM 内存一起退出。
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';

const SIDE = 144;
const MAX_JOBS = 32;
const MAX_PIXELS = 12_000_000;

if (!isMainThread && workerData?.pinkiePreview) {
  const codec = import(workerData.pinkiePreview).then(({createRastermill}) =>
    createRastermill({execution: 'internal', limits: {inputPixels: MAX_PIXELS, outputPixels: SIDE * SIDE}}));
  parentPort.on('message', async ({file, size}) => {
    let fd;
    try {
      const mill = await codec;
      fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size !== size || fs.realpathSync.native(file) !== file) throw new Error('changed');
      const bytes = Buffer.alloc(size);
      if (fs.readSync(fd, bytes, 0, size, 0) !== size) throw new Error('short read');
      const {data} = await mill.encode(bytes, {format: 'png', resize: {maxSide: SIDE, enlarge: false}});
      parentPort.postMessage(data);
    } catch {
      parentPort.postMessage(null);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  });
}

function startWorker() {
  // 桌面启动器给出内核安装目录。只用内核自带的依赖，不从被查看的项目找模块。
  const root = process.env.OPENCLAW_ROOT;
  if (!root || !path.isAbsolute(root)) throw new Error('missing runtime');
  const codec = createRequire(path.join(root, 'openclaw.mjs')).resolve('rastermill');
  return new Worker(new URL(import.meta.url), {
    execArgv: [], workerData: {pinkiePreview: pathToFileURL(codec).href},
  });
}

// 排队只存路径及大小。同一版本的并发请求共享结果，完成后交给浏览器的私有缓存。
export function createImagePreview({spawn = startWorker, idleMs = 5000} = {}) {
  const jobs = new Map();
  let worker, timer;

  function stop() {
    clearTimeout(timer);
    const current = worker;
    worker = undefined;
    current?.terminate();
  }

  function finish(data) {
    clearTimeout(timer);
    const [key, job] = jobs.entries().next().value;
    jobs.delete(key);
    job.resolve(data);
    if (jobs.size) run();
    else if (worker) timer = setTimeout(stop, idleMs).unref();
  }

  function run() {
    clearTimeout(timer);
    try {
      if (!worker) {
        const current = worker = spawn();
        current.on('message', data => { if (worker === current) finish(data); });
        const failed = () => {
          if (worker !== current) return;
          stop();
          finish(null);
        };
        current.once('error', failed);
        current.once('exit', failed);
        current.unref();
      }
      const {file, size} = jobs.values().next().value;
      timer = setTimeout(() => { stop(); finish(null); }, 8000);
      worker.postMessage({file, size});
    } catch {
      stop();
      finish(null);
    }
  }

  return function preview(file, stat) {
    const key = [file, stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs].join('\0');
    const existing = jobs.get(key);
    if (existing) return existing.promise;
    if (jobs.size >= MAX_JOBS) return null;
    const {promise, resolve} = Promise.withResolvers();
    jobs.set(key, {file, size: stat.size, promise, resolve});
    if (jobs.size === 1) run();
    return promise;
  };
}
