// node tools/pr-shots/duet-sheet.mjs <directory of labelled runs> <output>
import * as H from '../../tests/visual/lib/real-harness.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {writeSheet} from './duet-scenes.mjs';

const [, , source, out] = process.argv;
const browser = await H.launchRealBrowser(process.env.PINKIE_VISUAL_ENGINE || 'msedge');
try {
  async function sheet(name, rows) {
    const shots = ['day', 'night'].flatMap(theme => rows.map(([label, pattern]) => {
      const file = pattern.replace('@', theme).replace('#', theme === 'day' ? 'light' : 'dark');
      const data = fs.readFileSync(path.join(source, file + '.png')).toString('base64');
      return {label, theme, data};
    }));
    await writeSheet(browser, shots, out, name);
  }
  await sheet('memory', [
    ['记住的你', 'about/about-you-items-1100-@'],
    ['编辑', 'about/about-you-edit-1100-@'],
    ['删除与撤销', 'about/about-you-deleted-1100-@'],
    ['清空确认', 'about/about-you-clear-1100-@'],
    ['停用同步', 'about/about-you-local-1100-@'],
    ['关闭记录', 'about/about-you-off-1100-@'],
  ]);
  await sheet('memory-narrow', [
    ['窄屏', 'about/about-you-items-420-@'],
    ['窄屏编辑', 'about/about-you-edit-420-@'],
  ]);
  await sheet('process', [
    ['读取图片 · 运行中', 'process/after-running-@'],
    ['展开步骤', 'process/after-running-open-@'],
    ['完成后', 'process/after-done-@'],
  ]);
  if (fs.existsSync(path.join(source, 'process/after-think-night.png'))) await sheet('thinking', [
    ['回答中 · 极致思考', 'process/after-think-@'],
    ['选择档位后', 'process/after-think-saved-@'],
    ['完成后 · 文件和网址', 'process/after-done-@'],
  ]);
  await sheet('ci-controls', [
    ['#1760 自动修 · 默认', '1760/env-autofix-off-pinkie-1440-#'],
    ['#1760 自动修 · 开启', '1760/env-autofix-on-pinkie-1440-#'],
    ['#1760 自动修 · 停止', '1760/env-autofix-stopped-pinkie-1440-#'],
    ['#1761 权限 · 自动', '1761/perm-mode-auto-pinkie-1440-#'],
    ['#1761 权限 · 先出方案', '1761/perm-mode-plan-pinkie-820-#'],
  ]);
  await sheet('ci-chat', [
    ['#1759 文件改动', '1759/chat-file-diff-pinkie-1440-#'],
    ['#1762 网页点选', '1762/artifact-pick-pinkie-1440-#'],
    ['#1771 回答中的控件', '1771/composer-running-pinkie-1440-#'],
    ['#1771 对话', '1771/composer-running-chat-pinkie-820-#'],
    ['#1771 Metre', '1771/composer-running-metre-pinkie-820-#'],
  ]);
} finally { await browser.close(); }
