// One release default. Invalid overrides fail closed, including empty strings.
export const DEFAULT_PC_DUET = false;
// An unexpected resident-driver exit disables experiments until restart.
// Do not treat a rejected target, a user pause or a normal idle exit as a crash.
let failed = false;
export function disablePcDuet() { failed = true; }
export function pcDuetEnabled(env = process.env) {
  if (failed) return false;
  try {
    const value = env.PINKIE_PC_DUET;
    return value === undefined ? DEFAULT_PC_DUET : value === '1';
  } catch { return false; }
}
export const DUET_OFF = '电脑并行操控未开启。未执行，不改用前台、脚本或剪贴板。';
export function requireDuet() {
  if (!pcDuetEnabled()) throw Error(DUET_OFF);
}

// Only fall back during capability selection, before any action is sent.
// A lost write receipt must never trigger a second input or file creation.
export function duetPlan(select) {
  if (!pcDuetEnabled()) return;
  try { return select(); } catch { return; }
}
