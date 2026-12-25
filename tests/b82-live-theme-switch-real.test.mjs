// B82 · 真页面：页面开着时系统深浅色一切换，html[data-pinkie-night] 和 pinkie:night 当场跟上（Chromium + WebKit 各一遍）。
// 正例：保存的配色是「跟随系统」，emulateMedia 切到深色 → 打上 data-pinkie-night、收到 pinkie:night(true)；切回浅色 → 拿掉。
// 反例：保存的是「浅色」，系统切到深色 → data-pinkie-night 不出现、也不发 pinkie:night。
// 每个引擎只开一个页面：正例跑完后在同页经原生配色控制器改成 light，同时改存 themeMode 并补发 storage 事件让 laolao-night.js 重读设置
// （同页写 localStorage 不会自己发 storage；只改存储不改控制器的话，原生界面内存里仍是 system，系统切深色会把 data-theme-mode 写成 dark），再跑反例。
// harness 会为截图同步初始外观；正式切换前走一次原生设置，恢复 system 后只观察真实事件和 DOM。
// 不登记进 tests/webkit-ci.list：real-harness 的 WebKit 启动还在等 #115（见该文件表头）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

const SCENE = 'metre-board';
const night = (page) => page.evaluate(() => document.documentElement.hasAttribute('data-pinkie-night'));

// 所有 openclaw.control.settings.v1[:*] 键都改，laolao-night.js 会按顺序读
const SET_THEME_MODE = `
  const prefix = 'openclaw.control.settings.v1';
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key !== prefix && !key.startsWith(prefix + ':')) continue;
    try { localStorage.setItem(key, JSON.stringify({...JSON.parse(localStorage.getItem(key) || '{}'), themeMode: mode})); } catch {}
  }
`;
// 在 harness 写完 settings 之后再改 themeMode（作为 initScript 每次加载都跑）
const savedThemeMode = (mode) => new Function(`const mode = ${JSON.stringify(mode)};${SET_THEME_MODE}`);
// 页面开着时改配色：走原生配色控制器（和设置页同一条路），否则它内存里仍是 system，系统切深色时会自己把 data-theme-mode 写成 dark；
// 再把所有设置键改掉并补发 storage 事件，让 laolao-night.js 重读
const switchThemeMode = (page, mode) => page.evaluate(([body, m]) => {
  const theme = document.querySelector('openclaw-app-shell')?.context?.theme;
  // 皮肤的快捷开关只接收 light/dark；原生配色控制器也接收 system。
  if (typeof theme?.setMode !== 'function') return false;
  theme.setMode(m);
  new Function('mode', body)(m);
  window.dispatchEvent(new StorageEvent('storage', {key: 'openclaw.control.settings.v1'}));
  return true;
}, [SET_THEME_MODE, mode]);
const themeAttr = (page) => page.evaluate(() => document.documentElement.getAttribute('data-theme-mode'));

// 先在页面里挂好监听（返回对象句柄，不等事件），再切系统外观，免得监听晚于切换
const armNightEvent = (page, expected = null) => page.evaluateHandle((want) => {
  const box = {};
  box.done = new Promise((resolve) => {
    const listener = (e) => {
      if (want !== null && e.detail !== want) return;
      window.removeEventListener('pinkie:night', listener);
      resolve(e.detail);
    };
    window.addEventListener('pinkie:night', listener);
  });
  return box;
}, expected);
const firedWithin = (handle, ms) => handle.evaluate((box, wait) => Promise.race([
  box.done.then((detail) => ({fired: true, detail})),
  new Promise((resolve) => setTimeout(() => resolve({fired: false}), wait)),
]), ms);

