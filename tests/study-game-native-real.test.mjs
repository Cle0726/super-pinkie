import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('学习台由内核提供游戏功能', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const {context, page} = await openRealScenePage(browser, server.origin, 'home-learning', 'day');
  try {
    const result = await page.evaluate(() => {
      const apis = {
        Game: ['open', 'hud', 'goBack'],
        GameFx: ['cinematic', 'settings', 'ensure'],
        GameExam: ['bossSettle', 'report'],
        GameSig: ['start', 'frame', 'destroy'],
        GameWorld: ['layout'],
        GameShop: ['preview'],
        GamePractice: ['openSet', 'startPoint', 'letterChoices'],
        GameStage: ['create', 'actionButton'],
        GameBattle: ['attach', 'arena', 'monsterEnemy', 'ultThreshold'],
        Loadout: ['current', 'hit', 'burst', 'result'],
      };
      const missing = Object.entries(apis).flatMap(([name, methods]) =>
        methods.filter(method => typeof window['__pinkie' + name]?.[method] !== 'function'));
      const legacy = performance.getEntriesByType('resource').filter(r =>
        /laolao-game-(fx|exam(?:-forms|-hall|-review)?|sig|battle|world|hud|shop|practice|stage|loadout|demo)\.js/.test(r.name));
      const material = 'A — Exit\nB — Entrance\nA – duplicate A\nC: Lift\nD) No smoking\n说明文字\nE．全角句点不算';
      const letters = window.__pinkieGamePractice.letterChoices(material).map(row => row.letter);
      const {presets, presetTiming} = window.__pinkieGameFx;
      const timed = presets.filter(id => presetTiming[id] > 0);
      return {missing, letters, legacy: legacy.length, timed};
    });
    assert.deepEqual(result, {missing: [], letters: ['A', 'B', 'C', 'D'], legacy: 0,
      timed: ['burst', 'slash', 'spell', 'curtain', 'ink', 'warp', 'rain', 'stamp', 'beam']});
  } finally {
    await context.close();
  }
});
