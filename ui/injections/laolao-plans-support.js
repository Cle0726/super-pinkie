(() => {
  "use strict";
  const Pinkie = window.Pinkie = window.Pinkie || {};
  // 标准会员页与旧版兜底共用；图案是固定线稿，接口文字只写入 textContent。
  Pinkie.plansSupport = (sheet, payment, el, available = false) => {
    const valid = list => (Array.isArray(list) ? list : []).filter(m => typeof m?.name === "string" && m.name.trim() && typeof m.qr === "string"
      && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(m.qr)).slice(0, 4);
    if (!available && !payment?.length) return;
    let loaded = false, loading = false;
    const section = el("section", "pinkie-plans__support", sheet);
    const toggle = el("button", "pinkie-plans__support-toggle", section);
    toggle.type = "button";
    toggle.addEventListener("click", async () => {
      setOpen(detail.hidden);
      if (detail.hidden) return;
      section.scrollIntoView?.({block: "nearest"});
      if (loaded || loading) return;
      loading = true;
      detail.textContent = "正在加载收款码…";
      try {
        const fresh = valid(await Pinkie.official.support());
        detail.replaceChildren();
        show(fresh);
      } catch { detail.textContent = "暂时无法加载，请收起后重新展开。"; }
      finally { loading = false; }
    });
    toggle.innerHTML = `<svg viewBox="0 0 103 82" aria-hidden="true"><g stroke-width="2.5"><path d="M26 45 32 71Q51 79 71 71L77 45M29 50Q51 58 74 50"/><path d="M33 49 38 72M41 51 44 74M48 53 49 74M55 53 54 74M62 51 59 74M70 49 65 72" stroke-width="1.9"/><path d="M32 42C35 33 60 40 72 27 80 32 85 42 76 46Q71 50 65 48 59 53 52 50 45 54 38 49 22 51 23 40 23 36 30 32"/><path d="M38 49C46 43 66 45 75 32M52 50Q71 45 77 36M65 48Q75 44 77 41" stroke-width="1.8"/><path d="M33 39C22 34 31 23 40 22M39 36C47 32 66 33 66 23 66 20 61 18 57 17M34 32Q38 29 45 29"/><path d="M44 16C34 20 35 28 45 28 53 28 62 23 60 19M42 24Q50 23 54 20M53 35Q68 31 66 23" stroke-width="2"/><path d="M50 8C41 5 41 19 50 19S60 5 50 8Z" fill="currentColor" fill-opacity=".32"/><path d="M50 9Q52 3 59 2M56 4Q62 3 66 7L59 6" stroke-width="2.2"/></g><path d="M18 73Q51 82 85 73M30 78Q51 82 71 78M32 68Q51 75 71 68" stroke-width="1.5"/><path fill="currentColor" stroke-width="1.35" d="M20 15Q21 22 25 22 21 23 20 30 19 23 15 22 19 22 20 15ZM84 10Q85 16 89 17 85 18 84 24 83 18 79 17 83 16 84 10Z"/><path d="M12 43h.2M91 34h.2M30 11h.2" stroke-width="3.2"/></svg>`;
    el("span", "pinkie-plans__support-title", toggle, "支持碧琪 · 请吃块小蛋糕");
    const action = el("span", "pinkie-plans__support-action", toggle);
    const detail = el("div", "pinkie-plans__support-detail", section);
    detail.id = "pinkie-plans-support-detail";
    toggle.setAttribute("aria-controls", detail.id);
    function setOpen(open) {
      detail.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      action.textContent = open ? "收起收款码 ▴" : "展开收款码 ▾";
    }
    setOpen(false);
    if (payment?.length) show(valid(payment));
    function show(methods) {
      if (!methods.length) return section.remove();
      loaded = true;
      const codes = el("div", "pinkie-plans__codes", detail);
      for (const {name, qr} of methods) {
        const figure = el("figure", "", codes), image = el("img", "", figure);
        image.alt = name + "收款码";
        image.addEventListener("error", () => {
          figure.remove();
          if (!codes.children.length) section.remove();
        });
        image.src = qr;
        el("figcaption", "", figure, name);
      }
      el("p", "", detail, "扫码可备注注册邮箱或昵称；如需升级会员或重置卡，核实后发兑换码");
    }
  };
})();
