// Extract only the settings owner from the shipped control-ui CSS for sparse
// fixtures. Do not mount unrelated global skin rules in these isolated pages.
import {controlStyles} from '../../tools/study-desk/control-assets.mjs';

export async function settingsUserStyles(page) {
  const css = await controlStyles('#pinkie-native-user-settings');
  return page.evaluate(css => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    const owns = selector => /#(?:laolao|pinkie-native)-user-settings\b|\[data-pinkie-user-settings(?:=|\])|\.config-view-toggle(?:\s|\b).*\.(?:page-title|qs-segmented__btn)/.test(selector);
    const select = rules => Array.from(rules).flatMap(rule => {
      if (rule.selectorText) return owns(rule.selectorText) ? [rule.cssText] : [];
      if (rule.cssRules) {
        const nested = select(rule.cssRules);
        if (nested.length) return [rule.cssText.split('{', 1)[0] + '{' + nested.join('\n') + '}'];
      }
      return [];
    });
    const owner = select(sheet.cssRules);
    if (!owner.some(rule => rule.includes('.pinkie-user-settings__card'))) throw Error('内核样式缺少常用设置卡');
    return owner.join('\n');
  }, css);
}
