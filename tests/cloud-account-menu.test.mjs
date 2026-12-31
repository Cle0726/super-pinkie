import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Load the same prerequisite as the desktop shell before mounting the account menu.
const script = new vm.Script(['laolao-reset-card.js', 'laolao-official-service.js']
  .map(file => readFileSync(new URL(`../ui/injections/${file}`, import.meta.url), 'utf8')).join('\n'));

// Exercise the actual account menu without a gateway, a browser, or a network request.
async function openMenu(status) {
  const opened = [];
  function element(tag) {
    const events = new Map();
    return {
      tag, children: [], dataset: {}, style: {},
      get lastChild() { return this.children.at(-1); },
      append(...items) { this.children.push(...items); },
      appendChild(item) { this.append(item); },
      replaceChildren(...items) { this.children = items; },
      contains() { return false; },
      remove() { this.removed = true; },
      setAttribute() {},
      getBoundingClientRect() { return {left: 20, top: 300}; },
      addEventListener(type, fn) { events.set(type, fn); },
      click() {
        if (tag === 'a') opened.push(this);
        else events.get('click')();
      },
    };
  }
  const document = {
    visibilityState: 'hidden', body: element('body'), createElement: element,
    getElementById() {}, querySelector() {}, addEventListener() {},
  };
  const window = {
    addEventListener() {}, dispatchEvent() {},
    __laolaoSidebar: {gwRequest: async () => status},
  };
  const ctx = {window, document, AbortController, CustomEvent: class {}, setTimeout() {}};
  script.runInNewContext(ctx);
  await window.Pinkie.official.refresh();
  window.Pinkie.membership.barClick(element('button'), false);
  const menu = document.body.lastChild;
  return {menu, opened, items: menu.children.filter(row => row.dataset.action === 'cloud')};
}

test('the cloud menu opens the same credential-free URL for Max and developer members', async () => {
  for (const plan of ['dev', 'max']) {
    const {items, menu, opened} = await openMenu({loggedIn: true, membership: {plan, usedPercent: 10}});
    assert.equal(items.length, 1);
    assert.equal(items[0].lastChild.textContent, '云端对话');
    assert.equal(opened.length, 0);
    items[0].click();
    assert.equal(menu.removed, true);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].href, 'https://api.cle0726.cv/cloud/');
    assert.equal(opened[0].target, '_blank');
    assert.equal(opened[0].rel, 'noopener noreferrer');
    assert.equal(opened[0].removed, true);
  }
});

test('signed-out, expired, missing and ineligible plans have no cloud action', async () => {
  for (const status of [
    {loggedIn: false, membership: {plan: 'dev'}},
    {loggedIn: true, expired: true, membership: {plan: 'max'}},
    {loggedIn: true},
    ...['free', 'plus', 'pro', 'admin', 'MAX'].map(plan => ({loggedIn: true, membership: {plan}})),
  ]) {
    const {items, opened} = await openMenu(status);
    assert.equal(items.length, 0);
    assert.equal(opened.length, 0);
  }
});

test('no plan and outage both retain redemption entry but never confer cloud access', async () => {
  for (const membershipState of ['noPlan','unavailable']) {
    const {menu,items} = await openMenu({loggedIn:true, membershipState, message:'请查看'});
    assert.equal(items.length,0);
    assert.ok(menu.children.some(row=>row.dataset.action==='plans'));
  }
});
