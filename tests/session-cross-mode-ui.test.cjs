// 11-12 audit: sessions that live in another mode, as the sidebar and the cards show them.
// Source checks, plus the switcher's handler run on its own. The switch itself (transition,
// landing on the session) was not exercised in a real App.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const source = name => fs.readFileSync(path.join(__dirname, '../ui/injections', name), 'utf8');
const has = (text, piece, message) => assert.ok(text.includes(piece), message || piece);
const plain = value => JSON.parse(JSON.stringify(value));

test('a link to a session in another mode goes through the mode switcher, same-mode links stay with the sidebar',{timeout:90000},async t=>{
  const {nativeCardPage}=await import('./helpers/native-session-cards.mjs');
  const report={kind:'report',title:'合成报告',text:'核验正文'};
  const {page,card}=await nativeCardPage(t,{cards:[
    {...report,id:'cross',childKey:'agent:learning:pinkie-child:test',modeName:'学习模式'},
    {...report,id:'same',childKey:'agent:project:pinkie-child:test'},
    {...report,id:'consult',childKey:'agent:learning:pinkie-child:archived',consult:true,modeName:'学习模式'},
  ],parent:{parentKey:'agent:learning:parent',parentTitle:'合成来源'}});
  assert.match(await card('cross').locator('.pinkie-session-card__title').innerText(),/^学习模式 · /);
  assert.equal(await card('consult').locator('a').count(),0,'consult is archived and offers no link');
  assert.equal(await page.locator('.pinkie-session-parent').innerText(),'来自学习模式：合成来源');
  await card('cross').getByRole('link',{name:'去学习模式打开 ›'}).click();
  await card('same').getByRole('link',{name:'打开子会话 ›'}).click();
  assert.deepEqual(await page.evaluate(()=>window.cardProbe.navigations),[['cross','agent:learning:pinkie-child:test'],['same','agent:project:pinkie-child:test']]);
  has(source('laolao-sidebar.js'),'if(modeForSession(key)!==stateMode)return;','the sidebar itself still refuses other modes');
});

test('the mode switcher carries the exact requested key through the normal switch', () => {
  const switcher = source('laolao-mode-switcher.js');
  const start = switcher.indexOf('window.addEventListener("pinkie:open-session-in-mode", (event) => {');
  assert.ok(start > 0, 'handler present');
  const from = switcher.indexOf('(event) => {', start), end = switcher.indexOf('\n  });', from);
  const body = switcher.slice(from, end) + '\n  }';
  const run = (key, {active = 'project', switching = false} = {}) => {
    const calls = [];
    const handler = vm.runInNewContext('(' + body + ')', {
      String, switching, activeMode: () => active,
      modeIdForSession: k => ({main: 'chat', project: 'project', thinking: 'thinking', learning: 'learning'})[String(k).split(':')[1]] || null,
      modeById: id => ({id}), switchMode: (mode, _option, key) => calls.push(['switch', mode.id, key]),
      window: {__laolaoSidebar: {navigateSession: k => calls.push(['navigate', k])}},
    });
    handler({detail: {sessionKey: key}});
    return plain(calls);
  };
  assert.deepEqual(run('agent:thinking:pinkie-child:1'), [['switch', 'thinking', 'agent:thinking:pinkie-child:1']]);
  assert.deepEqual(run('agent:project:abc'), [['navigate', 'agent:project:abc']], 'same mode: plain navigation, no transition');
  assert.deepEqual(run('agent:thinking:x', {switching: true}), [], 'never interrupts a switch already playing');
  assert.deepEqual(run('agent:thinking:subagent:x'), []);
  assert.deepEqual(run('nonsense'), []);
  assert.deepEqual(run(undefined), []);
});

