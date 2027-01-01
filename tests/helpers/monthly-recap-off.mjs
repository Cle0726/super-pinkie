// 每月 1–7 日，首页会多读一次「上月回顾」（pinkie.recap.month）。
// 只放行固定读取的夹具因此会月初红、其余日子绿。回顾不是它们要测的东西，
// 所以启动前用产品自己的「回顾卡：关」关掉；没列出来的读取照样算失败。
export const RECAP_PREFS_KEY = 'pinkie.recap.prefs';

export async function turnOffMonthlyRecap(page) {
  await page.evaluate(key => {
    const prefs = JSON.parse(localStorage.getItem(key) || '{}');
    localStorage.setItem(key, JSON.stringify({...prefs, off: true}));
  }, RECAP_PREFS_KEY);
}
