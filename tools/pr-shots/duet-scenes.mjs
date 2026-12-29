// Real installed UI, in-memory gateway, one browser and one context at a time.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import * as H from '../../tests/visual/lib/real-harness.mjs';

export async function shoot(name, render) {
  const idx = process.argv.indexOf('--out');
  const out = path.resolve(idx > 0 ? process.argv[idx + 1] : 'shots');
  fs.mkdirSync(out, {recursive: true});
  const installed = H.installRealControlUi();
  let server, browser;
  try {
    server = await H.startRealUiServer({...installed, ports: [42171, 42172, 42173, 42174]});
    browser = await H.launchRealBrowser(process.env.PINKIE_VISUAL_ENGINE || 'msedge');
    const shots = [];
    for (const theme of ['day', 'night']) {
      const scene = async (id, initScript, use) => {
        const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, id, theme, {initScript});
        try {
          page.setDefaultTimeout(6000);
          await use(page, async (label, target) => {
            await page.mouse.move(0, 0);
            await page.waitForTimeout(200);
            const png = await target.screenshot({animations: 'disabled'});
            shots.push({label, theme, data: png.toString('base64')});
            console.log(theme, label);
          });
          assert.deepEqual(pageErrors, []);
        } finally { await context.close(); }
      };
      await render(scene, theme);
    }
    await writeSheet(browser, shots, out, name);
  } finally {
    try { await browser?.close(); } finally {
      try { await server?.close(); } finally { installed.cleanup(); }
    }
  }
}

export async function writeSheet(browser, shots, out, name) {
  const sheet = await browser.newPage();
  const result = await sheet.evaluate(async shots => {
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
    const rows = shots.filter(s => s.theme === 'day');
    const pics = await Promise.all(shots.map(async s => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + s.data;
      await img.decode();
      return img;
    }));
    const n = rows.length, w = Math.min(920, Math.max(...pics.map(p => p.width)));
    const scale = p => Math.min(1, w / p.width);
    const height = i => Math.ceil(Math.max(...[pics[i], pics[i+n]].map(p => p.height * scale(p)))) + 58;
    canvas.width = 2 * (w + 32);
    canvas.height = rows.reduce((y, _, i) => y + height(i), 16);
    for (let col = 0; col < 2; col++) {
      const x = col * (w + 32);
      ctx.fillStyle = col ? '#20222c' : '#f0eee9';
      ctx.fillRect(x, 0, w+32, canvas.height);
      let y = 0;
      for (let i=0; i<n; i++) {
        const p = pics[col*n+i], s = scale(p);
        ctx.font = 'bold 16px system-ui';
        ctx.fillStyle = col ? '#f7ebd6' : '#302f31';
        ctx.textAlign = 'center';
        ctx.fillText(rows[i].label + (col ? ' · 夜' : ' · 日'), x+16+w/2, y+30);
        ctx.drawImage(p, x+16+(w-p.width*s)/2, y+44, p.width*s, p.height*s);
        y += height(i);
      }
    }
    return canvas.toDataURL().split(',')[1];
  }, shots);
  fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(result, 'base64'));
  await sheet.close();
}