test('the sidebar marks a child that came from another mode and offers a way to the ones it sent away', () => {
  const list = source('laolao-session-list.js');
  has(list, "if (api.mode !== 'metre') for (const child of away) (awayBy[child.parentKey] ||= []).push(child);");
  has(list, "const origin = s.lineage?.cross ? MODE_SHORT[s.lineage.fromMode] : '';");
  has(list, "if (origin) link.append(el('span', 'pinkie-session-origin', origin));");
  has(list, "const away = !worker && !archived && api.mode !== 'metre' && s.away || [];", 'never on archived or persona rows, and not in Metre');
  has(list, "button('↗' + (away.length > 1 ? away.length : where),", 'one chip per row, so the title is never squeezed out (seen in a real render)');
  has(list, 'if (!phase && !s.unread && !s.away?.length) {', 'the chip takes the place of the time');
  has(list, "new CustomEvent('pinkie:open-session-in-mode', {detail: {sessionKey: child.key}})");
  has(list, "MODE_SHORT = {chat: '唠嗑', project: '项目', ideas: '想法', thinking: '想法', learning: '学习', unrestricted: '无限制'}", 'keys are the backend mode names');
  const css = source('laolao-sidebar-surface.css');
  for (const name of ['pinkie-session-origin', 'pinkie-session-away']) has(css, '.' + name + ' {');
});

// The installed native bridge is the same API session-cards uses. Compare it
// with the current mixed page before dropping the old head entry.
test('crew native A/B: pure counts, mode wording, five cap, rendered controls and no independent requests or polling', {timeout:240000}, async () => {
  const {checkNativeCrew}=await import('./helpers/native-crew-check.mjs');
  const evidence=await checkNativeCrew();
  assert.equal(evidence.length,2);
  for(const {theme,summary,diffPercent,diffPixels} of evidence){
    assert.deepEqual(summary.empty,{rows:[],busy:0,total:0,hidden:0,label:'',waiting:0});
    assert.equal(summary.nullTotal,0);
    assert.equal(summary.running,'碧琪分成 3 路在忙');
    assert.equal(summary.mixed.label,'碧琪分头在忙 · 2/4 回来了');
    assert.deepEqual(summary.mixed.rows.map(row=>row.key),['c','b','d','a']);
    assert.deepEqual([summary.mixed.busy,summary.mixed.waiting,summary.mixed.total],[2,1,4]);
    assert.equal(summary.done,'2 路都回来啦');
    assert.equal(summary.metreRunning,'3 个声部在奏');
    assert.equal(summary.metreMixed,'2 个声部 · 1 个已交回');
    assert.equal(summary.metreDone,'2 个声部都交回了');
    assert.deepEqual([summary.many.rows.length,summary.many.hidden,summary.many.total],[5,3,8]);
    if(diffPercent!==null)assert.ok(diffPercent<=0.1);
    console.log('crew',theme,diffPercent===null?'native-only after retirement':diffPixels+' / '+diffPercent+'%');
  }
});