async function armThemeTrace(page) {
  await page.evaluate(() => {
    const root = document.documentElement;
    const theme = () => document.querySelector('openclaw-app-shell')?.context?.theme;
    const initialTheme = theme();
    const queries = ['light', 'dark'].map((value) => matchMedia('(prefers-color-scheme: ' + value + ')'));
    const currentOwner = () => {
      const bridge = window.__pinkieNight;
      return {
        writable: Object.getOwnPropertyDescriptor(window, '__pinkieNight')?.writable,
        nativeAlias: Boolean(bridge && window.Pinkie?.night === bridge),
        night: bridge?.on,
      };
    };
    const initialOwner = currentOwner();
    const events = [];
    const mark = (event) => {
      const controller = theme();
      events.push({
        ms: Math.round(performance.now()), event,
        light: queries[0].matches, dark: queries[1].matches,
        sameTheme: controller === initialTheme, mode: controller?.mode,
        themeAttribute: root.getAttribute('data-theme-mode'),
        nightAttribute: root.hasAttribute('data-pinkie-night'),
      });
      if (events.length > 48) events.shift();
    };
    queries.forEach((query) => query.addEventListener('change', (event) => {
      mark(event.media + ':' + event.matches);
    }));
    initialTheme?.subscribe?.(() => mark('core:publish'));
    addEventListener('pinkie:night', (event) => mark('pinkie:night:' + event.detail));
    new MutationObserver((records) => {
      records.forEach((record) => mark('attr:' + record.attributeName + ':was=' + record.oldValue));
    }).observe(root, {
      attributes: true, attributeOldValue: true,
      attributeFilter: ['data-theme-mode', 'data-pinkie-night'],
    });
    window.__b82Trace = () => {
      mark('snapshot');
      return {initialOwner, currentOwner: currentOwner(), events};
    };
    mark('armed');
  });
}

async function withThemeTrace(page, phase, check) {
  try {
    return await check();
  } catch (error) {
    const trace = await page.evaluate(() => window.__b82Trace?.()).catch(() => null);
    console.error('[B82 theme trace]', JSON.stringify({phase, trace}));
    throw error;
  }
}

async function waitForSystemTheme(page, dark, action) {
  const timeout = 5000;
  const latch = await page.evaluateHandle((expectedDark) => {
    const root = document.documentElement;
    const media = matchMedia('(prefers-color-scheme: dark)');
    let resolveWait;
    let timer;
    let closed = false;
    const check = () => {
      if (resolveWait && media.matches === expectedDark
        && root.getAttribute('data-theme-mode') === (expectedDark ? 'dark' : 'light')
        && root.hasAttribute('data-pinkie-night') === expectedDark) finish(true);
    };
    const observer = new MutationObserver(check);
    const finish = (matched = false) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      observer.disconnect();
      media.removeEventListener('change', check);
      resolveWait?.(matched);
      resolveWait = undefined;
    };
    media.addEventListener('change', check);
    observer.observe(root, {attributes: true, attributeFilter: ['data-theme-mode', 'data-pinkie-night']});
    return {
      wait(ms) {
        if (closed) return false;
        return new Promise((resolve) => {
          resolveWait = resolve;
          timer = setTimeout(finish, ms);
          // Events may have settled while the action was in flight. Check the
          // current triple, not a previously matching, possibly stale snapshot.
          check();
        });
      },
      finish,
    };
  }, dark);
  let timer;
  try {
    // Arm before changing the page; only acknowledged actions start the budget.
    // The page's own clock keeps the budget: on a loaded CI machine the answer can
    // take seconds to come back although the page settled in milliseconds. The
    // guard here only catches a page that stopped answering.
    await action();
    const expired = new Promise((resolve) => { timer = setTimeout(resolve, timeout * 6, false); });
    const matched = await Promise.race([expired, latch.evaluate((box, ms) => box.wait(ms), timeout)]);
    if (!matched) {
      throw new Error('B82: system ' + (dark ? 'dark' : 'light') + ' did not converge within ' + timeout + 'ms');
    }
  } finally {
    clearTimeout(timer);
    await latch.evaluate((box) => box.finish()).catch(() => {});
    await latch.dispose().catch(() => {});
  }
}

