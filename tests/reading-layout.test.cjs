const {test,before,after} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", "ui", "injections", name), "utf8");
const css = read("laolao-redesign.css");
let browser,openNativePhrases,localizeSamples;
before(async()=>{
  const {launchRealBrowser}=await import("./visual/lib/real-harness.mjs");
  ({openNativePhrases,localizeSamples}=await import("./helpers/native-phrases.mjs"));
  browser=await launchRealBrowser();
});
after(async()=>browser?.close());

test("chat column follows the window width with a cap, and the composer matches it", () => {
  assert.match(css, /--r4-col:\s*min\(2200px, calc\(100% - 152px\)\)/);
  assert.match(css, /@media \(min-width: 1600px\) \{\s*html:not\(\[data-laolao-plain-composer\]\):not\(\[data-r2-off\]\) \.chat-group\.assistant \.chat-text \{ font-size: 16px !important; \}/);
  assert.match(css, /\.chat-thread-inner \{[^}]*max-width: var\(--r4-col\) !important/);
  assert.match(css, /\.agent-chat__composer-shell,\s*\n[^{]*\.chat-queue \{\s*width: calc\(var\(--r4-col\) - 92px\) !important;\s*max-width: none !important;/);
  assert.doesNotMatch(css, /max-width: 840px/);
});

test("reading typography: roomier default, learning mode keeps its paper type", () => {
  assert.match(css, /\.chat-group\.assistant \.chat-text \{\s*font-size: 15px !important;\s*line-height: 1\.75 !important;/);
  assert.match(css, /html\[data-laolao-mode="learning"\]:not\(\[data-laolao-plain-composer\]\):not\(\[data-r2-off\]\) \.chat-group\.assistant \.chat-text \{\s*font-size: 15\.5px !important;\s*line-height: 1\.85 !important;/);
});

test("decorative layers cannot be selected; message text still can", () => {
  const block = css.slice(css.indexOf(".pinkie-ambient, .pinkie-burst"), css.indexOf("::selection"));
  for (const sel of [".pinkie-ambient", ".pinkie-burst", ".pinkie-buddy", ".card.chat canvas", ".chat-thread {"]) assert.ok(block.includes(sel), sel);
  assert.match(block, /user-select: none !important/);
  assert.match(block, /\.chat-thread :is\(\.chat-text, \.chat-text \*, pre, code, table, input, textarea, \[contenteditable="true"\]\) \{\s*-webkit-user-select: text !important;/);
});

test("bold fixer turns **x** next to CJK punctuation into <strong>, leaves code alone", async () => {
  const page=await openNativePhrases(browser);
  try {
    await page.waitForFunction(()=>typeof window.__pinkieImmersion?.fixBold==="function");
    const result=await page.evaluate(()=>{
      const box=document.createElement("div");
      document.body.append(box);
      const values=["咱们运用**【斜线断句法】**：不要","**a** 和 **b**","2 ** 3 ** 4"];
      const actual=values.map(value=>{
        box.textContent=value;
        window.__pinkieImmersion.fixBold(box);
        return box.innerHTML;
      });
      box.innerHTML='<code>**code**</code><pre>**pre**</pre><textarea>**field**</textarea><a>**link**</a>';
      window.__pinkieImmersion.fixBold(box);
      actual.push(box.innerHTML);
      box.remove();
      return actual;
    });
    assert.deepEqual(result,[
      "咱们运用<strong>【斜线断句法】</strong>：不要",
      "<strong>a</strong> 和 <strong>b</strong>",
      "2 ** 3 ** 4",
      '<code>**code**</code><pre>**pre**</pre><textarea>**field**</textarea><a>**link**</a>',
    ]);
  }finally{await page.close();}
});

test("continuous effects stay cheap: hidden glow paused, no animated blur, sheen moves by transform", () => {
  assert.match(css, /animation: r2-spin 7s linear infinite;\s*\/\*[^*]*\*\/\s*animation-play-state: paused;/);
  assert.match(css, /\.agent-chat__input:focus-within::after \{ opacity: \.55; animation-play-state: running; \}/);
  const entrance = css.match(/@keyframes r3-in-assistant \{[^}]*\}[^}]*\}/)[0];
  assert.doesNotMatch(entrance, /filter/);
  assert.match(css, /@keyframes r3-sheen \{ from \{ transform: translateX\(0\); \} to \{ transform: translateX\(330%\); \} \}/);
  assert.doesNotMatch(css, /background-position: 120% 0/);
  assert.match(css, /\.chat-thread :is\(\.btn, \.chat-expand-btn, \.chat-group-footer button\) \{\s*-webkit-backdrop-filter: none !important;\s*backdrop-filter: none !important;/);
});

test("composer hint speaks in each mode's voice", () => {
  const shell = read("laolao-classic-shell.js");
  assert.match(shell, /learning: "今天想学点什么？"/);
  assert.match(shell, /project: "这次要碧琪做什么？"/);
  assert.match(shell, /\|\| "给碧琪发消息"/);
});

test("phrase localizer skips whitespace-only text nodes before any lookup", async () => {
  const page=await openNativePhrases(browser);
  try {
    const spaces=[""," ","\n  \t"];
    assert.deepEqual(await localizeSamples(page,spaces.map(value=>({value,chain:[["div","cfg-field__help"]]}))),spaces);
    // Localizing the single whitespace text node must return before any
    // selector lookup on its parent, rather than only rewriting it to itself.
    assert.deepEqual(await page.evaluate(values=>{
      const element=document.createElement("div");
      let lookups=0;
      const closest=element.closest.bind(element);
      element.closest=(...args)=>{lookups++;return closest(...args);};
      return values.map(value=>{
        const node=document.createTextNode(value);
        element.append(node);
        const before=lookups;
        window.Pinkie.phrases.localizeAddedSubtree(node);
        const next={value:node.nodeValue,lookups:lookups-before};
        node.remove();return next;
      });
    },spaces),spaces.map(value=>({value,lookups:0})));
  }finally{await page.close();}
});