test('crew balloons draw only from the family already fetched by session cards',{timeout:90000}, async t=>{
  const {nativeCardPage}=await import('./helpers/native-session-cards.mjs');
  const key='agent:project:dashboard:harness0001';
  const {page}=await nativeCardPage(t,{
    cards:[{kind:'report',id:'report',title:'合成报告',text:'完成',childKey:'agent:learning:away'}],
    family:{sessions:[{key:'local',label:'本地'},{key:'cross',label:'外地'},{key:'agent:project:subagent:persona',label:'角色'}],
      lineage:{children:{local:{parentKey:key,title:'本地'},cross:{parentKey:key,cross:true},archived:{parentKey:key},'agent:project:subagent:persona':{parentKey:key}},
        away:{'agent:learning:away':{parentKey:key,title:'他地',mode:'learning'},'agent:thinking:running':{parentKey:key,title:'进行',mode:'ideas'}},
        states:{local:{phase:'waiting'}}}}
  });
  const crew=page.locator('.pinkie-crew');
  await crew.waitFor();
  // Rendered status is derived from the same card/lineage list: an existing report
  // makes the away child done, missing/archived rows and personas are excluded.
  const states=await crew.locator('button').evaluateAll(nodes=>nodes.map(n=>[n.dataset.pinkieTooltip,n.getAttribute('aria-label')]));
  assert.equal(states.length,3);
  assert.ok(states.some(row=>row.join(' ').includes('本地')));
  assert.ok(states.some(row=>row.join(' ').includes('他地')));
  assert.ok(states.some(row=>row.join(' ').includes('进行')));
  assert.ok(!states.some(row=>/角色|外地|archived/.test(row.join(' '))));
  assert.match(await crew.innerText(),/1\/3/);
  await page.evaluate(()=>{const url=new URL(location.href);url.searchParams.set('session','agent:project:subagent:empty');history.replaceState(null,'',url);window.dispatchEvent(new Event('pinkie:session-selected'))});
  await crew.waitFor({state:'detached'});
  const {controlStyles} = await import('../tools/study-desk/control-assets.mjs');
  const css = await controlStyles('.pinkie-crew');
  assert.match(css, /html\[data-pinkie-reduce-motion\] \.pinkie-crew,\s*html\[data-pinkie-reduce-motion\] \.pinkie-crew \*\s*\{[^{}]*animation:\s*none(?:\s*!important)?(?:;|\})/);
});

test('the 临时 button no longer sits on top of the new-session shortcut', async () => {
  const {controlStyles} = await import('../tools/study-desk/control-assets.mjs');
  const css = await controlStyles('.pinkie-temp-entry');
  assert.match(css, /html \.sidebar :has\(>\s*\.pinkie-temp-entry\) \.sidebar-new-session:not\(\.sidebar-new-session--worktree\):{1,2}after\s*\{[^{}]*margin-right:\s*54px(?:\s*;|\s*\})/);
});

test('explicit cross-mode navigation resolves a child outside the listed page, and skips archived ones', async () => {
  const src = source('laolao-mode-switcher.js');
  const start = src.indexOf('const resolveTargetSession = '), end = src.indexOf('\n  };', start);
  const child = 'agent:project:pinkie-child:outside-the-page', defaultKey = 'agent:project:main';
  async function run(archived, found) {
    const rpc = async (method, params) => {
      if (method === 'sessions.list') return {sessions: [{key: defaultKey}]};
      if (method === 'sessions.resolve') {
        assert.equal(params.key, child);
        return {ok: found, ...(found ? {key: child} : {})};
      }
      assert.equal(method, 'pinkie.session.title.metadata');
      assert.equal(params.keys[0], child);
      return {rows: {[child]: {archived}}};
    };
    const resolve = vm.runInNewContext('(' + src.slice(start + 'const resolveTargetSession = '.length, end) + '\n  })', {
      window: {__laolaoSidebar: {gwRequest: rpc}}, agentIdForMode: id => id,
    });
    return resolve({id: 'project', sessionKey: defaultKey}, child);
  }
  assert.equal(await run(false, true), child);
  assert.equal(await run(true, true), null);
  assert.equal(await run(false, false), null);
});

test('the changed scripts are served under new cache names', async () => {
  const head = source('laolao-head.fragment.html');
  for (const name of ['laolao-session-list.js?v=@hash', 'laolao-mode-switcher.js?v=@hash']) has(head, name);
  assert.ok(!head.includes('laolao-session-cards.js?v=@hash'),'native owner has no separate injection cache key');
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-sidebar-surface.css');
});

