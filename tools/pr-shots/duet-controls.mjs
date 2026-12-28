// Isolated Edge component checks against the sibling core checkout. No build or network.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import * as H from '../../tests/visual/lib/real-harness.mjs';
import {writeSheet} from './duet-scenes.mjs';

const [, , core, out] = process.argv;
const ui = path.resolve(core,'ui/src');
const read = file => fs.readFileSync(path.join(ui,file),'utf8');
const browser = await H.launchRealBrowser(process.env.PINKIE_VISUAL_ENGINE || 'msedge');
const shots = [];
try {
  for (const theme of ['day','night']) {
    const page = await browser.newPage({viewport:{width:800,height:560}});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('**/*', async route => {
      const {pathname,origin} = new URL(route.request().url());
      if (origin !== 'http://localhost') return route.abort();
      if (pathname === '/') return route.fulfill({contentType:'text/html', body:'<!doctype html><body></body>'});
      if (!/^[/a-zA-Z0-9-]+[.]ts$/.test(pathname)) return route.abort();
      await route.fulfill({contentType:'text/javascript',body:stripTypeScriptTypes(read(pathname))});
    });
    await page.goto('http://localhost/?session=agent%3Aproject%3Amain');
    const capture = async (label, locator) => {
      await page.waitForTimeout(150);
      shots.push({theme,label,data:(await locator.screenshot({animations:'disabled'})).toString('base64')});
    };
    await page.addStyleTag({content:['boot/995-env-panel','boot/996-perm-mode','chat/artifacts']
      .map(file=>read('styles/'+file+'.css')).join('\n')});
    await page.evaluate(async night => {
      document.documentElement.dataset.laolaoMode='project';
      document.documentElement.toggleAttribute('data-pinkie-night',night);
      const root=document.documentElement.style;
      root.cssText='font:14px system-ui;--accent:#d6568f;--muted:'+(night?'#c8b8c5':'#655363')+
        ';--text:'+(night?'#f5edf5':'#362431')+';--card:'+(night?'#302633':'#fff')+
        ';--popover:var(--card);background:var(--card);color:var(--text)';
      document.body.innerHTML='<main class="chat-main" style="position:absolute;left:32px;bottom:32px"><div class="agent-chat__composer-controls"></div></main>';
      localStorage.setItem('pinkie.env-panel.open','1');
      const {rememberGatewayMethods}=await import('/lib/gateway-methods.ts');
      const {installPermModeChip}=await import('/lib/perm-mode/perm-mode-chip.ts');
      const {installEnvPanel}=await import('/lib/env-panel/env-panel.ts');
      rememberGatewayMethods({hello:{features:{methods:['pinkie.perm.get','pinkie.perm.set']}}});
      const answers={
        'pinkie.perm.get':{supported:true,mode:'plan'},
        'pinkie.fs.git':{repo:true,branch:'feat/cart',top:'C:/work/shop',changes:[]},
        'pinkie.pr.status':{current:{number:7,title:'购物车改版',state:'OPEN',additions:12,deletions:3},autofix:{on:false,max:3,note:''}},
      };
      window.__laolaoSidebar={gwRequest:async m=>answers[m]};
      const env=installEnvPanel(), perms=installPermModeChip();
      window.disposeDemo=()=>{perms.dispose();env.dispose()};
    },theme==='night');
    page.setDefaultTimeout(4000);
    const toggle=page.getByRole('switch',{name:/检查挂了自动修/});
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    await toggle.hover();
    const track = await toggle.locator('.pk-env__switch').evaluate(el=>getComputedStyle(el).backgroundColor);
    assert.notEqual(track,'rgba(0, 0, 0, 0)');
    await capture('环境面板 · 自动修默认关',page.locator('.pk-env'));
    await page.locator('.pk-perm-mode__chip').click();
    const go=page.locator('.pk-perm-mode__go');
    await go.hover();
    await page.mouse.down();
    assert.notEqual(await go.evaluate(el=>getComputedStyle(el).transform),'none');
    await capture('先出方案 · 按下反馈',page.locator('.pk-perm-mode__menu'));
    await page.mouse.move(1,1);
    await page.mouse.up();
    await page.evaluate(async () => {
      window.disposeDemo();
      const {startPick,describePick,prefillComposer}=await import('/pages/chat/artifact-pick.ts');
      document.body.innerHTML='<main class="chat-main"><div class="pinkie-art-view__body" style="width:430px;height:190px"><iframe style="border:0;width:100%;height:100%" sandbox></iframe></div><div class="agent-chat__composer-combobox"><textarea style="font:14px system-ui;color:inherit;background:inherit;width:430px;height:130px"></textarea></div></main>';
      const frame=document.querySelector('iframe');
      frame.srcdoc='<style>body{font:16px system-ui;padding:20px;color:#542a41;background:#fff6f8}a{color:#99375a}</style><h3>月度销售报告</h3><a class="cta" href="/?token=fixture">查看本月明细<span hidden>hidden-value</span></a><script>document.body.dataset.ran="1"</script>';
      const stop=startPick(frame,{onPick:item=>{
        stop();
        prefillComposer(document,describePick(item,'月度销售报告','report.html'));
      }});
    });
    const anchor=page.frameLocator('iframe').locator('a');
    await page.locator('.pinkie-art-pick-layer').waitFor();
    assert.equal(await page.frameLocator('iframe').locator('body').getAttribute('data-ran'),null);
    const rect=await anchor.boundingBox();
    await page.mouse.move(rect.x+10,rect.y+6);
    await capture('网页作品 · 点选位置',page.locator('.pinkie-art-view__body'));
    await page.mouse.click(rect.x+10,rect.y+6);
    const draft=await page.locator('textarea').inputValue();
    assert.match(draft,/查看本月明细/);
    assert.doesNotMatch(draft,/fixture|hidden-value/);
    await capture('点选后 · 保留草稿',page.locator('textarea'));
    await page.addStyleTag({content:read('styles/chat/rich.css')});
    await page.evaluate(async () => {
      const {createOutputPreview}=await import('/lib/output-preview/output-preview.ts');
      const file=document.createElement('div');
      file.className='pinkie-file-card pinkie-link-file';
      document.body.replaceChildren(file);
      let reads=0;
      createOutputPreview().mountCard(file,{id:'a',path:'notes.md',title:'notes.md'},
        {v:1,size:20},()=>{},async()=>{reads++;return {ok:true};});
      if (reads || file.querySelector('.pinkie-cover')) throw Error('文件链接意外读取封面');

      const {createPlanController}=await import('/pages/chat/plan-controller.ts');
      const {createPlanCardDom}=await import('/pages/chat/plan-card-dom.ts');
      const dom=createPlanCardDom();
      document.body.innerHTML='<div class="chat-group assistant" style="width:360px"><div class="chat-group-messages"></div></div>';
      let done=1;
      const controller=createPlanController({
        getSessionKey:()=> 'fixture', isConnected:()=>true,
        request:async () => ({plan:{updatedAt:Date.now(),items:
          ['核对本月订单','整理退款记录','生成销售趋势图','复查并导出报表'].map((text,i)=>({
            id:String(i),text,status:i<done?'completed':i===done?'in_progress':'pending',
          }))}}),
        onChange:plan=>dom.paint(document.body,plan),
      });
      await controller.refresh();
      document.addEventListener('step-finished',()=>{
        done++;
        controller.handleGatewayEvent({event:'agent',stream:'tool',data:{name:'plan_update',phase:'result'}});
      });
    });
    const plan=page.locator('.pk-plan');
    assert.equal(await plan.locator('.pk-plan__count').innerText(),'1 / 4');
    await capture('收到工具事件前',plan);
    await page.evaluate(()=>document.dispatchEvent(new Event('step-finished')));
    await plan.getByText('2 / 4',{exact:true}).waitFor();
    await capture('同一轮 · 计划实时刷新',plan);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  await writeSheet(browser,shots,out,'controls');
} finally { await browser.close(); }
