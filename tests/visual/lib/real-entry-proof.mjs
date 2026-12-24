import fs from 'node:fs';
import path from 'node:path';

export async function verifyRealPageEntries(page, repoRoot) {
  // K6 intentionally retires injection tags. Prove every remaining declared
  // entry is present, rather than weakening a fixed historical count whenever
  // a stylesheet/script migrates into the native bundle. Hashes are stamped
  // by bundle.py; compare the exact resource path, including parked vendors.
  const fragment = fs.readFileSync(path.join(repoRoot, 'ui/injections/laolao-head.fragment.html'), 'utf8');
  const expectedEntries = [...fragment.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["'][^>]*>/gi)]
    .map(match => new URL(match[1], 'https://pinkie-fixture.invalid/').pathname);
  if (!expectedEntries.length || new Set(expectedEntries).size !== expectedEntries.length) {
    throw new Error('Invalid or empty shared UI head entry inventory');
  }
  const proof = await page.evaluate(expected => {
    const resources = performance.getEntriesByType('resource').map((r) => r.name);
    const hasOpenClawIndex = resources.some((name) => /\/assets\/index-[^/?#]+\.js/i.test(name));
    const hasOpenClawChatPage = resources.some((name) => /\/assets\/chat-page-[^/?#]+\.js/i.test(name));
    const laolaoTags = document.querySelectorAll('script[src*="laolao-"], link[href*="laolao-"]').length;
    const onSettingsRoute = String(location.pathname || '').startsWith('/settings');
    const installedEntries = new Set([...document.querySelectorAll('script[src], link[href]')]
      .map(node => new URL(node.getAttribute('src') ?? node.getAttribute('href'), location.href).pathname));
    const missingEntries = expected.filter(entry => !installedEntries.has(entry));
    return {
      definedApp: Boolean(customElements.get('openclaw-app')),
      hasAppEl: Boolean(document.querySelector('openclaw-app')),
      hasChatPane: Boolean(document.querySelector('openclaw-chat-pane')),
      onSettingsRoute,
      hasFakeSkeleton: Boolean(document.querySelector('#m5-sidebar, .m5-shell, .m5-stage')),
      hasOpenClawIndex,
      hasOpenClawChatPage,
      laolaoTags,
      missingEntries,
    };
  }, expectedEntries);
  if (!proof.definedApp || !proof.hasAppEl || (!proof.hasChatPane && !proof.onSettingsRoute)) {
    throw new Error(`Real OpenClaw Control UI did not mount: ${JSON.stringify(proof)}`);
  }
  if (proof.hasFakeSkeleton) {
    throw new Error(`Detected forbidden handwritten skeleton DOM: ${JSON.stringify(proof)}`);
  }
  if (!proof.hasOpenClawIndex || !proof.hasOpenClawChatPage) {
    throw new Error(`Real OpenClaw runtime chunks were not loaded: ${JSON.stringify(proof)}`);
  }
  if (proof.missingEntries.length) {
    throw new Error(`Missing declared Pinkie UI entries: ${proof.missingEntries.join(', ')}`);
  }
  return proof;
}
