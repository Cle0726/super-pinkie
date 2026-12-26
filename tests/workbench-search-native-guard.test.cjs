const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {workbenchEntry}=require('./helpers/native-workbench-theme.cjs');
let draw,aliases,generation;
test.before(async()=>{
  const source=await workbenchEntry();
  const hook='window.Pinkie?.workbench?.search';
  const at=source.indexOf(hook);
  assert.ok(at>0&&source.indexOf(hook,at+hook.length)===-1);
  const start=source.lastIndexOf('function ',at),end=source.indexOf('let ',at);
  const host=source.slice(start,end);
  const match=/function ([\w$]+)\(\)\{let [\w$]+=\{([^}]+)\},[\w$]+=window\.Pinkie\?\.workbench\?\.search;return typeof [\w$]+\?\.render==`function`\?[\w$]+\.render\([\w$]+\):([\w$]+)\([\w$]+\)\}/.exec(host);
  assert.ok(match,'exact compiled host search dispatch');
  aliases=[...match[2].matchAll(/([\w$]+):([\w$]+)(?:,|$)/g)].map(m=>[m[1],m[2]]);
  generation=match[2].match(/generation:\(\)=>([\w$]+)/)?.[1];assert.ok(generation);
  const firstSearch=source.indexOf('`pk-wb-search`');
  const renderStart=source.lastIndexOf('function ',firstSearch);
  const searchStart=source.lastIndexOf('function ',renderStart-1);
  const searchEnd=source.lastIndexOf('var ',source.indexOf('checkOpenFiles:()=>'));
  assert.ok(searchStart>0&&searchEnd>renderStart&&searchEnd-searchStart<20000);
  draw=new vm.Script(source.slice(searchStart,searchEnd)+';'+host+';'+match[1]+'();');
});

function shell(search) {
  const noop = () => {};
  const doc={createElement:tag=>el(tag)};
  const el=(tag,className)=>({tag,className,children:[],ownerDocument:doc,append(...nodes){this.children.push(...nodes)},classList:{toggle:noop},addEventListener:noop,replaceChildren(){this.children=[]},contains(){return true},querySelector(){return null}});
  return {
    window: {Pinkie: {workbench: {search}}},
    sideBody: el('div'), state: {tabs: [], search: {query: 'hello'}},
    sessionLoadGeneration: 7, el, button: el, icon: noop, fileIcon: noop,
    basename: noop, dirname: noop, debounce: fn => fn, rpc: noop, toast: noop,
    openFile: noop, findTab: noop, reloadTab: noop, refreshGit: noop, renderSide: noop,
  };
}

function run(host){
  for(const [prop,alias] of aliases){
    Object.defineProperty(host,alias,{configurable:true,get:()=>host[prop==='rerenderSide'?'renderSide':prop]});
  }
  Object.defineProperty(host,generation,{configurable:true,get:()=>host.sessionLoadGeneration});
  host.clearTimeout=()=>{};host.setTimeout=()=>1;
  draw.runInNewContext(host);
}
test('native search receives the live host and exclusively owns the search pane', () => {
  const calls = [];
  const host = shell({render: ctx => calls.push(ctx)});
  run(host);
  assert.equal(calls.length, 1);
  const [ctx] = calls;
  for (const key of ['sideBody', 'state', 'openFile', 'findTab', 'reloadTab', 'refreshGit', 'rpc']) {
    assert.equal(ctx[key], host[key]);
  }
  assert.equal(ctx.rerenderSide, host.renderSide);
  assert.equal(ctx.generation(), 7);
  host.sessionLoadGeneration++;
  assert.equal(ctx.generation(), 8);
  assert.equal(host.sideBody.children.length, 0);
});

test('an old core or incomplete namespace still renders the original search fields', () => {
  for (const search of [undefined, {}, {render: false}]) {
    const host = shell(search);
    run(host);
    assert.equal(host.sideBody.children.length, 1);
    assert.equal(host.sideBody.children[0].className, 'pk-wb-search');
  }
});
