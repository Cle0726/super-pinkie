import {shoot} from './duet-scenes.mjs';

function planFixture() {
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return;
    const proto = window.WebSocket.prototype, send = proto.send;
    proto.send = function (data) {
      const frame = JSON.parse(data);
      if (frame.method !== 'pinkie.plan.get') return send.call(this, data);
      const items = ['核对本月订单', '整理退款记录', '生成销售趋势图', '复查并导出报表'].map((text,i) => ({
        text, id:String(i), status:['completed','in_progress','pending','pending'][i],
      }));
      const plan = {title:'工作计划', updatedAt:Date.now(), items};
      queueMicrotask(() => this._raw({type:'res', id:frame.id, ok:true, payload:{plan}}));
    };
  });
}

await shoot('plan', async scene => {
  await scene('long-conversation', planFixture, async (page, save) => {
    const card = page.locator('.pk-plan').last();
    await card.waitFor({state:'visible'});
    await save('工作计划 · 进行中', card);
    await card.locator('button').first().click();
    await save('工作计划 · 切换折叠', card);
  });
});
