// Startup-home greeting stream for real-page captures. real-harness.mjs installs this with
// context.addInitScript, so it runs inside the page and must stay self-contained.
// Sharing the page's seeded Math.random made the greeting's line depend on how many other
// scripts drew first, which a busy runner reorders (home-thinking-day 1.5% under load).
// Same LCG constants; its first draw is the shared stream's 5th, the smallest offset at which
// all five modes keep the line in their committed baselines at the frozen 19:58 (evening)
// clock. Test: tests/startup-home-greeting-seed-real.test.mjs.
export function installStartupHomeRandom() {
  let seed = 0x51505150;
  for (let i = 0; i < 4; i += 1) seed = (seed * 1664525 + 1013904223) >>> 0;
  window.__laolaoStartupHomeRandom = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
