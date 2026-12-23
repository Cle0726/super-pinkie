import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser} from './visual/lib/real-harness.mjs';

const swift = fs.readFileSync(new URL('../desktop/macos/pinkie/Sources/MaterialPreview.swift', import.meta.url), 'utf8');
const nativeCss = swift.split('        <style>')[1].split('        </style><article')[0]
  .split('\n').filter(line => !line.includes('bundledMathStyle')).join('\n');
const markdown = [
  '| 项目 | 组别 | 金额 | 备注 |',
  '| :--- | :---: | ---: | --- |',
  '| 条目 | 小组 | 1200 | 无 |',
  '',
  '<span class="pinkie-preview-align-right" style="text-align:right">合成原始标记</span>',
].join('\n');
const escaped = markdown.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const origin = 'https://markdown-preview-fixture.invalid/';
const document = (enhanced, renderer) => '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-c19\'; style-src \'unsafe-inline\'">'
  + '<style>' + nativeCss + '</style><article class="markdown-body" id="pinkie-markdown-document"><pre id="pinkie-markdown-source">'
  + escaped + '</pre></article><script nonce="c19">window.__pinkieMarkdownEnhanced=' + enhanced + ';' + renderer + '</script>';

test('360px Markdown preview preserves Markdown table alignment without accepting raw styling', {timeout: 120_000}, async t => {
  const installed = installRealControlUi();
  t.after(() => installed.cleanup());
  assert.ok(swift.includes('SuperPinkie/runtime/openclaw/dist/control-ui/markdown-preview.iife.js'));
  const renderer = fs.readFileSync(path.join(installed.controlUiDir, 'markdown-preview.iife.js'), 'utf8').replace(/<\/script/ig, '<\\/script');
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const snapshots = [];

  for (const enhanced of [false, true]) {
    const p = await browser.newPage({
      viewport: {width: 360, height: 440}, deviceScaleFactor: 1.25, serviceWorkers: 'block',
    });
    let blocked = 0;
    const errors = [];
    p.on('pageerror', error => errors.push(error.message));
    try {
      await p.route('**/*', route => {
        if (route.request().url() === origin) return route.fulfill({contentType: 'text/html', body: document(enhanced, renderer)});
        blocked++;
        return route.abort();
      });
      await p.goto(origin);
      const preview = p.locator('#pinkie-markdown-document[data-rendered=markdown]');
      const wrapper = preview.locator('.markdown-table');
      await wrapper.waitFor();
      const snapshot = await preview.evaluate(article => {
        const alignment = sel => [...article.querySelectorAll(sel)].map(cell => getComputedStyle(cell).textAlign);
        return {
          headings: alignment('th'), data: alignment('td'),
          unmarkedStyles: [...article.querySelectorAll('th:last-child,td:last-child')].map(cell => cell.style.textAlign),
          rawMarkupIsText: article.textContent.includes('<span class="pinkie-preview-align-right"'),
          injectedSpan: article.querySelectorAll('span').length,
        };
      });
      snapshots.push({enhanced, ...snapshot, blocked, errors});
    } finally {
      await p.close();
    }
  }

  t.diagnostic(JSON.stringify(snapshots));
  assert.deepEqual(snapshots, [false, true].map(enhanced => ({
    enhanced, headings: ['left', 'center', 'right', 'left'], data: ['left', 'center', 'right', 'left'],
    unmarkedStyles: ['', ''], rawMarkupIsText: true, injectedSpan: 0, blocked: 0, errors: [],
  })));
});
