/* 手动兑换与碧琪来信共用同一张信笺。服务端回读成功后才让指针和用量归零。 */
(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  const reduced = () => document.documentElement?.hasAttribute("data-pinkie-reduce-motion")
    || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const ease = "cubic-bezier(.22,.75,.22,1)";

  Pinkie.resetCard = ({el, btn, state, call, render, renderPlans, modelsChanged, feedback, plainError}) => {
    const shown = new Set();
    let presenting = false, active = null, checking = false, waitingId = null;
    const current = () => state.data?.loggedIn && !state.data.expired ? state.data.membership : null;
    const same = user => state.data?.username === user && !state.data.expired;
    const cards = () => current()?.gifts || [];
    const art = (parent, file, cls) => {
      const image = el("img", cls, parent);
      image.src = window.__pinkieAsset("/laolao-reset-card-" + file + ".webp");
      image.alt = "";
      return image;
    };

    function instrument(dialog, copy, percent) {
      const meter = el("div", "pinkie-reset__meter", copy);
      el("span", "", meter, "本周已用");
      const counter = el("span", "pinkie-reset__number", meter);
      const reel = el("span", "pinkie-reset__reel", counter);
      const value = Math.max(0, Math.min(100, Math.ceil(Number(percent) || 0)));
      el("span", "", reel, value + "%");
      const bar = el("i", "", el("span", "pinkie-reset__track", meter));
      bar.style.transform = `scaleX(${value / 100})`;
      const clock = el("div", "pinkie-reset__clock", dialog);
      clock.setAttribute("aria-hidden", "true");
      const hand = el("span", "pinkie-reset__hand", clock);
      const spot = el("div", "pinkie-reset__spot", dialog);
      spot.setAttribute("aria-hidden", "true");
      const stamp = Pinkie.accountGate?.sealElement?.();
      if (stamp) { stamp.className = "pinkie-reset__wax"; spot.append(stamp); }
      const balloons = art(dialog, "ticket", "pinkie-reset__lift");
      art(dialog, "ticket", "pinkie-reset__night-wax");
      const ripple = el("span", "pinkie-reset__ripple", spot);
      const emblem = art(dialog, "emblem", "pinkie-reset__emblem");
      return async () => {
        if (reduced() || !hand.animate) return;
        dialog.classList.add("pinkie-reset--turning");
        const play = (node, frames, duration, delay = 0, easing = ease) =>
          node.animate(frames, {duration, delay, easing, fill: "forwards"});
        // 固定行高的数字带只做一次合成层平移；不在每帧改文字或宽度。
        reel.setAttribute("aria-hidden", "true");
        meter.setAttribute("aria-label", "正在恢复本周额度");
        for (let n = value - 1; n >= 0; n--) el("span", "", reel, n + "%");
        const turn = "cubic-bezier(.35,.04,.19,1)";
        // 分帧停在完整的一行，避免两行半截数字同时出现在表窗。
        if (value) {
          const frames = Array.from({length: value + 1}, (_, i) => ({offset: i / value,
            transform: `translateY(-${i * 100}%)`, easing: "steps(1, end)"}));
          play(reel, frames, 1210, 0, turn);
        }
        play(bar, [{transform: bar.style.transform}, {transform: "scaleX(0)"}], 1210, 0, turn);
        play(balloons, [{transform: "translateY(0)"}, {transform: "translateY(-1.3%) rotate(.6deg)", offset: .58},
          {transform: "translateY(0)"}], 1330);
        play(hand, [{transform: "rotate(0deg)", opacity: 0}, {opacity: 1, offset: .09},
          {transform: "rotate(-720deg)", opacity: 1}], 1220, 0, turn);
        play(emblem, [{transform: "rotate(0)"}, {transform: "rotate(-360deg) scale(1.08)"}, {transform: "rotate(-360deg)"}], 1250);
        if (stamp) play(stamp, [{transform: "rotate(-10deg)", opacity: 0}, {transform: "translateY(-14%) rotate(-18deg) scale(1.2)", opacity: 1, offset: .42},
          {transform: "scale(.88) rotate(-7deg)", offset: .66}, {transform: "scale(1.06) rotate(-12deg)", offset: .83},
          {transform: "rotate(-10deg)", opacity: 1}], 640, 450);
        play(ripple, [{transform: "scale(.7)", opacity: .8}, {transform: "scale(2.2)", opacity: 0}], 550, 840);
        for (let i = 0; i < 9; i++) {
          const angle = (i * 2 * Math.PI) / 9, radius = 72 + i % 3 * 13;
          const spark = el("i", "pinkie-reset__spark", spot);
          const travel = r => `translate(${Math.cos(angle) * r}px,${Math.sin(angle) * r}px)`;
          play(spark, [{transform: travel(18) + " scale(.2)", opacity: 0},
            {transform: travel(radius * .72) + " scale(1)", opacity: .92, offset: .4},
            {transform: travel(radius) + " scale(.3)", opacity: 0}], 490, 840 + (i % 3) * 35);
        }
        const end = play(dialog, [{opacity: 1}, {opacity: 0, transform: "translateY(-5px)"}], 170, 1310);
        await end.finished.catch(() => {});
      };
    }

    function doneDialog() {
      const dialog = el("dialog", "pinkie-reset pinkie-reset--done", document.body);
      dialog.setAttribute("aria-label", "本周额度已满血回满");
      art(dialog, "vignette", "pinkie-reset__art");
      const copy = el("div", "pinkie-reset__copy", dialog);
      el("h2", "", copy, "本周额度已满血回满");
      el("p", "", copy, "怀表拨回了起点。\n没写完的故事，碧琪陪你慢慢写。");
      btn("知道了", "pinkie-reset__primary", el("div", "pinkie-reset__actions", copy), () => dialog.close());
      dialog.addEventListener("close", () => { dialog.remove(); active = null; }, {once: true});
      active = dialog;
      dialog.showModal();
    }

    function resetDialog(preview, submit, gift = null) {
      if (active) return Promise.resolve(null);
      const pending = preview.pending, full = !pending && preview.usedPercent === 0;
      const title = gift ? gift.title : pending ? "核实重置结果" : "周额度重置卡";
      Pinkie.official?.loadSerif?.();
      const dialog = el("dialog", "pinkie-reset", document.body);
      active = dialog;
      dialog.setAttribute("aria-label", title);
      art(dialog, "ticket", "pinkie-reset__art");
      const copy = el("div", "pinkie-reset__copy", dialog);
      const letter = el("div", "pinkie-reset__letter", copy);
      letter.tabIndex = -1;
      letter.setAttribute("autofocus", "");
      el("small", "", letter, gift ? "来自 " + gift.sender : "Super Pinkie · " + preview.planName);
      el("h2", "", letter, title);
      if (gift) el("p", "", letter, gift.message);
      if (pending || full || !gift) el("p", "pinkie-reset__note", letter, pending
        ? "只核实上次的结果，不会再次清零。" : full
          ? "本周额度还是满的，先替你收进卡包，用完随时一键重置！"
          : "只清零本周已用额度。档位、到期日和下次自然重置时间不变。");
      const rewind = instrument(dialog, copy, preview.usedPercent);
      const foot = el("div", "pinkie-reset__foot", copy);
      const info = el("div", "pinkie-reset__info", foot);
      info.setAttribute("role", "status");
      const buttons = el("div", "pinkie-reset__actions", foot);
      let busy = false, result = null;
      const dismiss = () => { if (!busy) dialog.close(); };
      if (!full) btn(gift ? "先收进卡包" : "取消", "", buttons, dismiss);
      const label = pending ? "核实结果" : gift ? "立即使用 · 恢复本周额度" : "确认重置";
      btn(full ? "开心收下" : label, "pinkie-reset__primary", buttons, full ? dismiss : async () => {
        if (busy) return;
        busy = true;
        dialog.setAttribute("aria-busy", "true");
        for (const button of buttons.children) button.disabled = true;
        info.textContent = "正在核实本周用量…";
        try {
          result = await submit();
        } catch (error) {
          info.textContent = plainError(error);
          busy = false;
          dialog.removeAttribute("aria-busy");
          for (const button of buttons.children) button.disabled = false;
          return;
        }
        if (result?.resetApplied) {
          info.textContent = "正在拨回怀表…";
          // 核销已完成，动画被系统打断也不能重新启用「使用」。
          await rewind().catch(() => {});
        }
        dialog.close();
      });
      return new Promise(resolve => {
        dialog.addEventListener("cancel", e => { if (busy) e.preventDefault(); });
        dialog.addEventListener("close", () => {
          dialog.remove(); active = null;
          resolve(result);
        }, {once: true});
        dialog.showModal();
        if (letter.scrollHeight > letter.clientHeight) letter.tabIndex = 0;
      });
    }

    async function redeemCode(code) {
      const layer = state.plans, user = state.data?.username;
      const preview = await call("previewCode", {code}, 45000);
      if (!layer?.isConnected || !same(user)) return null;
      if (preview.kind !== "weekly_reset") return call("redeem", {code}, 60000);
      if (preview.alreadyFull && !preview.pending) throw new Error("本周额度尚未使用，无需重置，卡未消耗。");
      const result = await resetDialog(preview, () => layer.isConnected && same(user) ? call("redeem", {code}, 60000) : null);
      return same(user) ? result : null;
    }

    function afterRedeem(next, upgraded, rerender) {
      state.data = next;
      render();
      if (next.resetApplied) {
        if (state.plans) renderPlans("本周额度已恢复。", "success");
        doneDialog();
        return;
      }
      modelsChanged();
      if (rerender) renderPlans(`已开通 ${state.data?.membership?.name || "会员"}。`, "success", upgraded);
    }

    const blocked = () => document.visibilityState === "hidden" || Pinkie.accountGate?.isOpen?.()
      || document.querySelector("#laolao-splash, #pinkie-account-gate, #pinkie-feedback-onboarding, dialog[open]")
      || document.documentElement.getAttribute("data-laolao-workspace-dock") === "1"
      || window.location?.search?.includes("laolao-dock=1");
    async function openGift(gift, auto = false) {
      if (presenting || active || !current()) return;
      const user = state.data.username, id = gift.id;
      presenting = true;
      try {
        if (gift.seen_at == null && waitingId !== id) {
          const ack = await call("ackGift", {id, action: "seen"}).catch(() => null);
          if (!same(user) || (auto && !ack)) return;
          if (ack) { shown.add(id); gift.seen_at = ack.seen_at; }
          if (auto && ack.first === false) return;
          // 如果回执途中窗口失焦或出现登录门，保留本机的首次展示权，待界面空闲再打开。
          if (auto && blocked()) { waitingId = id; return; }
        }
        if (!same(user) || !cards().some(g => g.id === id)) return;
        if (waitingId === id) waitingId = null;
        const next = await resetDialog({...current(), pending: gift.pending}, () =>
          same(user) ? call("useGift", {id}, 60000) : null, gift);
        if (!same(user)) return;
        if (next) afterRedeem(next);
        else {
          gift.dismissed_at = Date.now();
          void call("ackGift", {id, action: "dismiss"}).catch(() => {});
        }
      } finally { presenting = false; }
    }

    async function offer() {
      if (checking || presenting || active || state.busy || state.redeeming) return;
      const gift = cards().find(g => g.id === waitingId && g.dismissed_at == null)
        || cards().find(g => g.seen_at == null && g.dismissed_at == null && !shown.has(g.id));
      if (!gift || blocked()) return;
      checking = true;
      try {
        const fb = await feedback().catch(() => null);
        if (!fb || (fb.ok && fb.isRelease && !fb.asked) || blocked() || !cards().includes(gift)) return;
        await openGift(gift, true);
      } finally { checking = false; }
    }

    function renderGifts(parent) {
      const gifts = cards();
      if (!gifts.length) return;
      const strip = el("section", "pinkie-reset-pack", parent);
      art(strip, "emblem", "pinkie-reset-pack__mark");
      el("strong", "", strip, `碧琪送你的重置卡（${gifts.length} 张）`);
      const list = el("div", "", strip);
      for (const gift of gifts) btn((gift.pending ? "核实结果 · " : "") + gift.title, "", list, () => void openGift(gift));
    }
    return {redeemCode, afterRedeem, renderGifts, offer, isBusy: () => presenting || Boolean(active)};
  };
})();
