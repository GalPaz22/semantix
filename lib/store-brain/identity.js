// One shopper, one id. Stores report the same shopper under several session ids:
// the browser makes `sess-…`, the WooCommerce plugin on the server makes `sess_…`,
// and sessions reset. Wherever two ids provably belong to one shopper (they were
// reported on the same order, the engine recorded an old→new session alias, or on
// Garmin a session_link event names both), they are joined, and every layer counts
// the joined id once.
//
// Ids with no such evidence cannot be joined; that is why traffic is given
// as a range (see trafficLayer) and why data health reports how much is linked.

import { sessionLinkPairs } from '../session-links.js';

const LOOKBACK_MS = 120 * 86400000;
const MAX_GROUP = 25; // a "shopper" with more ids than this is a shared or bot id: do not join
const CACHE_MS = 5 * 60000;
const cache = new Map();

export const idFamily = (id) => (typeof id !== 'string' ? 'none' : id.startsWith('sess-') ? 'browser' : id.startsWith('sess_') ? 'server' : 'other');

export function buildIdentity(pairs) {
  const parent = new Map();
  const size = new Map();
  const find = (x) => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r);
    let c = x;
    while (parent.has(c) && parent.get(c) !== r) { const n = parent.get(c); parent.set(c, r); c = n; }
    return r;
  };
  const add = (x) => { if (!parent.has(x)) { parent.set(x, x); size.set(x, 1); } };
  let joined = 0;
  for (const group of pairs) {
    const ids = [...new Set(group.filter((s) => typeof s === 'string' && s))];
    if (ids.length < 2) continue;
    ids.forEach(add);
    for (let i = 1; i < ids.length; i++) {
      const a = find(ids[0]); const b = find(ids[i]);
      if (a === b) continue;
      if (size.get(a) + size.get(b) > MAX_GROUP) continue;
      // Keep a browser id as the name of the group when there is one.
      const [root, child] = idFamily(b) === 'browser' && idFamily(a) !== 'browser' ? [b, a] : [a, b];
      parent.set(child, root); size.set(root, size.get(a) + size.get(b)); joined++;
    }
  }
  const canon = (id) => (typeof id === 'string' && parent.has(id) ? find(id) : id);
  let groups = null;
  const members = (id) => {
    if (!parent.has(id)) return [id];
    if (!groups) { groups = new Map(); for (const x of parent.keys()) { const r = find(x); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(x); } }
    return groups.get(find(id)) || [id];
  };
  return { canon, members, joined, linkedIds: parent.size };
}

// Evidence from the store database: orders reported under several ids, aliases and session links.
export async function identityFor(db, now = Date.now()) {
  const key = `${db.databaseName || 'db'}:${Math.floor(now / CACHE_MS)}`;
  if (cache.has(key)) return cache.get(key);
  const promise = (async () => {
    const from = new Date(now - LOOKBACK_MS);
    const orders = await db.collection('checkout_events').aggregate([
      { $match: { event_type: 'checkout_completed', created_at: { $gte: from }, order_id: { $nin: [null, ''] } } },
      { $group: { _id: '$order_id', s: { $addToSet: { $ifNull: ['$session_id', '$sessionId'] } } } },
      { $match: { 's.1': { $exists: true } } },
    ], { allowDiskUse: true }).toArray().catch(() => []);
    const aliases = await db.collection('session_aliases').find({ timestamp: { $gte: from } }, { projection: { old_session_id: 1, new_session_id: 1 } }).toArray().catch(() => []);
    // The brain still works without the links.
    const links = await sessionLinkPairs(db, from).catch((error) => { console.error('[store-brain] session links unavailable:', error?.message); return []; });
    return buildIdentity([...orders.map((o) => o.s), ...aliases.map((a) => [a.old_session_id, a.new_session_id]), ...links]);
  })();
  cache.set(key, promise);
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  promise.catch(() => cache.delete(key));
  return promise;
}
