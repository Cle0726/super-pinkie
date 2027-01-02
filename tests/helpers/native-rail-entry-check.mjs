// Use an actual compiled Control UI and synthetic gateway. No handwritten rail.
import fs from 'node:fs';
import path from 'node:path';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../visual/lib/real-harness.mjs';

export const ENTRY_ORDER = ['pinkie-night-rail-entry', 'pinkie-laser-rail-entry', 'laolao-browser-workspace-entry', 'pinkie-party-entry', 'pinkie-roundtable-entry', 'pinkie-power-entry'];
export const ENTRY_NOTICE = '这个模式还在开发中，碧琪先陪你在这里聊吧。';

export async function withNativeRail(run, {scene = 'home-learning', theme = 'day'} = {}) {
  const installed = installRealControlUi();
  let server, browser, session;
  try {
    const controlUiDir = path.join(installed.runDir, 'native-rail-entries');
    fs.cpSync(installed.controlUiDir, controlUiDir, {recursive: true});
    const index = path.join(controlUiDir, 'index.html');
    fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace(/<script\b[^>]*\bsrc=["'][^"']*laolao-(?:party|roundtable)-entry\.js[^"']*["'][^>]*>\s*<\/script>/gi, ''));
    server = await startRealUiServer({...installed, controlUiDir, ports: [0]});
    browser = await launchRealBrowser();
    session = await openRealScenePage(browser, server.origin, scene, theme, {withHistory: true});
    await session.page.waitForSelector('#pinkie-party-entry', {state: 'attached'});
    await session.page.waitForSelector('#pinkie-roundtable-entry', {state: 'attached'});
    await session.page.waitForSelector('#pinkie-appearance-entry');
    return await run(session, server.origin);
  } finally {
    try { await session?.context.close(); } finally {
      try { await browser?.close(); } finally {
        try { await server?.close(); } finally { installed.cleanup(); }
      }
    }
  }
}
