import assert from 'node:assert/strict';
import {after} from 'node:test';
import {installRealControlUi, launchRealBrowser, startRealUiServer} from '../visual/lib/real-harness.mjs';

let fixture;
async function start() {
  const ui = installRealControlUi();
  let server;
  try {
    server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir, ports: [0]});
    const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    return {server, browser, ui};
  } catch (error) {
    try { await server?.close(); } finally { ui.cleanup(); }
    throw error;
  }
}

after(async () => {
  if (!fixture) return;
  const {browser, server, ui} = await fixture;
  try { await browser.close(); } finally { try { await server.close(); } finally { ui.cleanup(); } }
});

// The real skills route supplies the app context and the lazy-loaded Lit owner.
// Keep the data and every RPC local to a fresh browser context.
export async function nativeSkillsPage(t, mode = 'project', {lateRoute = false} = {}) {
  const {browser, server} = await (fixture ??= start());
  const context = await browser.newContext({locale:'zh-CN', reducedMotion:'reduce', serviceWorkers:'block'});
  t.after(() => context.close());
  await context.route(url => url.origin !== server.origin, route => route.abort());
  await context.addInitScript(mode => {
    localStorage.setItem('laolao:active-mode', mode);
    localStorage.setItem('pinkie.motion.reduce.v1', '1');
  }, mode);
  const page = await context.newPage();
  const query = '?harnessSession=active&session=agent:' + mode + ':main';
  await page.goto(server.origin + (lateRoute ? '/chat' : '/skills') + query, {waitUntil:'domcontentloaded'});
  if (lateRoute) {
    await page.locator('.chat-thread').first().waitFor({state:'attached'});
    assert.equal(await page.locator('.pk-skill-install').count(), 0);
    await page.evaluate(query => {
      history.pushState({}, '', '/skills' + query);
      dispatchEvent(new PopStateEvent('popstate'));
    }, query);
  }
  await page.locator('openclaw-skills-page pk-skill-install-card .pk-skill-install').waitFor();
  return page;
}

export async function populateSkills(page, {agents, skills = [], connected = true}) {
  await page.locator('openclaw-skills-page').evaluate(async (el, data) => {
    el.routeData = {connected:data.connected, agentsList:{agents:data.agents,defaultId:data.agents[0]?.id}, selectedAgentId:null,
      report:{skills:data.skills}, error:null};
    await el.updateComplete;
  }, {agents, skills, connected});
}

export const localSkill = name => ({
  name, skillKey:name, description:name, source:'workspace', eligible:true,
  disabled:false, missing:{bins:[],anyBins:[],env:[],config:[],os:[]}, install:[],
  requirements:{bins:[],anyBins:[],env:[],config:[],os:[]}, configChecks:[],
});
