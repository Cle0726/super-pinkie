import assert from "node:assert/strict";
import test from "node:test";
import { limitLegacyLinkSearch } from "./head-links.mjs";

test("只收窄两张旧表的检查，嵌套规则也生效，重复启用不再改写", () => {
  const rules = ["tool-stream", "run-status", "third-party"].map((name) => ({
    selectorText:
      ':where(html:not(:has(link[href*="laolao-' +
      name +
      '.css"]:not([disabled]):not([data-pinkie-parked])))) .test',
  }));
  const doc = { styleSheets: [{ cssRules: [{ cssRules: rules }] }], querySelectorAll: () => [] };
  const original = rules.map((r) => r.selectorText);
  assert.equal(limitLegacyLinkSearch(doc), 2);
  assert.equal(limitLegacyLinkSearch(doc), 0);
  for (let i = 0; i < 2; i++)
    assert.equal(rules[i].selectorText, original[i].replace(":has(link", ":has(> head > link"));
  assert.equal(rules[2].selectorText, original[2]);
});

test("正文中已有兼容样式时保留旧选择器", () => {
  const doc = {
    head: {},
    querySelectorAll: () => [{ parentElement: {}, getAttribute: () => "/laolao-tool-stream.css" }],
  };
  assert.equal(limitLegacyLinkSearch(doc), 0);
});
