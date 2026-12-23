// Pure calculations for the sessions.usage per-model totals (no gateway requests).
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;

export function cacheMetrics(totals = {}) {
  const input = count(totals?.input);
  const read = count(totals?.cacheRead);
  const write = count(totals?.cacheWrite);
  const totalInput = input === null || read === null || write === null
    ? null : input + read + write;
  const validTotal = Number.isSafeInteger(totalInput) ? totalInput : null;
  return {
    totalInput: validTotal,
    cacheRead: read,
    cacheWrite: write,
    rate: validTotal > 0 ? read / validTotal : null,
  };
}

export function aggregateCacheMetrics(models = []) {
  if (!Array.isArray(models) || !models.length) return cacheMetrics();
  const totals = {input: 0, cacheRead: 0, cacheWrite: 0};
  for (const model of models) {
    for (const key of Object.keys(totals)) {
      const value = count(model?.totals?.[key]);
      if (value === null || totals[key] === null) totals[key] = null;
      else totals[key] += value;
    }
  }
  return cacheMetrics(totals);
}
