const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const inj = (name) => read(`ui/injections/${name}`);

test("sidebar collapse: no grid-column animation, flush slide-out, card look only while peeking", () => {
  const css = inj("laolao-sidebar-surface.css");
  assert.match(css, /\.shell\.shell--chat \{ transition: none !important; \}/);
  assert.match(css, /html\[data-pinkie-sidebar-auto="1"\] \.shell--chat > \.shell-nav \{\s*position: fixed !important; inset: 0 auto 0 0 !important;/);
  assert.match(css, /html\[data-pinkie-sidebar-auto="1"\]\[data-pinkie-sidebar-card="1"\] \.shell--chat > \.shell-nav \.sidebar \{\s*border-radius: 18px !important;/);
  assert.doesNotMatch(css, /html\[data-pinkie-sidebar-auto="1"\] \.shell--chat > \.shell-nav \.sidebar \{\s*border-radius/);
  assert.match(css, /\.shell--chat \.chat-thread \{ will-change: transform; \}/);
  assert.match(inj("laolao-night.css"), /\[data-pinkie-sidebar-auto="1"\]\[data-pinkie-sidebar-card="1"\]:not\(#_n\) \.shell--chat > \.shell-nav \.sidebar/);
});

// Runtime card linger, delayed native collapse and thread translation are
// exercised against the installed native bundle in k5-frontend-wave2.test.mjs.

test("the native session list can never show up next to ours", () => {
  assert.match(inj("laolao-sidebar.css"), /html\[data-laolao-sessions-managed\] \.shell--chat \.sidebar \.sidebar-recent-sessions\{display:none!important\}/);
  assert.match(inj("laolao-session-list.js"), /document\.documentElement\.setAttribute\('data-laolao-sessions-managed','1'\);/);
});

test("entry splash: the hole reveals the App at night, and the takeover never refocuses from blurry", async () => {
  const night = inj("laolao-night.css");
  assert.match(night, /\.laolao-splash\.laolao-splash--fx \{ background-color: transparent !important; \}/);
  assert.match(night, /\.laolao-splash\.is-fx-leaving \.laolao-splash__gl \{ filter: brightness\(\.38\)/);
  await (await import('./helpers/native-splash-style.mjs')).checkSplashPaint();
  const fx = inj("laolao-splash-fx.js");
  assert.match(fx, /const m = \/blur\\\(\(\[\\d\.\]\+\)px\\\)\/\.exec\(filter\);/);
  assert.match(fx, /offset = focus >= \.995 \? OPENING : focus > 0 \? 300 \+ 850 \* unsmooth\(focus\) : 0;/);
});

test("finished entrance animations do not hold their last frame (keeps long threads cheap to resize)", () => {
  assert.match(inj("laolao-redesign.css"), /\.chat-thread :is\(\.chat-bubble, \.chat-group\) \{ animation-fill-mode: backwards !important; \}/);
  const card = inj("laolao-process-card.css");
  assert.doesNotMatch(card, /pinkie-process-in [^;]* both;/);
  assert.equal((card.match(/pinkie-process-in [^;]* backwards;/g) || []).length, 3);
});

test("fog layer uses pre-blurred small wallpapers instead of a live blur, and installers ship them", () => {
  const css = inj("laolao-redesign.css");
  assert.match(css, /html:not\(\[data-laolao-plain-composer\]\) \.card\.chat::before \{\s*background: var\(--laolao-wallpaper-soft\) center \/ cover fixed !important;\s*filter: none !important;/);
  assert.doesNotMatch(inj("laolao-night.css"), /\.card\.chat::before \{[^}]*blur\(/);
  const mac = read("installer/macos/apply-theme.sh"), win = read("installer/windows/apply-theme.ps1");
  for (const m of ["", "-project", "-thinking", "-learning", "-unrestricted"]) {
    const name = `laolao-wallpaper-soft${m}.jpg`;
    assert.ok(fs.existsSync(path.join(root, "ui/assets", name)), name);
    assert.ok(fs.statSync(path.join(root, "ui/assets", name)).size < 8000, `${name} stays tiny`);
    require('./fixtures/shared-ui.cjs').sharedUi({assets:[name]});

    assert.ok(css.includes(name), `css uses ${name}`);
  }
});

test("demo tool settings: values never clip, clean type, filled tracks, colours as a labelled row", {timeout:60000}, async () => {
  const {withNativeLaser} = await import('./helpers/native-laser-fixture.mjs');
  await withNativeLaser(async page => {
    await page.locator('#pinkie-laser-entry').dispatchEvent('contextmenu');
    await page.locator('#pinkie-laser-settings').waitFor();
    const state = await page.evaluate(() => {
      const flatten = rules => [...rules].flatMap(r => r.cssRules ? [r,...flatten(r.cssRules)] : [r]);
      const rules = [...document.styleSheets].flatMap(sheet=>{try{return flatten(sheet.cssRules)}catch{return []}}).filter(r => r.selectorText?.includes('#pinkie-laser-settings'));
      const grid = rules.find(r => r.selectorText?.includes('#pinkie-laser-settings .laser-row') && r.style.gridTemplateColumns.includes('60px'));
      const rangeRule = rules.find(r => r.selectorText?.includes('#pinkie-laser-settings input') && r.style.getPropertyValue('--p'));
      const panel = document.querySelector('#pinkie-laser-settings');
      const range = panel.querySelector('input[type="range"]');
      const track = () => range.style.getPropertyValue('--p');
      range.value = range.max; range.dispatchEvent(new Event('input',{bubbles:true})); const max = track();
      range.value = range.min; range.dispatchEvent(new Event('input',{bubbles:true})); const min = track();
      return {
        grid: grid?.style.gridTemplateColumns, rangeDefault: rangeRule?.style.getPropertyValue('--p').trim(),
        rangeWidth: rangeRule?.style.width, minWidth: rangeRule?.style.minWidth,
        overflow: getComputedStyle(panel).overflowX,
        letterSpacing: rules.map(r => r.style.letterSpacing).filter(Boolean),
        max,min,colorLabel:panel.querySelector('.laser-row--colors label').textContent,
        clipped: [...panel.querySelectorAll('output')].some(e=>e.getBoundingClientRect().right>panel.getBoundingClientRect().right),
      };
    });
    assert.deepEqual(state,{grid:'60px minmax(0px, 1fr) 46px',rangeDefault:'50%',rangeWidth:'100%',minWidth:'0px',overflow:'hidden',letterSpacing:[],max:'100%',min:'0%',colorLabel:'颜色',clipped:false});
  });
  assert.match(inj("laolao-night.css"), /#pinkie-laser-settings \.laser-row output \{ background: rgba\(255, 255, 255, \.08\) !important;/);
});

test("macOS/Windows installer upgrades replace stale autohide script with one real native entry and refreshed sidebar surface", {timeout:120000}, async () => {
  const {sharedUi}=require('./fixtures/shared-ui.cjs');
  sharedUi({entries:[]});
  await (await import('./helpers/native-skin-style.mjs')).assertNativeSkinRegistration('laolao-sidebar-surface.css');
  const {installRealControlUi}=await import('./visual/lib/real-harness.mjs');
  const {execFileSync}=require('node:child_process');
  const {createHash}=require('node:crypto');
  const installed=installRealControlUi({repoRoot:root});
  try{
    const staged=path.join(installed.runDir,'dirty-migrated-package');
    const control=path.join(staged,'dist','control-ui');
    fs.cpSync(installed.controlUiDir,control,{recursive:true});
    fs.copyFileSync(path.join(installed.packageDir,'pinkie-patches.json'),path.join(staged,'pinkie-patches.json'));
    const entry=path.join(control,'index.html');
    const html=fs.readFileSync(entry,'utf8');
    const native=html.match(/<script[^>]*type="module"[^>]*src="([^"]*assets\/index-[^/"?]+\.js)"/);
    assert.ok(native,'installed hashed native module');
    // Simulate upgrading a dirty installation: outdated script/tag and stale surface bytes.
    fs.writeFileSync(path.join(control,'laolao-sidebar-autohide.js'),'// stale legacy v0');
    fs.writeFileSync(path.join(control,'laolao-sidebar-surface.css'),'/* stale css */');
    fs.writeFileSync(entry,html.replace('</head>','<script defer src="/laolao-sidebar-autohide.js?v=old"></script></head>'));
    execFileSync(process.platform==='win32'?'python':'python3',[path.join(root,'tools/ui-parity/bundle.py'),'install','--root',root,'--control-ui',control],{stdio:'pipe'});
    const upgraded=fs.readFileSync(entry,'utf8');
    const tags=[...upgraded.matchAll(/<script[^>]*type="module"[^>]*src="([^"]*assets\/index-[^/"?]+\.js)"/g)];
    assert.deepEqual(tags.map(m=>m[1]),[native[1]],'same compiled entry, exactly one execution address');
    assert.doesNotMatch(upgraded,/laolao-sidebar-autohide\.js/);
    assert.equal(fs.existsSync(path.join(control,'laolao-sidebar-autohide.js')),false);
    const nativeSource=fs.readFileSync(path.join(control,native[1]),'utf8');
    assert.match(nativeSource,/data-pinkie-sidebar-auto/);
    assert.match(nativeSource,/收起侧边栏/);
    const css=fs.readFileSync(path.join(control,'laolao-sidebar-surface.css'));
    assert.doesNotMatch(css.toString(),/stale css/);
    assert.ok(!upgraded.includes('/laolao-sidebar-surface.css?'),'stale standalone stylesheet link stays removed');
    const bundledCss=upgraded.match(/<link[^>]*href="([^"]*assets\/index-[^"?]+\.css)(?:\?v=([^"]+))?"/);
    assert.ok(bundledCss,'native CSS entry remains installed');
    const nativeCss=fs.readFileSync(path.join(control,bundledCss[1]));
    assert.ok(nativeCss.toString().includes('.sidebar-shell__footer'),'native bundle owns sidebar surface');
    assert.equal(bundledCss[2],createHash('sha256').update(nativeCss).digest('hex').slice(0,10),'native surface cache key tracks actual bytes');
  }finally{installed.cleanup()}
});
