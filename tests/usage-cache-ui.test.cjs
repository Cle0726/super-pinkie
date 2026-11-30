const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const js = fs.readFileSync('ui/injections/laolao-usage-cache.js', 'utf8');
class El {
  constructor(tag) { this.tag = tag; this.children = []; this.style = {}; this.attrs = {}; this.textContent = ''; }
  append(...xs) { this.children.push(...xs); }
  replaceChildren(...xs) { this.children = xs; }
  setAttribute(k,v) { this.attrs[k] = v; }
  querySelector(s) { return this.children.find(x => '.' + x.className === s) || null; }
  text() { return this.textContent + this.children.map(x => x.text()).join(' '); }
}
function harness() {
  const window = {Pinkie:{}};
  vm.runInNewContext(js, {window, document:{createElement: tag => new El(tag)}});
  return window.Pinkie.usageCache;
}
test('展示按模型和合计命中率', () => {
  const api = harness(); const page = new El('page');
  page.usageResult = {aggregates:{byModel:[{provider:'p',model:'high',totals:{input:20,cacheRead:70,cacheWrite:10}},{model:'low',totals:{input:100,cacheRead:0,cacheWrite:0}}]}};
  api.render(page); let panel = page.children[0];
  assert.match(panel.text(), /合计命中率 35\.0%/); assert.match(panel.text(), /p \/ high/);
  assert.match(panel.text(), /总输入 100 · 缓存命中 70 · 缓存写入 10/);
  assert.match(panel.text(), /这个模型几乎没命中缓存/);
  assert.equal(panel.children[2].children[2].children[0].style.width, '70%');
  page.usageResult = {aggregates:{byModel:[{model:'missing',totals:{input:2}}]}};
  api.render(page); assert.equal(page.children.length,1); assert.match(panel.text(), /合计命中率 —/); assert.doesNotMatch(panel.text(), /几乎没命中/);
  page.usageResult = null; api.render(page); assert.match(panel.text(), /暂无缓存用量数据/);
});
test('复用原生更新生命周期', () => {
  const api = harness(); class Page extends El { constructor(){ super('page'); this.called=0; } updated(){this.called++;} }
  api.install(Page); const p = new Page(); p.updated(); assert.equal(p.called,1); assert.match(p.text(), /缓存命中/);
  assert.doesNotMatch(js, /\bfetch\s*\(|gwRequest|setInterval|MutationObserver/);
});
test('日夜文字与色块对比度', () => {
  const css = fs.readFileSync('ui/injections/laolao-usage-cache.css','utf8');
  const rules = [...css.matchAll(/(?:^|\n)([^{}]+)\s*\{([^{}]*--cache-bg:[^{}]+)\}/g)];
  assert.equal(rules.length, 4);
  const luminance = hex => { const c=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4); return .2126*c[0]+.7152*c[1]+.0722*c[2]; };
  for (const [,selector,body] of rules) {
    const vals=Object.fromEntries([...body.matchAll(/--cache-(bg|text|muted|hit|miss):\s*(#[a-f\d]{6})/gi)].map(x=>[x[1],x[2]]));
    for (const [key,min] of [['text',4.5],['muted',4.5],['hit',3],['miss',3]]) {
      const a=luminance(vals.bg), b=luminance(vals[key]); const ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
      assert.ok(ratio >= min, `${selector} ${key}: ${ratio}`);
    }
  }
});
