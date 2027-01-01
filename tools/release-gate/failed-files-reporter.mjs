// node --test 的附加报告器：只记哪个文件的哪条测试红了，给 retry-failed.mjs 用。
// 最后一行 {"done":true} 表示这一遍完整跑完；跑到一半崩掉就没有这一行，那种情况不重跑。
export default async function* failedFiles(source) {
  for await (const {type, data} of source) {
    if (type === 'test:fail' && !data.todo) yield JSON.stringify({file: data.file ?? null, name: data.name}) + '\n';
  }
  yield JSON.stringify({done: true}) + '\n';
}
