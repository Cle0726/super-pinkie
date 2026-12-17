import assert from 'node:assert/strict';
import test from 'node:test';
import {captureSessionListThemes} from '../tools/pr-shots/k6-2d-session-list.mjs';

const parent = 'aside.sidebar [data-session-key="agent:metre:parent"]';
const branch = '+ .pinkie-session-branch';
const live = '[data-session-key="agent:learning:pinkie-child:live"]';
const done = '[data-session-key="agent:project:pinkie-child:done"]';
const nestedSelectors = {
  [parent]: {[branch]: branch, '.pinkie-session-fold__count': 'count'},
  [branch]: {[live]: live, [done]: done},
  [live]: {'.pk-ml-dot': 'live-dot'},
  [done]: {'.pk-ml-dot': 'done-dot'},
};

function makeFixture(variant = {}) {
  const launched = [], captures = [], closed = [], events = [];
  function openScene(theme) {
    launched.push(theme);
    const fault = theme === 'night' ? variant : {};
    const pageErrors = [], failedRequests = [];
    let settled = false;
    const locator = (tag) => ({
      locator(selector) {
        const next = nestedSelectors[tag]?.[selector];
        assert.ok(next, `${tag} should not query ${selector}`);
        return locator(next);
      },
      async waitFor({state}) {
        assert.equal(state, 'visible');
        assert.ok(tag === live || tag === done);
      },
      async getAttribute(attr) {
        assert.equal(attr, 'data-state');
        if (tag === 'live-dot') return 'running';
        assert.equal(tag, 'done-dot');
        if (settled && Object.hasOwn(fault, 'settledDone')) return fault.settledDone;
        return Object.hasOwn(fault, 'done') ? fault.done : 'idle';
      },
      async textContent() {
        assert.equal(tag, 'count');
        return '2';
      },
    });
    const context = {
      async close() {
        closed.push(theme);
        if (fault.teardown) failedRequests.push('GET /synthetic-aborted.svg: net::ERR_ABORTED');
        if (fault.closeError) throw new Error('synthetic cleanup error');
      },
    };
    const page = {
      theme,
      async setViewportSize(viewport) {
        assert.deepEqual(viewport, {width: 1440, height: 900});
      },
      async evaluate(fn) {
        if (String(fn).includes('getBoundingClientRect')) return fault.collapse === true;
      },
      async click(selector) {
        assert.equal(selector, 'button[aria-label="展开侧边栏"]');
        events.push(`${theme}:expanded`);
      },
      async waitForFunction() {},
      async waitForTimeout(ms) {
        assert.equal(ms, 400);
        settled = true;
        if (fault.pageError === 'settle') pageErrors.push('Error: synthetic rendering fault');
        if (fault.failedRequest === 'settle') failedRequests.push('404 /synthetic-asset.svg');
      },
      locator(selector) {
        assert.equal(selector, parent);
        return locator(selector);
      },
      reportCaptureFaults() {
        if (fault.pageError === 'capture') pageErrors.push('Error: synthetic rendering fault');
        if (fault.failedRequest === 'capture') failedRequests.push('404 /synthetic-asset.svg');
      },
    };
    return {context, page, pageErrors, failedRequests: fault.missingErrors ? undefined : failedRequests};
  }
  async function takeShot(page, theme) {
    assert.equal(page.theme, theme);
    captures.push(theme);
    page.reportCaptureFaults();
    return {file: `k6-2d-session-list-${theme}.png`};
  }
  return {openScene, takeShot, launched, captures, closed, events};
}



test('healthy day and night have one successful record each', async () => {
  const fixture = makeFixture({collapse: true, teardown: true});
  const {ok, lines, report} = await captureSessionListThemes(fixture);
  assert.equal(ok, true);
  assert.deepEqual(fixture.launched, ['day', 'night']);
  assert.deepEqual(fixture.captures, ['day', 'night']);
  assert.deepEqual(fixture.closed, ['day', 'night']);
  assert.deepEqual(fixture.events, ['night:expanded']);
  assert.deepEqual(lines.map((line) => line.file), ['k6-2d-session-list-day.png', 'k6-2d-session-list-night.png']);
  assert.deepEqual(report, [
    {theme: 'day', pageErrors: [], failedRequests: []},
    {theme: 'night', pageErrors: [], failedRequests: []},
  ]);
});

