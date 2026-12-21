// The Pages sender accepts at most 30 recipients per request. Bound both
// concurrent network work and the time spent waiting for one slow batch.
const MAX_BATCH = 30;
const PARALLEL = 3;

export async function pushFanout(fanoutUrl, fanoutSecret, payload, targets, { sync = false, send = fetch } = {}) {
  // Deduplicate only within this event. A later event may target the same device.
  const latest = new Map();
  for (const target of targets) {
    if (typeof target?.endpoint === 'string' && target.endpoint && target.auth && target.p256dh) {
      latest.set(target.endpoint, target);
    }
  }
  const unique = [...latest.values()];
  const results = new Map();
  let cursor = 0;
  async function worker() {
    while (cursor < unique.length) {
      const batch = unique.slice(cursor, cursor + MAX_BATCH);
      cursor += MAX_BATCH;
      try {
        const response = await send(fanoutUrl, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(sync ? 20000 : 8000),
          headers: { 'Content-Type': 'application/json', 'X-Push-Secret': fanoutSecret },
          body: JSON.stringify({ ...payload, targets: batch, ...(sync ? { sync: true } : {}) }),
        });
        if (!response.ok) console.error('[pushFanout] rejected', response.status);
        if (sync && response.ok) {
          const data = await response.json();
          if (!Array.isArray(data?.results)) continue;
          const allowed = new Set(batch.map(t => t.endpoint));
          for (const item of data.results) {
            if (allowed.has(item?.endpoint) && Number.isInteger(item.status)) results.set(item.endpoint, item);
          }
        } else {
          await response.body?.cancel();
        }
      } catch {
        // Do not retry a potentially accepted notification or log endpoint details.
        console.error('[pushFanout] batch failed');
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, Math.ceil(unique.length / MAX_BATCH)) }, worker));
  if (sync) return targets.map(t => results.get(t?.endpoint) ?? { endpoint: t?.endpoint, status: 0 });
}
