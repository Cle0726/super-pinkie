const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

let browser, openNativePhrases, localizeSamples;
test.before(async()=>{
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  ({openNativePhrases,localizeSamples}=await import('./helpers/native-phrases.mjs'));
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
});
test.after(async()=>browser?.close());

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
  const page=await openNativePhrases({newPage:async options=>{
    const page=await browser.newPage({...options,locale:'zh-CN'});
    await page.addInitScript(()=>localStorage.setItem('openclaw.i18n.locale','zh-CN'));
    return page;
  }});
  try {
    assert.deepEqual(await localizeSamples(page,labels.map(([value])=>({value,chain:[['button','']]}))),labels.map(([,target])=>target));
    const scoped=[
      ['2 consecutive identical messages collapsed','连续 2 条相同消息已折叠',[['div','']]],
      ['Message context for abc','消息信息：abc',[['div','']]],
      ['Showing last 12 messages (3 hidden).','显示最近 12 条消息（已隐藏 3 条）',[['div','']]],
      ['just now','刚刚',[['span','stat-value']]],
      ['just now','刚刚',[['span','ov-recent__time']]],
      ['just now','刚刚',[['table','sessions-table'],['tbody',''],['tr',''],['td','']]],
      ['per page','条/页',[['span','data-table-pagination__size']]],
      ['-','–',[['span','data-table-pagination__info']]],
      ['of','条，共',[['span','data-table-pagination__info']]],
      ['rows','条',[['span','data-table-pagination__info']]],
      ['General','常规',[['select',''],['option','']]],
      ['now','刚刚',[['span','sidebar-recent-session']]],
      ['12 tokens · 3 msgs','12 词元 · 3 条消息',[['span','ov-card__hint']]],
      ['4 active','4 项运行中',[['span','ov-card__hint']]],
      ...['just now','now','per page','-','of','rows','12 tokens · 3 msgs','4 active'].map(value=>[value,value,[['span','']]]),
    ];
    assert.deepEqual(await localizeSamples(page,scoped.map(([value,,chain])=>({value,chain}))),scoped.map(([,target])=>target));
    // The observed attributes are translated without replacing the nodes.
    const attrs=await page.evaluate(()=>{
      const root=document.createElement('div');
      root.innerHTML='<button title="Close navigation" aria-label="Open session menu"></button><img alt="Attached image"><input placeholder="Search messages...">';
      document.body.append(root);
      window.Pinkie.phrases.localizeAddedSubtree(root);
      return [root.children[0].title,root.children[0].getAttribute('aria-label'),root.children[1].alt,root.children[2].placeholder];
    });
    assert.deepEqual(attrs,['收起导航','打开会话菜单','附件图片','搜索消息…']);
  }finally{await page.close();}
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
