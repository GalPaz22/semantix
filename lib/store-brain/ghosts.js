// Ghost carts: add-to-cart events no shopper made. Crawlers that follow plain
// add-to-cart links (a "quick buy" button without rel="nofollow", for example)
// create a fresh server-side session per product: one priced item, no search,
// no product click, no checkout, around the clock. On Garmin (16.12) they were
// 60% of cart sessions, spread evenly over 284 products, 22% of them at night.
//
// A ghost is a joined shopper id that is still a server id (never met a browser
// id on an order, and no browser clicked add-to-cart on that product at the same
// moment: see beaconCartPairs in identity.js), has exactly one priced product in
// the cart, and shows no search, click or checkout event from two days before the
// window to its end.
import { idFamily } from './identity.js';
import { inWindow, TIME_FIELD } from './layers.js';

const cache = new Map();
const PAD_MS = 2 * 86400000;

export async function ghostCartsFor(db, from, to, id) {
  const key = `${db.databaseName}:${Math.floor(from / 300000)}:${Math.floor(to / 300000)}`;
  if (cache.has(key)) return cache.get(key);
  const promise = (async () => {
    const carts = await db.collection('cart').find({ ...inWindow('cart', from, to) }, { projection: { _id: 0, session_id: 1, sessionId: 1, price: 1, product_id: 1 } }).toArray();
    const per = new Map();
    for (const r of carts) {
      const raw = r.session_id || r.sessionId; if (!raw) continue;
      const k = id.canon(raw);
      const s = per.get(k) || { priced: new Set(), all: new Set() };
      s.all.add(String(r.product_id));
      if (Number(r.price) > 0) s.priced.add(String(r.product_id));
      per.set(k, s);
    }
    const padFrom = new Date(from.getTime() - PAD_MS);
    const active = new Set();
    for (const col of ['queries', 'product_clicks', 'checkout_events']) {
      const ids = await db.collection(col).distinct('session_id', { [TIME_FIELD[col]]: { $gte: padFrom, $lt: to } }).catch(() => []);
      for (const s of ids) active.add(id.canon(s));
    }
    const ghosts = new Set();
    const pricesSent = carts.some((r) => Number(r.price) > 0);
    for (const [k, s] of per) if (idFamily(k) === 'server' && (pricesSent ? s.priced : s.all).size <= 1 && !active.has(k)) ghosts.add(k);
    return { ghosts, cartSessions: per.size };
  })();
  cache.set(key, promise);
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  return promise;
}