for (const doneValue of ['running', 'failed', null]) {
  test(`a completed child with state ${doneValue} fails even when visible`, async () => {
    const fixture = makeFixture({done: doneValue});
    const {ok, lines, report} = await captureSessionListThemes(fixture);
    assert.equal(ok, false);
    assert.deepEqual(fixture.captures, ['day']);
    assert.deepEqual(fixture.closed, ['day', 'night']);
    assert.deepEqual(lines.map((line) => line.file), ['k6-2d-session-list-day.png']);
    assert.match(report[1].error, /完成=.*（应为 idle）/);
  });
}

for (const phase of ['settle', 'capture']) {
  test(`a page error during ${phase} invalidates the theme`, async () => {
    const fixture = makeFixture({pageError: phase});
    const {ok, lines, report} = await captureSessionListThemes(fixture);
    assert.equal(ok, false);
    assert.deepEqual(lines.map((line) => line.file), ['k6-2d-session-list-day.png']);
    assert.deepEqual(fixture.captures, phase === 'settle' ? ['day'] : ['day', 'night']);
    assert.deepEqual(fixture.closed, ['day', 'night']);
    assert.match(report[1].error, /1 个页面错误、0 个资源请求错误/);
    assert.deepEqual(report[1].pageErrors, ['Error: synthetic rendering fault']);
    assert.deepEqual(report[1].failedRequests, []);
  });

  test(`a fixture-reported request failure during ${phase} invalidates the theme`, async () => {
    // Pass the harness's existing post-filter value through unchanged.
    const fixture = makeFixture({failedRequest: phase});
    const {ok, lines, report} = await captureSessionListThemes(fixture);
    assert.equal(ok, false);
    assert.deepEqual(lines.map((line) => line.file), ['k6-2d-session-list-day.png']);
    assert.deepEqual(fixture.captures, phase === 'settle' ? ['day'] : ['day', 'night']);
    assert.deepEqual(fixture.closed, ['day', 'night']);
    assert.match(report[1].error, /0 个页面错误、1 个资源请求错误/);
    assert.deepEqual(report[1].failedRequests, ['404 /synthetic-asset.svg']);
  });
}

test('a close failure does not add a successful shot or hide the original fault', async () => {
  const fixture = makeFixture({failedRequest: 'capture', closeError: true});
  const {ok, lines, report} = await captureSessionListThemes(fixture);
  assert.equal(ok, false);
  assert.equal(lines.length, 1);
  assert.deepEqual(fixture.closed, ['day', 'night']);
  assert.match(report[1].error, /1 个资源请求错误.*关闭截图页面失败：synthetic cleanup error/);
});

test('missing harness error data is not silently accepted', async () => {
  const fixture = makeFixture({missingErrors: true});
  const {ok, lines, report} = await captureSessionListThemes(fixture);
  assert.equal(ok, false);
  assert.equal(lines.length, 1);
  assert.deepEqual(fixture.captures, ['day']);
  assert.deepEqual(fixture.closed, ['day', 'night']);
  assert.match(report[1].error, /场景缺少页面或资源请求错误清单/);
});


test('a completed child that changes state during settling cannot produce a shot', async () => {
  const fixture = makeFixture({settledDone: 'running'});
  const {ok, lines, report} = await captureSessionListThemes(fixture);
  assert.equal(ok, false);
  assert.equal(lines.length, 1);
  assert.deepEqual(fixture.captures, ['day']);
  assert.deepEqual(fixture.closed, ['day', 'night']);
  assert.match(report[1].error, /完成=running（应为 idle）/);
});
