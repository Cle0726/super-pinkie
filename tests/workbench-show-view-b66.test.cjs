// B66（backlog）：820 宽下 metre-files「at 820 …」偶发红（#409 run 45939911423 job 140311598521，metre-files.test.mjs:189 README 签条 element is not visible）。
// 原因：window.__pinkieWorkbench.show() 先 setEnabled(true) 让工作台出来（place() 按 workspaceView 写 data-pk-wb-view），再最多 3 s 等 pinkie.fs.status
// 回来，等到了才 `workspaceView = 'code'; place();`。用户在等的这段里点「对话」，等完又被拉回「代码」，对话页整页 visibility: hidden，签条点不着。
// 修法：show() 进来就切到「代码」，再等 info；等的期间用户切的页不再被改回去。
// 只把 show 从源码里切出来放进 vm 跑（照 workbench-stat-b29.test.cjs 的做法），state / place / setEnabled 打桩，info 人为晚到。
// 反例：把 `workspaceView = 'code'; place();` 挪回等待之后，同样的时序最后停在「代码」。
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {workbenchEntry}=require('./helpers/native-workbench-theme.cjs');
let fixed,bindings;
test.before(async()=>{
  const source=await workbenchEntry();
  const recipe=/show:(async\(\)=>\{if\(!([\w$]+)\(\)\)return!1;([\w$]+)\.mode=document\.documentElement\.dataset\.laolaoMode\|\|``,([\w$]+)\(\3\.mode\)\|\|([\w$]+)\(!0\),([\w$]+)\.workspaceView=`code`,([\w$]+)\(\);for\(let [\w$]+=0;[\w$]+<60&&!([\w$]+)\.disposed&&!\3\.info;[\w$]+\+\+\)await \8\.delay\(50\);return!!\(\3\.visible&&\3\.info&&!\3\.info\.error\)\})/g;
  const matches=[...source.matchAll(recipe)];assert.equal(matches.length,1,'unique emitted Workbench show owner');
  [ ,fixed,...bindings]=matches[0];
});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function load(fn,{view='code'}={}){
  const [wanted,stateId,enabledPref,setEnabled,layoutId,place,lifeId]=bindings;
  const state={info:null,visible:false,mode:''},layout={workspaceView:view},views=[];
  let enabled=false;
  const placeNow=()=>{if(state.visible)views.push(layout.workspaceView)};
  const ctx={state,views,place:placeNow,document:{documentElement:{dataset:{laolaoMode:'metre'}}}};
  Object.assign(ctx,{[wanted]:()=>true,[stateId]:state,[enabledPref]:()=>enabled,[setEnabled]:()=>{enabled=true;state.visible=true;placeNow()},[layoutId]:layout,[place]:placeNow,[lifeId]:{disposed:false,delay:wait}});
  Object.defineProperty(ctx,'workspaceView',{get:()=>layout.workspaceView,set:v=>layout.workspaceView=v});
  vm.runInNewContext('globalThis.show='+fn,ctx);
  return ctx;
}

test('B66: switching to 对话 while the workbench waits for its status is kept after show() returns', async () => {
  const ctx = load(fixed);
  const shown = ctx.show();
  await wait(20);
  assert.equal(ctx.workspaceView, 'code', 'the bench comes out on 代码 right away');
  ctx.workspaceView = 'chat'; ctx.place();            // 用户点「对话」
  await wait(150);
  ctx.state.info = {root: '/proj'};                  // pinkie.fs.status 晚到
  assert.equal(await shown, true);
  assert.equal(ctx.workspaceView, 'chat', 'show() must not pull the page back to 代码');
  assert.equal(ctx.views.at(-1), 'chat');
});

test('B66: without a switch the chip still lands on 代码, also from the 对话 page, before the status arrives', async () => {
  const ctx = load(fixed, {view: 'chat'});
  const shown = ctx.show();
  await wait(20);
  assert.equal(ctx.views.at(-1), 'code', '代码 is placed before waiting');
  ctx.state.info = {root: '/proj'};
  assert.equal(await shown, true);
  assert.equal(ctx.workspaceView, 'code');
  const failed = load(fixed);
  const pending = failed.show();
  await wait(20);
  failed.state.info = {error: 'no gateway'};
  assert.equal(await pending, false, 'a status error still reports the bench as unavailable');
});

test('B66 counter-example: setting 代码 after the wait pulls the user back from 对话', async () => {
  const [,stateId,,,layoutId,place,lifeId]=bindings;
  const setView=layoutId+'.workspaceView=`code`,'+place+'();';
  const waitLoop=fixed.slice(fixed.indexOf('for('),fixed.indexOf('return!!'));
  assert.match(waitLoop,new RegExp(stateId+'\\.info'));
  const original=fixed.replace(','+setView+waitLoop,';'+waitLoop+setView);
  assert.notEqual(original, fixed, '反例没换上');
  const ctx = load(original);
  const shown = ctx.show();
  await wait(20);
  ctx.workspaceView = 'chat'; ctx.place();
  await wait(150);
  ctx.state.info = {root: '/proj'};
  await shown;
  assert.equal(ctx.workspaceView, 'code', 'the old order overrides the user');
});
