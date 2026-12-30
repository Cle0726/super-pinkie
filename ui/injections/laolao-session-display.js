(() => {
  "use strict";
  // The picker and context meter mount together. Share only their initial display snapshot,
  // never run/queue checks, a forced refresh or compaction evidence.
  let display = null;
  const invalidate = () => { display = null; };
  for (const type of ["pinkie:sidebar-gateway-lost", "pinkie:sidebar-gateway-ready", "pinkie:models-changed",
    "laolao:sessions-changed", "laolao:modechange"]) window.addEventListener?.(type, invalidate, true);
  const displayList = (rpc, key, reader) => {
    const now = Date.now();
    if (display?.key === key && display.rpc === rpc && display.reader !== reader
        && now >= display.at && now - display.at < 250) {
      const shared = display.promise;
      display = null;
      return shared;
    }
    const agentId = /^agent:([^:]+):/.exec(key)?.[1];
    const promise = Promise.resolve(rpc("sessions.list", agentId ? {agentId, limit: 1000} : {limit: 1000}, 15_000))
      .then(result => ({defaults: result?.defaults, sessions: result?.sessions?.filter(row => row.key === key) || []}));
    display = {rpc, key, reader, at: now, promise};
    void promise.catch(() => { if (display?.promise === promise) invalidate(); });
    return promise;
  };

  window.Pinkie = window.Pinkie || {};
  window.Pinkie.sessionDisplay = displayList;
})();
