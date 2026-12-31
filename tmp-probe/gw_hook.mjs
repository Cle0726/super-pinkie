// 临时量测：挂在后台服务进程里，每 1 秒记一次内存账和垃圾回收耗时，写到 GW_LOG 目录。
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import {PerformanceObserver} from 'node:perf_hooks';
import {isMainThread} from 'node:worker_threads';
const args = process.argv.slice(1).join(' ');
const role = / gateway /.test(` ${args} `) ? 'gateway' : / node run /.test(` ${args} `) ? 'desktop' : '';
if (isMainThread && role && process.env.GW_LOG) {
  const file = path.join(process.env.GW_LOG, `${role}-${process.pid}.jsonl`);
  const gc = {n: 0, ms: 0, major: 0, majorMs: 0, max: 0};
  try { new PerformanceObserver(list => { for (const e of list.getEntries()) { gc.n += 1; gc.ms += e.duration; gc.max = Math.max(gc.max, e.duration); if (e.detail?.kind === 4) { gc.major += 1; gc.majorMs += e.duration; } } }).observe({entryTypes: ['gc']}); } catch {}
  const mb = v => Math.round(v / 1048576);
  setInterval(() => {
    if (globalThis.gc && fs.existsSync(path.join(process.env.GW_LOG, 'gc'))) { fs.rmSync(path.join(process.env.GW_LOG, 'gc')); const t = performance.now(); globalThis.gc(); fs.appendFileSync(file + '.gc', `gc ${Math.round(performance.now() - t)}ms\n`); }
    const m = process.memoryUsage(), spaces = {};
    for (const s of v8.getHeapSpaceStatistics()) if (s.physical_space_size > 1048576) spaces[s.space_name.replace('_space', '')] = [mb(s.space_used_size), mb(s.physical_space_size)];
    const cpu = process.cpuUsage();
    fs.appendFileSync(file, JSON.stringify({t: Date.now(), up: Math.round(process.uptime()), rss: mb(m.rss), heapUsed: mb(m.heapUsed), heapTotal: mb(m.heapTotal), external: mb(m.external), buffers: mb(m.arrayBuffers), spaces, gc: {...gc, ms: Math.round(gc.ms), majorMs: Math.round(gc.majorMs), max: Math.round(gc.max)}, cpu: Math.round((cpu.user + cpu.system) / 1000)}) + '\n');
  }, 1000).unref();
}
