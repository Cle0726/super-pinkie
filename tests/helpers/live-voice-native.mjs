import '../visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../visual/lib/real-harness.mjs';

export async function verifyNativeLiveVoice(t) {
  const ui = installRealControlUi();
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir, ports:[0]});
  assert.notEqual(server.port, 18789);
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const isolated = {async newContext(options) {
    const context = await browser.newContext(options);
    await context.route('**/*', route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
    await context.routeWebSocket('**/*', socket => socket.close());
    return context;
  }};
  const {context, page, pageErrors} = await openRealScenePage(isolated, server.origin, 'long-conversation', 'day');
  t.after(() => context.close());
  await page.setViewportSize({width:820,height:700});
  const draft = page.locator('openclaw-chat-pane .agent-chat__composer-combobox textarea').first();
  await draft.fill('合成草稿，永不发送');
  await page.evaluate(() => {
    const pane = document.querySelector('openclaw-chat-pane');
    // A plain object captures only the two native message handlers, never a
    // microphone, speech engine, external URL, or actual host request.
    const messages = [];
    const trace = window.voiceFixture = {messages, walks: [], clones: 0};
    Object.defineProperty(window, 'webkit', {configurable:true,value:{messageHandlers:{
      laolaoLiveVoice:{postMessage: msg => messages.push(['speech',msg])},
      laolaoNativeDictation:{postMessage: msg => messages.push(['dictation',msg])},
    }}});
    const walk = document.createTreeWalker.bind(document);
    document.createTreeWalker = (root,...args) => {
      if (root?.closest?.('.chat-group.assistant')) trace.walks.push(new Error().stack.split('\n').find(line => line.includes(location.origin))?.trim() || '');
      return walk(root,...args);
    };
    const clone = Node.prototype.cloneNode;
    Node.prototype.cloneNode = function (...args) {
      if (this.closest?.('.chat-group.assistant')) trace.clones++;
      return clone.apply(this,args);
    };
    trace.arm = voice => {
      const input = pane.querySelector('.agent-chat__composer-combobox textarea');
      if (voice) {
        input.dataset.laolaoVoiceDraft = '1';
        window.dispatchEvent(new Event('laolao:dictation-draft'));
      }
      // Only the capture listener is exercised: no click, submit, or send.
      const send = pane.querySelector('.chat-send-btn:not(.chat-send-btn--stop):not(.chat-send-btn--voice):not(.chat-send-btn--laolao-dictation)');
      if (!send || send.disabled) throw Error('synthetic composer send trigger unavailable');
      send.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}));
    };
    trace.appendReply = text => {
      const timestamp = pane.state.chatMessages.at(-1)?.timestamp || Date.now();
      pane.state.chatMessages = [...pane.state.chatMessages,
        {role:'user',content:[{type:'text',text:'合成问题'}],timestamp:timestamp+1},
        {role:'assistant',content:[{type:'text',text}],timestamp:timestamp+2,stopReason:'stop'}];
      pane.requestUpdate();
    };
  });
  // Exact same browser instrumentation in the quiet and voiced branch, so
  // the positive case demonstrates that the negative counter is not vacuous.
  const result = () => page.evaluate(() => ({messages:window.voiceFixture.messages, walks:window.voiceFixture.walks,clones:window.voiceFixture.clones}));
  await page.evaluate(() => window.voiceFixture.arm(false));
  assert.deepEqual(await result(),{messages:[['speech',{action:'stop'}]],walks:[],clones:0});
  await page.evaluate(() => window.voiceFixture.appendReply('普通合成回答'));
  await page.getByText('普通合成回答',{exact:true}).waitFor();
  await page.waitForTimeout(1100);
  const typed = await result();
  assert.deepEqual(typed.messages,[['speech',{action:'stop'}]]);
  assert.equal(typed.clones,0);

  await page.evaluate(() => window.voiceFixture.arm(true));
  const armed = await result();
  const speechWalks = armed.walks.slice(typed.walks.length);
  assert.ok(speechWalks.length>0,'dictated turn snapshots previous text');
  t.diagnostic(JSON.stringify({typedWalks:typed.walks,speechWalks}));
  assert.ok(speechWalks.every(site=>site && !typed.walks.includes(site)), 'typed renders never walk the voice snapshot callsite');
  assert.ok(speechWalks.every(site=>site.includes('/assets/')), 'voice snapshot is implemented by shipped native bundle, not legacy injection');
  assert.equal(await page.locator('script[src*="laolao-live-voice.js"]').count(),0);
  await page.evaluate(() => window.voiceFixture.appendReply('只念这条合成回答。'));
  await page.getByText('只念这条合成回答。',{exact:true}).waitFor();
  await page.waitForFunction(() => window.voiceFixture.messages.some(([,m])=>m.text));
  const voiced = await result();
  assert.deepEqual(voiced.messages.filter(([,m])=>m.text),[['speech',{text:'只念这条合成回答。'}]]);
  assert.equal(voiced.clones,0);
  assert.equal(await draft.inputValue(),'合成草稿，永不发送');
  assert.deepEqual(pageErrors,[]);
}
