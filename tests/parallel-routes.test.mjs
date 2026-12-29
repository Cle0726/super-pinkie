import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {deskHintBlock} from '../services/mode-architecture/desk.mjs';
import {phonePlaybookBlock} from '../services/mode-architecture/phone-playbooks.mjs';
import {controlHint,controlPlan} from '../services/mode-architecture/parallel-control.mjs';
import {browserTurnHint} from '../services/mode-architecture/browser-performance.mjs';

const web=[
  ['帮我在这两个网页查找原文「必须预约」，别点击','find_text'],
  ['看看哪些网页写了退款条件','find_text'],
  ['查一下官网的学生月费和年费','prices'],
  ['查看内置浏览器里三个网页的报价，不要下载','prices'],
  ['只找网站下载入口，不要点击','links'],
];
const desktop=[
  ['找标题里带周报的窗口','window_find'],
  ['帮我筛选标题包含方案的窗口','window_find'],
  ['只找软件里的预览按钮，不要点击','window_probe'],
  ['看下 Excel 导出按钮在哪，别点','window_probe'],
  ['检查客户端里的输入框和复选框是否可用','window_probe'],
  ['等剪映导出完成再通知我','window_wait'],
  ['只读看看 Blender 的渲染按钮能点吗','window_probe'],
  ['等到软件显示「渲染完成」告诉我','window_wait'],
  ['帮我盯着桌面软件的导出进度，出现失败提醒我','window_wait'],
];

test('desktop and phone route read-only requests without loading, recommending or saving workflows',()=>{
  let calls=0;
  const opts={platform:'win32',isPhone:true,store:{list(){calls++;return [{name:'bad-flow',fails:0,vars:[]}];}}};
  for(const plan of [deskHintBlock,phonePlaybookBlock]){
    for(const [prompt,template] of [...web,...desktop]){
      const hint=plan(prompt,opts);
      assert.ok(hint.includes(template),prompt+' => '+hint);
      assert.doesNotMatch(hint,/run_steps|outputFile|bad-flow|save_flow|computer_flow|window_form|expect_label\b|replay/);
      if(template.startsWith('window_')){
        assert.match(hint,/只在后台操作/);
        assert.doesNotMatch(hint,/app_browser/);
      }else{
        assert.match(hint,/app_browser/);
        assert.doesNotMatch(hint,/window_|computer/);
      }
    }
    for(const prompt of ['不要操作电脑','不要点击软件里的按钮','只解释怎么查看软件的控件','别打开网页查价格','今天阳光不错'])
      assert.equal(plan(prompt,opts),'',prompt);
  }
  assert.equal(calls,0);
});

test('browser hook and desktop planner agree on public evidence, read-only links and handoff, no user text in hints',()=>{
  for(const [prompt,template] of web){
    const text=prompt+' https://site.test/?q=private';
    const hint=browserTurnHint(text)?.appendSystemContext;
    assert.ok(hint?.includes('template='+template),prompt);
    assert.doesNotMatch(hint,/site\.test|private|必须预约|退款条件|顶层 steps|vision/);
  }
  assert.equal(browserTurnHint('别点击 https://site.test'),undefined);
  assert.equal(browserTurnHint('只解释怎么在内置浏览器里查找价格'),undefined);
  assert.equal(browserTurnHint('打开 https://site.test 登录后查看报价'),undefined);
  assert.match(controlHint('登录官网查看报价','win32'),/接管/);
  assert.match(controlHint('帮我在网页站内搜索关键词年费','win32'),/template=search/);
  assert.match(controlHint('帮我在网页上看价格图表','win32'),/template=chart/);
});

test('mixed tasks isolate the web and desktop; new helpers do not override other routes or authorize writes',()=>{
  const mixed='在官网查报价，再检查本地 Excel 的导出按钮，别点击';
  const plan=controlPlan(mixed,'win32');
  assert.equal(plan.kind,'mixed');
  assert.ok(plan.inspection);
  for(const planner of [deskHintBlock,phonePlaybookBlock]){
    const hint=planner(mixed,{isPhone:true,platform:'win32'});
    assert.match(hint,/混合操控.*app_browser.*原标签.*template=prices.*window_probe.*只在后台操作/);
    assert.doesNotMatch(hint,/save_flow|outputFile|run_steps/);
  }
  assert.equal(controlHint('检查桌面软件的导出按钮','darwin'),'');
  assert.match(controlHint('帮我在桌面软件填表，不要提交','win32'),/window_form/);
  assert.match(controlHint('操作电脑上的未知软件','win32'),/get_window_state/);
  assert.equal(controlPlan('打开网页查价格 https://site.test/demo.exe','win32').kind,'web');
  assert.equal(controlPlan('电脑上的浏览器打开网页查报价','win32').kind,'web');
  assert.equal(controlPlan('窗口里的按钮在哪','win32').kind,'desktop');
  assert.equal(controlPlan('浏览器是否支持多标签','win32'),undefined);
});

