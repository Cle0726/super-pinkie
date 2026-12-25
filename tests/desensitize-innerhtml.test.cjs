// P1: run the actual packaged native boot in Chromium. A textarea escape
// must remain inert plain text in live input, stored draft and model result.
const test = require('node:test');
const assert = require('node:assert/strict');
const {openFixture} = require('./helpers/native-desensitize.cjs');
let browser;
test.before(async () => { browser = await (await import('../tools/study-desk/harness.mjs')).playwright().chromium.launch({headless: true}); });
test.after(async () => { await browser?.close(); });
async function openWith(options) {
  const {page, errors} = await openFixture(browser, options);
  try {
    const result = await page.locator('#laolao-desensitize-pop').evaluate(pop => ({
      html: pop.innerHTML, src: pop.querySelector('#ds-src').value,
      tgt: pop.querySelector('#ds-tgt').value,
      resultDisplay: pop.querySelector('#ds-result').style.display,
      escaped: !!pop.querySelector('img[onerror],svg[onload]'),
      pwned: !!(window.__pwnedSrc || window.__pwnedTgt),
      textareaCount: pop.querySelectorAll('textarea').length,
    }));
    assert.deepEqual(errors, []);
    return result;
  } finally { await page.close(); }
}
const SRC_ATTACK = '</textarea><img src=x onerror="window.__pwnedSrc=1">';
const TGT_ATTACK = '</textarea><svg onload="window.__pwnedTgt=1"></svg>';
test('输入框原文里的 </textarea> 不会跳出浮窗的 textarea', async () => {
  const pop = await openWith({live: SRC_ATTACK});
  assert.ok(!pop.html.includes(SRC_ATTACK));
  assert.ok(!/onerror|<img/i.test(pop.html));
  assert.equal(pop.textareaCount, 2);
  assert.equal(pop.src, SRC_ATTACK);
  assert.equal(pop.escaped || pop.pwned, false);
});
test('localStorage 里存的模型改写结果不会跳出 textarea', async () => {
  const pop = await openWith({draftTgt: TGT_ATTACK});
  assert.ok(!pop.html.includes(TGT_ATTACK));
  assert.ok(!/onload/i.test(pop.html));
  assert.equal(pop.tgt, TGT_ATTACK);
  assert.equal(pop.resultDisplay, 'flex');
  assert.equal(pop.escaped || pop.pwned, false);
});
test('普通文字照常回填：输入框优先，没有就用草稿', async () => {
  const plain = await openWith({live: '  a & b < c  ', draftSrc: '旧草稿', draftTgt: ''});
  assert.equal(plain.src, 'a & b < c');
  assert.equal(plain.tgt, '');
  assert.equal(plain.resultDisplay, 'none');
  const draft = await openWith({draftSrc: '旧草稿', draftTgt: '改好的话'});
  assert.equal(draft.src, '旧草稿');
  assert.equal(draft.tgt, '改好的话');
});
