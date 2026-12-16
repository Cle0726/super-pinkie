// 旧注入学习台：提交答案按钮必须让开输入框上的碧琪挂件。
// CSS 文件受 code-health ratchet 锁行数，所以守卫放在独立测试里。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(path.join(ROOT, 'ui/injections/laolao-learning-stage.css'), 'utf8');

test('学习台行动条为输入框碧琪挂件留出右侧空间', () => {
  const actions = css.match(/\.laolao-learning-stage__actions\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(actions, /justify-content:\s*flex-end/);
  // 挂件宽 168px@right:72（窄屏 132px@right:36）；184px 含留白。
  assert.match(actions, /padding-right:\s*(?:1[6-9]\d|2\d\d)px/);
  const lines = css.split('\n');
  assert.equal(lines.length - (css.endsWith('\n') ? 1 : 0) + (css.endsWith('\n') ? 0 : 1), 1065);
});
