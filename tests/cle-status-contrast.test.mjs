import test from 'node:test';
import assert from 'node:assert/strict';
import {mountControlStyles} from './helpers/control-ui-native.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

// main@007aa7a8 before B11·T6: the reverse case these checks must reject.
const MAIN = `
html:not(#p1):not(#p2):not(#p3) {
  --cle-fg: rgba(29, 27, 43, .82);
  --cle-mute: rgba(29, 27, 43, .48);
  --cle-accent: #2f7bff;
  --cle-cmd: rgba(29, 27, 43, .78);
  --cle-sweep: #2f7bff;
  --cle-sweep-verb: rgba(29, 27, 43, .46);
  --cle-sweep-cmd: rgba(29, 27, 43, .5);
}
html[data-pinkie-night]:not(#p1):not(#p2):not(#p3) {
  --cle-fg: rgba(236, 232, 240, .86);
  --cle-mute: rgba(236, 232, 240, .46);
  --cle-accent: #62b4ff;
  --cle-cmd: rgba(214, 228, 255, .9);
  --cle-sweep: #ffffff;
  --cle-sweep-verb: rgba(236, 232, 240, .42);
  --cle-sweep-cmd: rgba(214, 228, 255, .48);
}
html:not(#p1):not(#p2):not(#p3) .pinkie-process[data-cle-run] .cle-status[data-kind="fail"]:not([data-kind="done"]):not([data-kind="stopped"]) b { --cle-sweep: #ff8589; --cle-sweep-base: #e5484d; }
`;

// Day: white, the card's pink wash and the deepest pink panel. Night: splash and the --bg / --panel stacks of laolao-night.css.
const BGS = {
  day: ['#ffffff', '#fff7fb', '#fdeef5'],
  night: ['#140f17', '#241b29', '#2a2030'],
};

const parse = value => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
  const rgba = /^rgba?\(([^)]+)\)$/.exec(value);
  assert.ok(rgba, `unsupported colour ${value}`);
  const [r, g, b, a = '1'] = rgba[1].split(',').map(s => s.trim());
  return [+r, +g, +b, +a];
};
const resolve = (vars, value) => {
  for (let i = 0; i < 5; i++) {
    const m = /^var\((--[\w-]+)\)$/.exec(value);
    if (!m) return parse(value);
    assert.ok(vars[m[1]], `undefined ${m[1]}`);
    value = vars[m[1]];
  }
  throw new Error(`var loop at ${value}`);
};

const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (fg, bg) => { const x = lum(fg), y = lum(bg); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = ([r, g, b, a], bg) => [r, g, b].map((v, i) => v * a + bg[i] * (1 - a));
const bgRgb = h => parse(h).slice(0, 3);

// Premultiplied gradient interpolation composited over an opaque bg is linear in the composited colours, so sampling those is exact.
const worst = (theme, base, peak = base) => Math.min(...BGS[theme].map(bgRgb).flatMap(bg => {
  const a = over(base, bg), b = over(peak, bg);
  return Array.from({ length: 21 }, (_, k) => ratio(a.map((v, i) => v + (b[i] - v) * k / 20), bg));
}));

// Resolve the shipped stylesheet's actual cascade on the product markup. The
// historical negative control runs through exactly the same DOM and contrast math.
async function measure(t, negativeControl) {
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<div class="pinkie-process" data-cle-run><div class="cle-status" data-kind="fail"><b>失败</b></div></div>');
  if (negativeControl) await page.addStyleTag({content: negativeControl});
  else await mountControlStyles(page);
  const out = [];
  for (const theme of ['day', 'night']) {
    const {vars, fail} = await page.evaluate(theme => {
      const html = document.documentElement;
      html.dataset.themeMode = theme === 'night' ? 'dark' : 'light';
      html.toggleAttribute('data-pinkie-night', theme === 'night');
      const values = (el, names) => Object.fromEntries(names.map(name =>
        [name, getComputedStyle(el).getPropertyValue(name).trim()]));
      return {
        vars: values(html, ['--cle-fg','--cle-mute','--cle-accent','--cle-cmd','--cle-sweep','--cle-sweep-verb','--cle-sweep-cmd']),
        fail: values(document.querySelector('.cle-status b'), ['--cle-sweep', '--cle-sweep-base']),
      };
    }, theme);
    const c = name => resolve(vars, `var(${name})`);
    const failVars = { ...vars, ...fail };
    out.push(
      [`${theme} b`, worst(theme, c('--cle-fg'))],
      [`${theme} b done/stopped`, worst(theme, c('--cle-mute'))],
      [`${theme} b done (run)`, worst(theme, c('--cle-accent'))],
      [`${theme} b running sweep`, worst(theme, c('--cle-sweep-verb'), c('--cle-sweep'))],
      [`${theme} b fail sweep`, worst(theme, resolve(failVars, fail['--cle-sweep-base']), resolve(failVars, fail['--cle-sweep']))],
      [`${theme} span`, worst(theme, c('--cle-mute'))],
      [`${theme} span > em running sweep`, worst(theme, c('--cle-mute'), c('--cle-sweep'))],
      [`${theme} mono span`, worst(theme, c('--cle-cmd'))],
      [`${theme} mono em running sweep`, worst(theme, c('--cle-sweep-cmd'), c('--cle-sweep'))],
      [`${theme} i`, worst(theme, c('--cle-mute'))],
    );
  }
  return out;
};

const below = rows => rows.filter(([, r]) => r < 4.5).map(([k, r]) => `${k} ${r.toFixed(2)}`);

test('cle-status title row text reaches 4.5:1 by day and night, sweep included', async t => {
  assert.deepEqual(below(await measure(t)), []);
});

test('reverse case: main@007aa7a8 colours are rejected', async t => {
  const bad = below(await measure(t, MAIN));
  for (const k of ['day span', 'day i', 'day b running sweep', 'day b done (run)', 'day b fail sweep', 'day mono em running sweep', 'night span', 'night i', 'night b running sweep', 'night mono em running sweep']) {
    assert.ok(bad.some(line => line.startsWith(`${k} `)), `${k} should fail on main, got ${bad.join('; ')}`);
  }
});
