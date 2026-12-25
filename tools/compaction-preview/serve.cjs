// Isolated preview of the locked Core's native compaction controller. No
// installed desktop app, real gateway, or user profile is ever used.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const port = Number(process.env.PORT || 5197);

async function main() {
  const {installRealControlUi, startRealUiServer} = await import('../../tests/visual/lib/real-harness.mjs');
  // The preview mutates only its own disposable UI tree, never the shared cache.
  const previous = process.env.PINKIE_REAL_UI_NO_CACHE;
  process.env.PINKIE_REAL_UI_NO_CACHE = '1';
  let installed;
  try { installed = installRealControlUi({repoRoot: root}); }
  finally {
    if (previous === undefined) delete process.env.PINKIE_REAL_UI_NO_CACHE;
    else process.env.PINKIE_REAL_UI_NO_CACHE = previous;
  }
  let server;
  try {
    const index = path.join(installed.controlUiDir, 'index.html');
    // Mixed-stack ownership: park the old script in the disposable preview so
    // the actual packaged native controller owns the events. Works unchanged
    // when the old injection is eventually removed from Product.
    const html = fs.readFileSync(index, 'utf8').replace(/<script\b[^>]*\bsrc=["'][^"']*\/laolao-context-compact\.js(?:\?[^"']*)?["'][^>]*>\s*<\/script>/gi, '');
    fs.writeFileSync(index, html.replace('</head>', '<script defer src="/__compaction-preview-controls.js"></script></head>'));
    fs.writeFileSync(path.join(installed.controlUiDir, '__compaction-preview-controls.js'), `(() => {
      const bar = document.createElement('div');
      bar.id = 'compaction-preview-controls';
      bar.style.cssText = 'position:fixed;right:12px;top:84px;z-index:2147483647;display:flex;gap:6px;padding:8px;background:#fff;color:#222;border-radius:8px';
      let operationId = 0;
      const emit = (phase, extra = {}) => {
        const sessionKey = window.__fake?.SK;
        if (!sessionKey || !window.__laolaoContextCompact) return;
        if (phase === 'start') operationId++;
        window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail:{event:'session.operation',payload:{sessionKey,operation:'compact',phase,operationId:'preview-'+operationId,...extra}}}));
      };
      for (const [label, action] of [
        ['开始', () => emit('start')],
        ['完成', () => emit('end', {completed:true,tokensBefore:182000,tokensAfter:24000})],
        ['失败', () => emit('end', {completed:false})],
        ['昼/夜', () => { const root = document.documentElement; const mode = root.hasAttribute('data-pinkie-night') ? 'light' : 'dark'; window.__pinkieNight?.setMode?.(mode); root.setAttribute('data-theme-mode', mode); root.toggleAttribute('data-pinkie-night', mode === 'dark'); }],
      ]) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
        button.style.cssText = 'font:12px system-ui;padding:4px 8px;color:#222';
        button.addEventListener('click', action); bar.append(button);
      }
      document.body.append(bar);
    })();`, 'utf8');
    server = await startRealUiServer({...installed, repoRoot: root, ports: [port]});
    const cleanup = async () => { await server.close(); installed.cleanup(); };
    process.once('SIGINT', () => { void cleanup().then(() => process.exit(0)); });
    process.once('SIGTERM', () => { void cleanup().then(() => process.exit(0)); });
    console.log('compaction preview on '+server.origin+'/chat?harnessSession=active&session=agent:project:dashboard:preview');
  } catch (error) {
    await server?.close();
    installed.cleanup();
    throw error;
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
