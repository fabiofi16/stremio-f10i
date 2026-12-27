const TIMEOUT_MS = 8000;
const MAX_ENTRIES = 20000;

export async function getJson(url, headers = {}, timeoutMs = TIMEOUT_MS) {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'stremio-f10i/0.1', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 404) return null;
  // Only the host is reported: the query string can hold an API key.
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

/** Remembers results in memory, and shares one request between simultaneous callers. */
export function createCache(ttlMs) {
  const entries = new Map();
  return function cached(key, load) {
    const hit = entries.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = Promise.resolve().then(load);
    entries.delete(key);
    entries.set(key, { value, expires: Date.now() + ttlMs });
    if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
    // Failures are not remembered, so the next request tries again.
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  };
}

export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
