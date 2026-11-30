// Use the production row/group markup inside the real page; no live user sessions.
export async function addNightSidebarFixture(page) {
  await page.evaluate(() => {
    const manager = document.querySelector('#laolao-session-manager');
    if (!manager) throw new Error('missing session manager');
    const row = (id, title, extra = '', aside = '<time class="pinkie-session-time">12:30</time>') =>
      `<div id="${id}" class="sidebar-recent-session session-row-host ${extra}"><a class="sidebar-recent-session__link"><span class="sidebar-recent-session__name">${title}</span></a><span class="session-row-aside">${aside}</span></div>`;
    manager.innerHTML = `<section class="laolao-group"><div class="laolao-group__head"><span class="laolao-group__label">项目分组</span><span class="laolao-group__count">4</span></div><div class="pinkie-session-date">今天</div>${row('night-normal', '普通会话')}${row('night-active', '当前会话', 'sidebar-recent-session--active')}${row('night-hover', '悬停会话')}${row('night-parent', '父会话')}<div class="pinkie-session-branch">${row('night-child', '子会话', '', '<span class="pinkie-session-icon pinkie-session-status--running"></span>')}</div></section>`;
    const dot = document.createElement('i');
    dot.className = 'pk-ml-dot'; dot.dataset.state = 'running';
    document.querySelector('#night-child').append(dot);
  });
}
