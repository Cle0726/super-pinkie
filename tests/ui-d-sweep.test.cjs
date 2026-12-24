const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('D sweep localizes navigation, picker, and duplicate-message chrome', async () => {
  const labels = [
    ['Close navigation', '收起导航'],
    ['Open session menu', '打开会话菜单'],
    ['Color mode: System', '配色：跟随系统'],
    ['Color mode: Light', '配色：浅色'],
    ['Color mode: Dark', '配色：深色'],
    ['Other models', '其他模型'],
    ['Mm models', 'Mm 模型'],
    ['Use default reasoning (Off)', '使用默认思考强度（关闭）'],
    ['Speed', '速度'],
    ['Attached image', '附件图片'],
    ['Chat', '聊天'],
    ['Overview', '概览'],
    ['More', '更多'],
    ['New session', '新会话'],
    ['Worktrees', '工作树'],
    ['Cron', '定时任务'],
    ['Usage', '使用情况'],
    ['Try again', '再试一次'],
    ['Keep waiting', '继续等待'],
    ['Open command palette', '打开命令面板'],
    ['Collapse sidebar', '收起侧边栏'],
    ['Activity', '活动'],
    ['Instances', '实例'],
    ['Sessions', '会话'],
    ['Cron Jobs', '定时任务'],
    ['Tasks', '任务'],
    ['Agents', '代理'],
    ['Skills', '技能'],
    ['Skill Workshop', '技能工坊'],
    ['Nodes', '节点'],
    ['Dreaming', '梦境'],
    ['Sort sessions', '排序会话'],
    ['All sessions', '全部会话'],
    ['Edit pinned items', '自定义侧边栏'],
    ['Settings', '设置'],
    ['Docs', '文档'],
    ['Pair mobile device', '配对移动设备'],
    ['Gateway status: Online', '网关状态：在线'],
    ['Session filters', '会话筛选'],
    ['Token', '词元'],
    ['direct', '单聊'],
    ['Agent', '智能体'],
    ['Previous', '上一页'],
    ['Mark as unread', '标记为未读'],
    ['Fork', '分叉会话'],
    ['Gateway 状态：在线', '网关状态：在线'],
    ['Settings view', '设置视图'],
    ['Your local chat identity', '你在本机的聊天身份'],
    ['Assistant identity', '助手身份'],
  ];
  const {translateCases,withNativePhrases}=await import('./helpers/native-phrases-real.mjs');
  const cases=labels.map(([value,target])=>({value,target,html:'<span></span>'}));
  cases.push(...[
    ['3 consecutive identical messages collapsed','连续 3 条相同消息已折叠','<span></span>'],
    ['Message context for t-1','消息信息：t-1','<span></span>'],
    ['Showing last 10 messages (2 hidden).','显示最近 10 条消息（已隐藏 2 条）','<span></span>'],
    ['just now','刚刚','<span class="stat-value"></span>'],
    ['just now','刚刚','<span class="ov-recent__time"></span>'],
    ['just now','刚刚','<table class="sessions-table"><tbody><tr><td></td></tr></tbody></table>'],
    ['now','刚刚','<span class="sidebar-recent-session"></span>'],
    ['per page','条/页','<span class="data-table-pagination__size"></span>'],
    ['-','–','<span class="data-table-pagination__info"></span>'],
    ['of','条，共','<span class="data-table-pagination__info"></span>'],
    ['rows','条','<span class="data-table-pagination__info"></span>'],
    ['New session','新会话','<select><option></option></select>'],
    ['2K tokens · 5 msgs','2K 词元 · 5 条消息','<span class="ov-card__hint"></span>'],
    ['3 active','3 项运行中','<span class="ov-card__hint"></span>'],
  ].map(([value,target,html])=>({value,target,html})));
  const results=await translateCases(cases);
  results.forEach((row,index)=>assert.equal(row.text,cases[index].target,cases[index].value));
  await withNativePhrases(async page=>{
    await page.evaluate(()=>{
      const el=document.createElement('section');el.id='phrase-attribute-sweep';document.querySelector('openclaw-app').append(el);
      for(const [name,tag] of [['title','button'],['aria-label','button'],['alt','img'],['placeholder','input']]){const child=document.createElement(tag);el.append(child);child.setAttribute(name,'Open session menu');}
    });
    try{await page.waitForFunction(()=>['title','aria-label','alt','placeholder'].every(name=>document.querySelector('#phrase-attribute-sweep ['+name+']')?.getAttribute(name)==='打开会话菜单'));}
    finally{await page.evaluate(()=>document.querySelector('#phrase-attribute-sweep')?.remove());}
  });

});

test('D sweep keeps the combined picker inside narrow windows', () => {
  const css = read('ui/injections/laolao-theme.css');
  // The narrow-window picker no longer escapes the composer with a fixed
  // :has() offset. It is bounded to the viewport and raised above its host,
  // which is what actually keeps it inside a 320px window.
  assert.match(css, /width: min\(304px, calc\(100vw - 24px\)\)/);
  assert.match(css, /max-height: min\(430px, calc\(100vh - 106px\)\)/);
  assert.match(css, /\.agent-chat__composer-shell:has\(\.chat-controls__model\[open\]\) \{ z-index: 50; \}/);
});

require('node:test').after(async()=>{await (await import('./helpers/native-phrases-real.mjs')).closePhrases()});
