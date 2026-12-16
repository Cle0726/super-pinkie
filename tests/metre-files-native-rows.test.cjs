const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-metre-files.js'), 'utf8');

for (const early of [true, false]) {
  test('Metre rows use one scheduler and delegate to ' + (early ? 'early' : 'late') + ' core', async () => {
    let mode = 'metre';
    let schedule;
    let click;
    const frames = [];
    const calls = [];
    const rows = {
      filesFor: (history, index) => history[index],
      paint: () => calls.push('paint'),
      openChip: async chip => { calls.push(chip); return 'diff'; },
    };
    const Pinkie = {domWatch: {watch(selector, fn) {
      assert.equal(selector, '.chat-group.assistant');
      assert.equal(schedule, undefined);
      schedule = fn;
    }}};
    if (early) Pinkie.metreFileRows = rows;
    const ctx = vm.createContext({
      window: {Pinkie, addEventListener() {}},
      document: {
        documentElement: {getAttribute: () => mode},
        addEventListener(type, fn) {
          assert.equal(type, 'click');
          assert.equal(click, undefined);
          click = fn;
        },
        querySelector: () => null,
      },
      requestAnimationFrame: fn => frames.push(fn),
    });
    vm.runInContext(source, ctx);
    vm.runInContext(source, ctx);
    const api = Pinkie.metreFiles;
    if (!early) {
      assert.equal(api.filesFor([], 0).length, 0);
      Pinkie.metreFileRows = rows;
    }
    assert.equal(api.filesFor(['a', 'b'], 1), 'b');
    api.paint();
    schedule();
    assert.equal(frames.length, 1);
    frames.shift()();
    const chip = {};
    const event = {button: 0, target: {closest: () => chip}, preventDefault: () => calls.push('prevent')};
    click({...event, button: 1});
    click(event);
    assert.equal(await api.openChip(chip), 'diff');
    mode = 'project';
    click(event);
    schedule();
    frames.shift()();
    assert.deepEqual(calls, ['paint', 'prevent', chip, chip]);
  });
}
