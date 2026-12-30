/* 设置区的两种会员页共用一个兑换流程。取消返回 null，不提交，也不覆盖账号状态。 */
(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  Pinkie.resetCard = ({el, btn, state, call, render, renderPlans, modelsChanged}) => {
    function resetDialog(preview) {
      const done = !preview, pending = preview?.pending;
      const title = done ? "本周额度已恢复" : pending ? "核实重置结果" : "周额度重置卡";
      const dialog = el("dialog", "pinkie-reset", document.body);
      dialog.setAttribute("aria-label", title);
      const picture = el("img", "pinkie-reset__art", dialog);
      picture.src = done ? window.__pinkieAsset("/laolao-reset-card-vignette.webp") : window.__pinkieAsset("/laolao-reset-card-ticket.webp");
      picture.alt = "";
      if (done) dialog.classList.add("pinkie-reset--done");
      const copy = el("div", "pinkie-reset__copy", dialog);
      el("h2", "", copy, title);
      if (!done) el("strong", "", copy, `${preview.planName} · 本周已用 ${preview.usedPercent}%`);
      el("p", "", copy, done ? "本周已用额度已清零，会员权益不变。" : pending
        ? "只核实上次的结果，不会再次清零。" : "使用后清零本周已用额度。档位、到期日和下次自然重置时间不变。");
      const buttons = el("div", "pinkie-reset__actions", copy);
      if (!done) btn("取消", "", buttons, () => dialog.close());
      btn(done ? "知道了" : pending ? "核实结果" : "确认重置", "pinkie-reset__primary", buttons, () => dialog.close("yes"));
      return new Promise(resolve => {
        dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "yes"); }, {once: true});
        dialog.showModal();
      });
    }

    async function redeemCode(code) {
      const layer = state.plans, user = state.data?.username;
      const preview = await call("previewCode", {code}, 45000);
      if (!layer?.isConnected || user !== state.data?.username) return null;
      if (preview.kind === "weekly_reset") {
        if (preview.alreadyFull && !preview.pending) throw new Error("本周额度尚未使用，无需重置，卡未消耗。");
        if (!await resetDialog(preview) || !layer.isConnected || user !== state.data?.username) return null;
      }
      return call("redeem", {code}, 60000);
    }

    function afterRedeem(next, upgraded, rerender) {
      state.data = next;
      render();
      if (next.resetApplied) {
        renderPlans("本周额度已恢复。", "success");
        if (state.plans) void resetDialog(null);
        return;
      }
      modelsChanged();
      if (rerender) renderPlans(`已开通 ${state.data?.membership?.name || "会员"}。`, "success", upgraded);
    }
    return {redeemCode, afterRedeem};
  };
})();
