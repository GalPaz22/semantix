// One shopper, one id. Stores report the same shopper under several session ids:
// the browser makes `sess-…`, the WooCommerce plugin on the server makes `sess_…`,
// and sessions reset. Wherever two ids provably belong to one shopper (they were
// reported on the same order, or the engine recorded an old→new session alias),
// they are joined, and every layer counts the joined id once.
//
// Ids that never meet on an order cannot be joined; that is why traffic is given
// as a range (see trafficLayer) and why data health reports how much is linked.
//
// A third piece of evidence comes from the browsing beacon (visitor_profiles). The
// Garmin plugin reports add-to-cart from the server under its own `sess_…` id, while
// the beacon records the same click in the browser (recent_clicks, k "add_to_cart",
// with the product id). When exactly one browser clicked add-to-cart on the same
// product within two minutes of the server event, both ids are one shopper. Without
// this, a real shopper who added to cart and left looked like a crawler (a lone
// server-side add, see ghosts.js). On Garmin (17-18.12), 84 of 85 such matches were
// unique, and shifting the server times by three hours matched none.

const LOOKBACK_MS = 120 * 86400000;
const MAX_GROUP = 25; // a "shopper" with more ids than this is a shared or bot id: do not join
const CACHE_MS = 5 * 60000;
const BEACON_LOOKBACK_MS = 30 * 86400000; // recent_clicks keeps only the last clicks per browser
export const BEACON_MATCH_MS = 2 * 60000;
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

// Pairs [browser id, server id] for server-side add-to-cart events that exactly one
// browser clicked (same product, within BEACON_MATCH_MS). The browser id comes first
// so it names the group even when it is not a `sess-` id.
export function beaconCartPairs(cartRows, profiles, windowMs = BEACON_MATCH_MS) {
  const clicks = new Map(); // product id -> [{ at, who }]
  for (const p of profiles || []) {
    const who = p?.session_id || p?._id;
    if (typeof who !== 'string' || !who || idFamily(who) === 'server') continue;
    for (const c of p.recent_clicks || []) {
      if (c?.k !== 'add_to_cart' || c.id == null || !c.at) continue;
      const at = new Date(c.at).getTime();
      if (Number.isNaN(at)) continue;
      const key = String(c.id);
      if (!clicks.has(key)) clicks.set(key, []);
      clicks.get(key).push({ at, who });
    }
  }
  const pairs = [];
  for (const r of cartRows || []) {
    const sid = r?.session_id || r?.sessionId;
    if (idFamily(sid) !== 'server' || r.product_id == null) continue;
    const at = new Date(r.created_at).getTime();
    if (Number.isNaN(at)) continue;
    const near = new Set((clicks.get(String(r.product_id)) || []).filter((c) => Math.abs(c.at - at) <= windowMs).map((c) => c.who));
    if (near.size === 1) pairs.push([[...near][0], sid]);
  }
  return pairs;
}

// Evidence from the store database: orders reported under several ids, and aliases.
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
    const beaconFrom = new Date(now - BEACON_LOOKBACK_MS);
    const profiles = await db.collection('visitor_profiles').find(
      { last_seen: { $gte: beaconFrom }, 'recent_clicks.k': 'add_to_cart' },
      { projection: { session_id: 1, recent_clicks: 1 }, limit: 50000, maxTimeMS: 20000 },
    ).toArray().catch(() => []);
    const serverCarts = profiles.length ? await db.collection('cart').find(
      { created_at: { $gte: beaconFrom }, session_id: { $regex: '^sess_' } },
      { projection: { _id: 0, session_id: 1, product_id: 1, created_at: 1 }, limit: 200000, maxTimeMS: 20000 },
    ).toArray().catch(() => []) : [];
    const beacon = beaconCartPairs(serverCarts, profiles);
    const id = buildIdentity([...orders.map((o) => o.s), ...aliases.map((a) => [a.old_session_id, a.new_session_id]), ...beacon]);
    id.beaconJoined = beacon.length;
    return id;
  })();
  cache.set(key, promise);
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  promise.catch(() => cache.delete(key));
  return promise;
}
