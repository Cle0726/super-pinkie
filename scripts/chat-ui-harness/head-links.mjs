// 仅在隔离回放中显式打开。两个兼容样式表都由桌面入口放在 head 下。
// 如果另一个宿主把它们挂在正文，维持原样。
export function limitLegacyLinkSearch(doc = document) {
  const legacy = /laolao-(?:run-status|tool-stream)\.css/;
  if (
    [...doc.querySelectorAll("link[href]")].some(
      (link) => legacy.test(link.getAttribute("href")) && link.parentElement !== doc.head,
    )
  )
    return 0;
  let changed = 0;
  function visit(rules) {
    for (const rule of rules) {
      if (rule.cssRules) visit(rule.cssRules);
      const selector = rule.selectorText;
      if (!selector?.includes(":has(link") || !legacy.test(selector)) continue;
      rule.selectorText = selector.replaceAll(":has(link", ":has(> head > link");
      if (rule.selectorText !== selector) changed++;
    }
  }
  for (const sheet of doc.styleSheets) visit(sheet.cssRules);
  return changed;
}
