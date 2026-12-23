const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');


test('only the Windows multi-page today header reserves the page-close hit area', async () => {
  const {skinRule}=await import('./helpers/native-skin-style.mjs');
  const rule=await skinRule('html[data-pinkie-platform="windows"] #pinkie-study-desk.pk-ink:not([data-pages="1"]) .desk-page[data-view="today"] .desk-date-row','padding-right');
  assert.equal(rule.decl['box-sizing'],'border-box');
  assert.equal(rule.decl['padding-right'],'42px');
  for(const property of ['animation','opacity','filter']) assert.ok(!Object.keys(rule.decl).some(key=>key.startsWith(property)));
  assert.notEqual(rule.decl.display,'none');
});
