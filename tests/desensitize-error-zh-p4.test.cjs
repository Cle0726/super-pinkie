// P4: actual compiled native desensitize controller must localize errors and
// send only closed diagnostic categories to console; no provider payload.
const test = require('node:test');
const assert = require('node:assert/strict');
const {openFixture} = require('./helpers/native-desensitize.cjs');

let browser;
test.before(async () => { browser = await (await import('../tools/study-desk/harness.mjs')).playwright().chromium.launch({headless: true}); });
test.after(async () => { await browser?.close(); });

async function runRewrite(error) {
  const {page, warnings, errors} = await openFixture(browser, {error});
  try {
    await page.locator('#ds-src').fill('合成测试输入');
    await page.locator('#ds-run').click();
    await page.waitForFunction(() => document.getElementById('ds-status').textContent.startsWith('失败'));
    assert.deepEqual(errors, []);
    return {status: await page.locator('#ds-status').textContent(), warnings};
  } finally { await page.close(); }
}
function assertCategory(warnings, category, raw) {
  const diagnostic = warnings.filter(line => line.includes('[pinkie-desensitize] 改写失败'));
  assert.deepEqual(diagnostic, ['[pinkie-desensitize] 改写失败 ' + category]);
  assert.ok(warnings.every(line => !line.includes(raw)), '原异常体不得写入日志');
}
const ENGLISH_SENTENCE = /[A-Za-z]{3,}(?:[\s:_-]+[A-Za-z]{2,})+/;
test('网关超时：状态行显示中文，日志仅 timeout 类别', async () => {
  const {status, warnings} = await runRewrite('gateway timeout');
  assert.match(status, /^失败：/);
  assert.doesNotMatch(status, /gateway|timeout/i);
  assert.match(status, /[\u3400-\u9fff]/);
  assertCategory(warnings, 'timeout', 'gateway timeout');
});
test('网关没连上：不显示 gateway socket unavailable', async () => {
  const {status, warnings} = await runRewrite('gateway socket unavailable');
  assert.doesNotMatch(status, ENGLISH_SENTENCE);
  assert.match(status, /连上/);
  assertCategory(warnings, 'network', 'gateway socket unavailable');
});
test('上游模型 4xx/5xx：状态码保留，英文错误体不上界面或日志', async () => {
  const raw = '上游模型响应异常 (429): {"error":{"message":"Resource has been exhausted (e.g. check quota).","code":429}}';
  const {status, warnings} = await runRewrite(raw);
  assert.match(status, /429/);
  assert.doesNotMatch(status, /Resource|exhausted|quota|[{}"]/);
  assertCategory(warnings, 'upstream', 'Resource has been exhausted');
});
test('Node 系统异常：只显示中文兜底', async () => {
  const raw = "ENOENT: no such file or directory, open 'C:/x/openclaw.json'";
  const {status, warnings} = await runRewrite(raw);
  assert.doesNotMatch(status, /ENOENT|no such file|openclaw/);
  assert.match(status, /[\u3400-\u9fff]/);
  assertCategory(warnings, 'redacted', raw);
});
// #1706 explicitly permits only known fixed local messages, not arbitrary
// provider Chinese: those may echo the private prompt or credential.
test('已知本地中文提示照原样显示，未知上游中文安全降级', async () => {
  for (const raw of ['模型无输出', '网关未连接', '网关未就绪']) {
    const {status, warnings} = await runRewrite(raw);
    assert.equal(status, '失败：' + raw);
    assertCategory(warnings, 'redacted', raw);
  }
  for (const raw of ['模型未返回改写内容', '合成用户私密信息，不可泄漏']) {
    const {status, warnings} = await runRewrite(raw);
    assert.equal(status, '失败：改写没有完成，请稍后再试');
    assert.ok(!status.includes(raw));
    assertCategory(warnings, 'redacted', raw);
  }
});
