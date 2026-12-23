// P1 regression: exercise actual compiled native notebook, not extracted source.
// All file data / notebook RPCs are synthetic; never run/restart a kernel.
const {before,test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

let installed,server,browser,session,legacyRequests=[];
const SVG_ATTACK='<svg xmlns="http://www.w3.org/2000/svg" onload="window.__pwnedSvg=1"><script>window.__pwnedScript=1</script>'
  + '<foreignObject><img src=x onerror="window.__pwnedImg=1"></foreignObject><circle r="4"/></svg>';
before(async (t) => {
  t.after(async () => {
    try{assert.deepEqual(legacyRequests,[]);assert.deepEqual(session?.pageErrors||[],[]);}
    finally{try{await session?.context.close()}finally{try{await browser?.close()}finally{try{await server?.close()}finally{installed?.cleanup()}}}}
  });
  const {installRealControlUi,launchRealBrowser,openRealScenePage,startRealUiServer}=await import('./visual/lib/real-harness.mjs');
  installed=installRealControlUi();
  const controlUiDir=path.join(installed.runDir,'native-notebook');
  fs.cpSync(installed.controlUiDir,controlUiDir,{recursive:true});
  fs.rmSync(path.join(controlUiDir,'laolao-workbench-notebook.js'),{force:true});
  server=await startRealUiServer({...installed,controlUiDir,ports:[0]});
  browser=await launchRealBrowser();
  const nativeOnly={async newContext(options){
    const ctx=await browser.newContext(options);
    await ctx.route('**/laolao-workbench-notebook.js*', route=>{legacyRequests.push(route.request().url());return route.abort()});
    return ctx;
  }};
  session=await openRealScenePage(nativeOnly,server.origin,'home-project','day');
  await session.page.waitForFunction(()=>typeof window.__pinkieNotebook?.render==='function');
  const contract=await session.page.evaluate(()=>{
    const api=window.__pinkieNotebook,d=Object.getOwnPropertyDescriptor(window,'__pinkieNotebook');
    return {keys:Object.keys(api).sort(),own:typeof d?.get==='function',frozen:Object.isFrozen(api),endpoint:api.ENDPOINT(),mirror:window.Pinkie.workbenchNotebook===api};
  });
  assert.deepEqual(contract,{keys:['ENDPOINT','call','open','render'],own:true,frozen:true,endpoint:'gateway-rpc',mirror:true});
},{timeout:180000});

async function renderNotebook(outputs){
  return session.page.evaluate(outputs=>{
    const host=document.createElement('div');host.id='notebook-svg-regression';
    document.body.append(host);
    const d=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML'),writes=[];
    Object.defineProperty(Element.prototype,'innerHTML',{...d,set(value){writes.push(String(value));return d.set.call(this,value)}});
    try{window.__pinkieNotebook.render(host,{path:'fixture/evil.ipynb',cells:[{cellType:'code',source:'synthetic display only',outputs}]});}
    finally{Object.defineProperty(Element.prototype,'innerHTML',d)}
    return {writes,wrap:!!host.querySelector('.pk-nb-svg'),svg:host.querySelector('.pk-nb-svg img')?.getAttribute('src'),
      plain:host.querySelector('.pk-nb-result')?.textContent,png:host.querySelector('.pk-nb-image')?.getAttribute('src'),
      executable:host.querySelectorAll('svg,script,foreignObject,[onerror],[onload]').length};
  },outputs);
}
async function cleanupHost(){
  const flags=await session.page.evaluate(()=>{
    const host=document.getElementById('notebook-svg-regression');host?.remove();
    return [window.__pwnedSvg,window.__pwnedScript,window.__pwnedImg].map(Boolean);
  });
  assert.deepEqual(flags,[false,false,false]);
}

test('notebook 的 SVG 输出不再写进 innerHTML，改成 <img> 的 data: URL', async()=>{
  try {
    const result=await renderNotebook([{output_type:'display_data',data:{'image/svg+xml':SVG_ATTACK}}]);
    assert.deepEqual(result.writes,[],'SVG 输出不应写进任何节点的 innerHTML');
    assert.ok(result.wrap,'SVG 输出区照常挂上');
    assert.ok(result.svg?.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.equal(decodeURIComponent(result.svg.slice('data:image/svg+xml;charset=utf-8,'.length)),SVG_ATTACK,'SVG 内容原样编码');
    assert.ok(!/[<>"]/.test(result.svg),'data URL 特殊字符已编码');
    assert.equal(result.executable,0);
    await session.page.waitForTimeout(100);
  }finally{await cleanupHost()}
});

test('nbformat 多行数组形式的 SVG 按原样拼接；PNG / 纯文本输出不受影响',async()=>{
  try{
    const lines=['<svg xmlns="http://www.w3.org/2000/svg">\n','<rect width="2" height="2"/>\n','</svg>'];
    const result=await renderNotebook([
      {output_type:'execute_result',data:{'image/svg+xml':lines,'text/plain':['<Figure ','size 2x2>']}},
      {output_type:'display_data',data:{'image/png':'iVBORw0KGgo='}},
    ]);
    assert.equal(decodeURIComponent(result.svg.split(',').slice(1).join(',')),lines.join(''));
    assert.equal(result.plain,'<Figure size 2x2>');
    assert.equal(result.png,'data:image/png;base64,iVBORw0KGgo=');
    assert.deepEqual(result.writes,[]);
    assert.equal(result.executable,0);
  }finally{await cleanupHost()}
});

test('真实工作台首次打开合成 notebook 只读数据、不请求遗留模块或执行内核', {timeout:120000},async()=>{
  const {page}=session;
  const fixture='synthetic-fixture.ipynb',root='/synthetic/notebooks';
  const info=await page.evaluate(async({fixture,root})=>{
    const wb=window.__pinkieWorkbench, sidebar=window.__laolaoSidebar, original=sidebar.gwRequest;
    window.__notebookFixtureCalls=[];
    sidebar.gwRequest=(method,params,timeout)=>{
      if(method.startsWith('pinkie.fs.')||method.startsWith('pinkie.nb.')||method.startsWith('terminal.')){
        window.__notebookFixtureCalls.push([method,params?.path??null]);
        if(method==='pinkie.fs.status')return Promise.resolve({root,agentId:'project',name:'notebooks',bound:true,unrestricted:false,terminal:{enabled:false}});
        if(method==='pinkie.fs.list')return Promise.resolve({entries:[{name:fixture,path:fixture,kind:'file'}]});
        if(method==='pinkie.fs.git')return Promise.resolve({repo:false});
        if(method==='pinkie.fs.read')return Promise.resolve({kind:'text',readOnly:true,content:'{}',mtimeMs:1,size:2});
        if(method==='pinkie.nb.load')return Promise.resolve({ok:true,path:root+'/'+fixture,cells:[{cellType:'markdown',source:'只读合成笔记本'}]});
        throw Error('non-read fixture request forbidden');
      }
      return original(method,params,timeout);
    };
    const shown=await wb.show();
    if(shown)await wb.open(fixture,{pinned:true});
    return {shown,owner:typeof Object.getOwnPropertyDescriptor(window,'__pinkieNotebook')?.get==='function'};
  },{fixture,root});
  assert.deepEqual(info,{shown:true,owner:true});
  await page.locator('.pk-nb-host .pk-nb-title').waitFor({state:'visible'});
  assert.equal(await page.locator('.pk-nb-host .pk-nb-title').textContent(),fixture);
  assert.equal(await page.locator('.pk-nb-host .pk-nb-cells').count(),1);
  const calls=await page.evaluate(()=>window.__notebookFixtureCalls);
  assert.ok(calls.some(([m])=>m==='pinkie.fs.read'));
  assert.deepEqual(calls.filter(([m])=>m.startsWith('pinkie.nb.')),[['pinkie.nb.load',root+'/'+fixture]]);
  assert.ok(calls.every(([m])=>!m.startsWith('terminal.')));
});

test('dirty installer upgrade eliminates obsolete dynamic notebook file while retaining native asset entry',()=>{
  const {execFileSync}=require('node:child_process');
  const root=path.join(__dirname,'..'), staged=path.join(installed.runDir,'dirty-native-notebook');
  const control=path.join(staged,'dist','control-ui');
  fs.cpSync(installed.controlUiDir,control,{recursive:true});
  fs.copyFileSync(path.join(installed.packageDir,'pinkie-patches.json'),path.join(staged,'pinkie-patches.json'));
  const entry=path.join(control,'index.html'), html=fs.readFileSync(entry,'utf8');
  const native=html.match(/<script[^>]*type="module"[^>]*src="([^"]*assets\/index-[^/"?]+\.js)"/);
  assert.ok(native,'actual hashed compiled entry');
  fs.writeFileSync(path.join(control,'laolao-workbench-notebook.js'),'// stale notebook dynamic fallback');
  execFileSync(process.platform==='win32'?'python':'python3',[path.join(root,'tools/ui-parity/bundle.py'),'install','--root',root,'--control-ui',control],{stdio:'pipe'});
  const upgraded=fs.readFileSync(entry,'utf8');
  assert.deepEqual([...upgraded.matchAll(/<script[^>]*type="module"[^>]*src="([^"]*assets\/index-[^/"?]+\.js)"/g)].map(x=>x[1]),[native[1]]);
  assert.equal(fs.existsSync(path.join(control,'laolao-workbench-notebook.js')),false);
  assert.doesNotMatch(upgraded,/laolao-workbench-notebook\.js/);
});
