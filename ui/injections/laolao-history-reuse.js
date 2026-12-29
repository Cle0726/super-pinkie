// 长会话里两处「历史越长越费」的活，在这里省掉重复的那部分：
// read：空闲时每隔几秒对一次账（laolao-resume.js），先只要最后几条，和上次整段拉取时一模一样就沿用上次的结果。
// narrow：消息按钮（laolao-message-actions.js）给每个气泡找历史里的那一条，先按编号分好组，不再逐个整段遍历。
(() => {
  "use strict";
  const TAIL = 8;
  // 再旧的地方被改过也看得到：最多一分钟整段重拉一次。
  const FULL_EVERY_MS = 60_000;
  const scans = new WeakMap(); // pane.state -> {sessionKey, client, tail, at, result}

  const tailOf = (page) => page && !page.windowReset && Number.isFinite(page.totalMessages)
    ? JSON.stringify([page.sessionInfo?.sessionId || page.sessionId || "", page.totalMessages, page.messages])
    : "";
  const copy = (result) => ({...result, messages: [...result.messages]});

  const read = async ({pane, sessionKey, client, scan, request, params, live}) => {
    const state = pane.state;
    const sessionId = state.currentSessionId;
    const last = scans.get(state);
    let tail = "";
    try { tail = tailOf(await request("chat.history", {...params(sessionKey, 0), limit: TAIL}, 20000, client)); }
    catch { /* A failed optimization must not prevent the normal scan. */ }
    // 等尾巴的这会儿会话被换掉或重置了：这次对账作废。
    if (!live() || pane.state !== state || state.currentSessionId !== sessionId) return null;
    if (tail && last && last.sessionKey === sessionKey && last.client === client
        && last.tail === tail && Date.now() - last.at < FULL_EVERY_MS) return copy(last.result);
    // 先取尾巴、再整段拉：两次之间来了新消息，下次对账尾巴就对不上，会再拉一次。
    const result = await scan(pane, sessionKey, client);
    // windowReset 是「这一次」的事，留着下次再报会让对账以为又重置了一遍。
    if (tail && result && !result.windowReset) scans.set(state, {sessionKey, client, tail, at: Date.now(), result: copy(result)});
    else scans.delete(state);
    return result;
  };

  // 分组只在当前这一轮同步代码里有效，之后丢掉：历史数组就算原地改过也不会读到旧的。
  let groups = null;
  const groupsOf = (history) => {
    if (!groups) {
      groups = new WeakMap();
      queueMicrotask(() => { groups = null; });
    }
    let byKey = groups.get(history);
    if (byKey) return byKey;
    byKey = new Map();
    const add = (key, item) => {
      const list = byKey.get(key);
      if (!list) byKey.set(key, [item]);
      else if (list[list.length - 1] !== item) list.push(item);
    };
    for (const item of history) {
      const own = [item?.id, item?.messageId].filter((value) => typeof value === "string" && value);
      for (const id of own) add(`msg:${id}`, item);
      if (!own.length && typeof item?.timestamp === "number") add(`msg:${item.role || "unknown"}:${item.timestamp}:`, item);
    }
    groups.set(history, byKey);
    return byKey;
  };
  // 返回可能匹配这个气泡的几条（顺序同历史）；认不认仍由 historyItem 按原规则判断。
  const narrow = (history, messageId) => {
    if (!Array.isArray(history)) return history;
    const byKey = groupsOf(history);
    const id = String(messageId || "");
    const exact = byKey.get(id);
    const stamped = byKey.get(id.slice(0, id.lastIndexOf(":") + 1));
    // Rare collision: let historyItem resolve all candidates in the original order.
    return exact && stamped && exact !== stamped ? history : exact || stamped || [];
  };

  window.Pinkie = window.Pinkie || {};
  window.Pinkie.historyReuse = Object.freeze({read, narrow});
})();
