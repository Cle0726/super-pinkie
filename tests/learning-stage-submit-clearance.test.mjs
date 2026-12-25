// 原生学习台：提交答案按钮必须让开输入框上的碧琪挂件。
// 验证独立 owner，而非完整页面的 rail 布局覆盖。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {learningStageStyle} from '../tools/study-desk/learning-stage-style.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('学习台行动条为输入框碧琪挂件留出右侧空间', async () => {
  const css = await learningStageStyle();
  const actions = css.match(/\.laolao-learning-stage__actions\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(actions, /justify-content:\s*flex-end/);
  // 挂件宽 168px@right:72（窄屏 132px@right:36）；184px 含留白。
  assert.match(actions, /padding-right:\s*(?:1[6-9]\d|2\d\d)px/);
  assert.equal(existsSync(path.join(ROOT, 'ui/injections/laolao-learning-stage.css')), false, '旧的 1065 行注入必须已移除');
});