// Clean-up from the same audit (duplicates seen on a real render of the chat page).
test('one day/night switch on the chat page, two different controls no longer share the name 思考强度, and dead art is gone', () => {
  has(source('laolao-sidebar.css'), 'html:has(#pinkie-night-rail-entry) .sidebar-shell__footer .laolao-sidebar-theme-toggle { display: none !important; }');
  const deep = source('laolao-deep-think.js');
  assert.equal(deep.includes('"选择思考强度"'), false, 'the model picker owns that name');
  has(deep, '"极致思考：让碧琪多想几轮再答"');
  has(source('laolao-model-picker.js'), 'pinkie-effort-trigger');
  const assets = path.join(__dirname, '../ui/assets');
  for (const id of ['chat', 'project', 'thinking', 'learning', 'unrestricted']) {
    assert.equal(fs.existsSync(path.join(assets, `laolao-mode-${id}.png`)), false, `${id}: the unreferenced 1.2 MB copy is not shipped`);
    assert.ok(fs.existsSync(path.join(assets, `laolao-mode-${id}-hd.png`)), `${id}: the picture in use stays`);
  }
});

// Native replacement for the shared nine-icon registry. Verify actual compiled
// code and the cold installed page, not a copy of the discontinued script.
test('the native icon set is one module, ready for its callers, and every entry keeps the original fallback', async (t) => {
  const {installRealControlUi, startRealUiServer, launchRealBrowser, openRealScenePage} = await import('./visual/lib/real-harness.mjs');
  const {createHash} = require('node:crypto');
  const installed = installRealControlUi();
  let server = null, browser = null, context = null;
  t.after(async () => {
    try { await context?.close(); }
    finally { try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } } }
  });
  server = await startRealUiServer({...installed, ports: [0]});
  browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  const opened = await openRealScenePage(browser, server.origin, 'sidebar-expanded', 'day');
  ({context} = opened);
  const {page, pageErrors, failedRequests} = opened;
  const icons = await page.evaluate(() => {
    const api = window.PinkieIcons;
    return {
      names: [...api.names],
      frozen: Object.isFrozen(api) && Object.isFrozen(api.names),
      markups: Object.fromEntries(api.names.map(name => [name, api.markup(name)])),
      nodes: Object.fromEntries(api.names.map(name => [name, api.node(name)?.outerHTML])),
      unknownMarkup: api.markup('nope'),
      unknownNode: api.node('nope') === null,
      nodeSource: api.node.toString(),
      markupName: api.markup.name,
    };
  });
  assert.deepEqual(icons.names, ['new-session', 'temp', 'search', 'works', 'moon', 'sun', 'wand', 'globe', 'more', 'party-space', 'roundtable', 'power-tuning', 'whiteboard']);
  assert.ok(icons.frozen);
  // SHA-256 hashes of the original nine markup strings at Product 61d4dc60, then the four rail-entry marks.
  const hashes = [
    'dcd9a1bf4e7105847431597d79c0272ec6e800f776d656c475b9352d186eb3dc',
    '4bcc5047cfd6635644178c1a8de26ae45ace6a9ff04fd6b13ace42841514ee05',
    'be24cbe3641ad4daac21170b0ec95c25e32df8d516c5500dea1426e21dec88aa',
    'd34f1fc2733571a8f3a190d941bbec06b2657978639ac47150a310b7d77f4b53',
    '2c6dd93b36e0b000e103f89dd445acb82b72ba553e5ec8c95ffec3992414f233',
    '60a2e17e633be772a688775d60957dc163e070d545aa8044057f854abaa86cf3',
    'b3e15995cf4deb0df9a6985a96cf5340e5d6c95351070102b763bee099c9322f',
    '250d8c36041c7e5071d82c000f68e5b5ad2827f4b1be9cd8f448bf46f4983ade',
    '09f8116cd11f06d7cb34c9913470f0a3908f7e0ee33c616d0f2da5e0651dcbc9',
    'f5a706241dbfe1b15ed3d1e28ec1a031a1633ce94c65b2cc5dad57bc2c910c6f',
    '801f8a6eec882d40ec3e02ea46be4dbb429f9b8ec8ad2bb5df0bb5f5c2234164',
    'ff2dc6a3fc7d7b76488683a312cd86d82877749910f5e18f81b2b8004c47ffe6',
    '0716ce6e1a05d3a5b5463752bd79f8de51538661004e35d587751cfbabcc14e1',
  ];
  for (const [index, name] of icons.names.entries()) {
    const svg = icons.markups[name];
    assert.ok(svg.startsWith(`<svg class="pinkie-ic" data-pinkie-ic="${name}" viewBox="0 0 24 24" aria-hidden="true">`) && svg.endsWith('</svg>'), name);
    assert.equal(/<img|href=|url\(|<script/i.test(svg), false, `${name} is plain inline line art`);
    assert.equal((svg.match(/<(g|svg)\b/g) || []).length, (svg.match(/<\/(g|svg)>/g) || []).length, `${name} is balanced`);
    assert.equal(createHash('sha256').update(svg).digest('hex'), hashes[index], `${name}: original SVG bytes`);
    assert.ok(icons.nodes[name]?.includes(`data-pinkie-ic="${name}"`), `${name}: real SVG node`);
  }
  assert.equal(icons.unknownMarkup, '');
  assert.equal(icons.unknownNode, true);
  // Exercise the actual compiled node method in a realm without document.
  // Supply its actual markup function binding from the byte-checked registry,
  // rather than reimplementing the function/guard under test.
  assert.match(icons.markupName, /^[A-Za-z_$][\w$]*$/);
  assert.equal(vm.runInNewContext('(' + icons.nodeSource + ')("search")', {
    [icons.markupName]: name => icons.markups[name] || '',
  }), null, 'no document: nothing to build, callers fall back');
  assert.equal(await page.locator('script[src*="laolao-icons.js"]').count(), 0);
  assert.ok(await page.locator('.sidebar-new-session > .pinkie-new-session-ic[data-pinkie-ic="new-session"]').count(), 'native registry available to cold new-session consumer');
  assert.ok(await page.locator('.pinkie-sidebar-entry--search [data-pinkie-ic="search"]').count(), 'cold search uses native icon');
  assert.ok(await page.locator('.pinkie-sidebar-entry--artifacts [data-pinkie-ic="works"]').count(), 'cold works uses native icon');
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(failedRequests, []);
  assert.doesNotMatch(source('laolao-head.fragment.html'), /laolao-icons\.js/);
  has(source('laolao-session-list.js'), "window.PinkieIcons?.node('search')||entryIcon(");
  has(source('laolao-session-list.js'), "window.PinkieIcons?.node('works')||entryIcon(");
  has(source('laolao-session-list.js'), "newSession.prepend(art);", 'the native plus is Lit-owned: it is hidden by CSS, never replaced');
  // Native Session Tools consumes the registry icon, and also has an
  // independent SVG fallback. The shipped registry is intentionally immutable:
  // use a second clean context where the owner slot is absent at boot, not a
  // mutation of the original registry.
  assert.equal(await page.locator('.pinkie-temp-entry [data-pinkie-ic="temp"]').count(),1);
  const fallback=await openRealScenePage(browser,server.origin,'sidebar-expanded','day',{
    initScript:()=>{Object.defineProperty(window,'PinkieIcons',{value:undefined,configurable:true})}
  });
  try{
    assert.equal(await fallback.page.evaluate(()=>window.PinkieIcons),undefined);
    const temp=fallback.page.locator('.pinkie-temp-entry');
    await temp.waitFor({state:'attached'});
    assert.equal(await temp.locator('svg').count(),1);
    assert.equal(await temp.locator('svg').getAttribute('stroke-dasharray'),'2.6 2.6');
    assert.equal(await temp.locator('circle').getAttribute('r'),'8');
    assert.deepEqual(fallback.pageErrors,[]);assert.deepEqual(fallback.failedRequests,[]);
  }finally{await fallback.context.close();}
  has(source('laolao-sidebar.js'), "else if (button.textContent !== icon) button.textContent = icon;");
  assert.equal(await page.locator('script[src*="laolao-laser-pointer.js"]').count(),0);
  await page.locator('#pinkie-laser-rail-entry svg').waitFor({state:'attached'});
  assert.equal(await page.locator('#pinkie-laser-rail-entry svg').evaluate(node=>node.outerHTML),await page.evaluate(()=>window.PinkieIcons.node('wand').outerHTML));
  // Native imports its registry instead of falling back based on script order.
  const noGlobal = await openRealScenePage(browser,server.origin,'sidebar-expanded','day',{
    initScript:()=>{Object.defineProperty(window,'PinkieIcons',{value:undefined,configurable:true})}
  });
  try{
    assert.equal(await noGlobal.page.evaluate(()=>window.PinkieIcons),undefined);
    const icon=noGlobal.page.locator('#pinkie-laser-rail-entry svg');
    await icon.waitFor({state:'attached'});
    assert.equal(await icon.getAttribute('data-pinkie-ic'),'wand');
    assert.deepEqual(noGlobal.pageErrors,[]);assert.deepEqual(noGlobal.failedRequests,[]);
  }finally{await noGlobal.context.close();}
  // The native launcher imports the icon registry directly, so no script-order fallback is needed.
  assert.equal(await page.locator('script[src*="laolao-link-viewer.js"]').count(), 0);
  assert.equal(await page.locator('#laolao-browser-workspace-entry svg').evaluate(node => node.outerHTML), await page.evaluate(() => window.PinkieIcons.node('globe').outerHTML));
  has(source('laolao-classic-shell.js'), 'window.PinkieIcons?.markup("more") || \'<svg');
  // The production page now gets these rules exclusively from the compiled Core.
  assert.equal(await page.locator('link[href*="laolao-icons.css"]').count(), 0);
  const iconRules = await page.evaluate(() => {
    const rules = Array.from(document.styleSheets).flatMap(sheet => {
      try { return Array.from(sheet.cssRules); } catch { return []; }
    });
    const exact = selector => rules.find(rule => rule.selectorText === selector)?.style;
    const declaration = (selector, prop) => {
      const style = exact(selector);
      return [style?.getPropertyValue(prop), style?.getPropertyPriority(prop)];
    };
    return [
      declaration('html .sidebar .sidebar-new-session:has(> .pinkie-new-session-ic) > .sidebar-new-session__icon', 'display'),
      declaration('html .sidebar.sidebar--collapsed .sidebar-new-session:not(.sidebar-new-session--worktree) > .pinkie-new-session-ic', 'display'),
      declaration('html[data-pinkie-reduce-motion] .pinkie-ic *', 'animation-name'),
      declaration('html[data-pinkie-reduce-motion] .pinkie-ic *', 'transition'),
    ];
  });
  assert.deepEqual(iconRules, [
    ['none', 'important'], ['inline-flex', 'important'], ['none', 'important'], ['none', 'important'],
  ], 'native CSS keeps hide-plus, folded balloon and reduced-motion precedence');
  const motion = await page.evaluate(() => {
    document.documentElement.setAttribute('data-pinkie-reduce-motion', '');
    const button = document.createElement('button');
    button.innerHTML = window.PinkieIcons.markup('new-session');
    document.body.append(button);
    try {
      const path = button.querySelector('.pk-plus');
      path.style.animation = 'pinkie-ic-pop 1s infinite';
      path.style.transition = 'transform 1s';
      button.querySelector('svg').style.transform = 'rotate(30deg)';
      return [
        getComputedStyle(path).animationName,
        getComputedStyle(path).transitionProperty,
        getComputedStyle(button.querySelector('svg')).transform,
      ];
    } finally { button.remove(); }
  });
  assert.deepEqual(motion, ['none', 'none', 'none'], 'app reduced motion overrides inline icon animation and rotation');
});
