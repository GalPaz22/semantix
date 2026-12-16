// Short in-memory cache so the screen and the agents share one read per store.
const store = new Map();
const TTL_MS = 3 * 60 * 1000;

export function cached(key, fn) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = Promise.resolve().then(fn);
  store.set(key, { at: Date.now(), value });
  value.catch(() => store.delete(key));
  if (store.size > 200) store.delete(store.keys().next().value);
  return value;
}

// Drop every entry whose key starts with `prefix` (after new data was saved).
export function forget(prefix) {
  for (const key of [...store.keys()]) if (key.startsWith(prefix)) store.delete(key);
}