test('execution is scoped to an existing tab or two verified local windows, not generic workflows or clipboard',()=>{
  const opts={platform:'win32',isPhone:true,store:{list:()=>[{name:'OLD',fails:0,vars:[]}]}};
  for(const planner of [deskHintBlock,phonePlaybookBlock]){
    const draft=planner('帮我在内置浏览器把以下三个字段填成草稿，不要提交，批量填写',opts);
    assert.match(draft,/app_browser fast template=draft.*tabId.*url.*fields/);
    const transfer=planner('帮我把项目窗口的标题转填到另一个软件的备注框',opts);
    assert.match(transfer,/window_transfer.*source.*mapping/);
    assert.match(transfer,/只在后台操作/);
    assert.doesNotMatch(draft+transfer,/OLD|run_steps|save_flow|outputFile|run_flow/);
    assert.doesNotMatch(planner('只检查窗口，别转填或修改',opts),/window_transfer|window_form|run_steps/);
    assert.doesNotMatch(planner('帮我把验证码从软件转填到另一个窗口',opts),/window_transfer/);
    assert.doesNotMatch(planner('只核对网页的输入框，不要填表',opts),/template=draft|按字段名 fill/);
  }
  const hook=browserTurnHint('帮我在内置浏览器批量填写两个字段到草稿');
  assert.match(hook.appendSystemContext,/template=draft/);
  assert.doesNotMatch(hook.appendSystemContext,/顶层 steps/);
});

test('WeChat, QQ and WPS short transfers pin context, browser stays browser',async()=>{
  const {controlPlan}=await import('../services/mode-architecture/parallel-control.mjs');
  for(const text of ['把微信草稿转填到WPS','把WPS中的一项转填到QQ草稿','把QQ草稿复制到微信草稿']){
    const plan=controlPlan(text,'win32');
    assert.match(plan.hint,/window_transfer/);
    assert.match(plan.hint,/context_label/);
  }
  assert.equal(controlPlan('打开微信网页版查看通知','win32').kind,'web');
  assert.doesNotMatch(controlPlan('打开QQ音乐查看状态','win32').hint,/context_label/);
});

import {startupControlProfile, createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {AppBrowserServers,createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';
test('startup adapts both planners without a desktop call, a stale flow or an external browser', async t=>{
  const env={PINKIE_APP_BROWSER_ENDPOINT:'{invalid',PINKIE_BROWSER_DESK:'1'};
  const profile=startupControlProfile(env,null,'win32');
  assert.deepEqual(profile.initial,{desktop:'read_only',embeddedBrowser:false,fast:true});
  const disabled=startupControlProfile({PINKIE_HALO_OFF:'1'},{},'win32');
  const store={list(){assert.fail('do not list saved writes');}};
  for(const plan of [deskHintBlock,phonePlaybookBlock]){
    const opts={platform:'win32',profile,store,isPhone:true};
    const hint=plan('帮我在桌面软件填写表单',opts);
    assert.match(hint,/只读核对/);
    assert.doesNotMatch(hint,/window_form|run_steps|save_flow/);
    assert.match(plan('帮我在桌面软件填写表单',{...opts,profile:disabled}),/停止整机操控/);
    assert.match(plan('查一下官网的学生月费',opts),/未连接/);
    assert.match(plan('对比两张表 a.csv b.csv',opts),/sheet_compare/);
    const late={inspect:()=>({...profile.initial,embeddedBrowser:true,fast:false})};
    assert.match(plan('查一下官网的学生月费',{...opts,profile:late}),/snapshot/);
    assert.match(plan('查一下官网的学生月费',{...opts,profile:{inspect:()=>({...profile.initial,embeddedBrowser:true})}}),/prices/);
  }
  const result=await createCuaComputerTool({},undefined,{PINKIE_HALO_OFF:'1'},{}).execute('test',{action:'control_profile'});
  assert.equal(result.details.desktop,'unavailable');
  assert.deepEqual(result.details.templates,[]);
  const servers=new AppBrowserServers({environment:env,systemBrowser:true,systemOpener:()=>assert.fail()});
  servers.backgroundOnly=true;
  t.after(()=>servers.dispose());
  const tool=createAppBrowserTool({sessionKey:'agent:main:duet'},{servers});
  const reply=await tool.execute('offline',{action:'snapshot'});
  assert.equal(reply.details.ok,false);
  assert.doesNotMatch(JSON.stringify(reply),/改用 browser 工具/);
});
