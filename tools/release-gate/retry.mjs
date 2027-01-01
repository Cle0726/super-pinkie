// 全套测试里红了的文件，单独再跑一次；过了也留记录。发版门禁（run-tests.mjs）和 CI（retry-failed.mjs）共用。
// 为什么：12-20 到 12-31，合并前检查里重跑过的 70 项失败有 56 项没改代码就过了，每次都要整轮重来 40 到 60 分钟。
// 边界：每个文件只多给一次机会；同时红了很多文件多半是真坏了，直接算失败，不拖时间。
import fs from 'node:fs';

export const MAX_RETRY_FILES = 5;

// failures: [{file, names}]；runFile(file) 返回这一遍是不是过了。一个一个跑，不和别的测试抢机器。
export async function retryFailedFiles(failures, runFile, {limit = MAX_RETRY_FILES} = {}) {
  if (!failures.length || failures.length > limit) return {ran: false, records: []};
  const records = [];
  for (const {file, names} of failures) records.push({file, names, passed: Boolean(await runFile(file))});
  return {ran: true, records};
}

const cell = text => String(text).replaceAll('|', '\\|').replace(/\s+/g, ' ').slice(0, 300);
const property = text => String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');

// 记录写三处：运行日志、检查页上的黄色提醒、运行摘要的表格。
export function reportRetries(records, {log = console.log, summaryFile = process.env.GITHUB_STEP_SUMMARY, annotate = process.env.GITHUB_ACTIONS === 'true'} = {}) {
  for (const {file, names, passed} of records) {
    log(`RETRIED  ${file}  ${passed ? '第二遍过了' : '第二遍还是红'}  （第一遍红：${names.join('；')}）`);
    if (annotate && passed) log(`::warning file=${file},title=重跑后才过的测试::${property(`${file} 第一遍红、单独重跑过了：${names.join('；')}`)}`);
  }
  if (!summaryFile || !records.length) return;
  fs.appendFileSync(summaryFile, [
    '### 红过、单独重跑了一次的测试', '',
    '| 文件 | 第一遍红的 | 第二遍 |', '|---|---|---|',
    ...records.map(({file, names, passed}) => `| ${cell(file)} | ${cell(names.join('；'))} | ${passed ? '过了' : '还是红'} |`),
    '', '第二遍才过的也可能是偶尔才出现的真毛病。同一个文件经常上榜，就该修它。', '',
  ].join('\n'));
}