test('B82 真页面：跟随系统时深浅色实时同步；保存浅色时系统切深色不跟', {timeout: 300_000}, async (t) => {
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  let server = null;
  t.after(async () => {
    try { await server?.close(); }
    finally { installed.cleanup(); }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});

  for (const engine of ['chromium', 'webkit']) {
    await t.test(engine, async (st) => {
      let browser;
      try { browser = await launchRealBrowser(engine); }
      catch (err) { st.skip(`${engine} 起不来：${err.message.split('\n')[0]}`); return; }
      try {
        if (engine === 'chromium') {
          await st.test('等待浅色不依赖动画帧，且不能在属性切换前通过', async () => {
            // 只在独立空白页模拟无动画帧，不改下面真实页面的时钟或配色控制器。
            const probe = await browser.newPage({colorScheme: 'light'});
            try {
              await probe.evaluate(() => {
                window.requestAnimationFrame = () => 0;
                document.documentElement.setAttribute('data-theme-mode', 'dark');
              });
              await waitForSystemTheme(probe, false, () => probe.evaluate(() => {
                setTimeout(() => document.documentElement.setAttribute('data-theme-mode', 'light'), 100);
              }));
              assert.equal(await themeAttr(probe), 'light');
            } finally { await probe.close(); }
          });
        }
        const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, SCENE, 'day', {initScript: savedThemeMode('system')});
        try {
          await st.test('正例：themeMode=system，系统切深色再切回浅色', () => withThemeTrace(page, 'system', async () => {
            await page.waitForLoadState('load');
            await page.waitForFunction(
              () => typeof document.querySelector('openclaw-app-shell')?.context?.theme?.setMode === 'function',
              null, {timeout: 5000},
            );
            await armThemeTrace(page);
            await waitForSystemTheme(page, false, async () => {
              assert.equal(await switchThemeMode(page, 'system'), true, '通过原生配色控制器恢复跟随系统');
            });
            assert.equal(await night(page), false, '系统浅色 + 跟随系统：一开始不应是黑夜');

            let armed = await armNightEvent(page, true);
            await waitForSystemTheme(page, true, () => page.emulateMedia({colorScheme: 'dark'}));
            assert.deepEqual(await firedWithin(armed, 2000), {fired: true, detail: true}, '切到深色要发 pinkie:night(true)');

            armed = await armNightEvent(page, false);
            await waitForSystemTheme(page, false, () => page.emulateMedia({colorScheme: 'light'}));
            assert.deepEqual(await firedWithin(armed, 2000), {fired: true, detail: false}, '切回浅色要发 pinkie:night(false)');

            assert.deepEqual(pageErrors, [], '页面不能报错');
          }));

          await st.test('反例：themeMode=light，系统切深色不跟', () => withThemeTrace(page, 'fixed-light', async () => {
            // 配色从 system 换成 light 会让 laolao-night.js 发一次 pinkie:night(false)，收到它才说明页面确实按 light 重读了
            // 此时系统仍是浅色。复用事件等待，避免后台页没有动画帧时误报超时。
            await waitForSystemTheme(page, false, async () => {
              const reread = await armNightEvent(page);
              assert.equal(await switchThemeMode(page, 'light'), true, '要能通过原生配色控制器改成浅色，否则反例测不到真实路径');
              assert.deepEqual(await firedWithin(reread, 2000), {fired: true, detail: false}, '改存浅色后页面要重读配色');
            });
            assert.equal(await night(page), false);

            const armed = await armNightEvent(page);
            await page.emulateMedia({colorScheme: 'dark'});
            assert.deepEqual(await firedWithin(armed, 1500), {fired: false}, '保存浅色时不应因系统外观发 pinkie:night');
            assert.equal(await night(page), false, '保存浅色时系统切深色不能打上 data-pinkie-night');
            assert.equal(await themeAttr(page), 'light', '保存浅色时原生界面也不能跟着系统切成深色');
            assert.deepEqual(pageErrors, [], '页面不能报错');
          }));
        } finally { await context.close(); }
      } finally { await browser.close(); }
    });
  }
});
