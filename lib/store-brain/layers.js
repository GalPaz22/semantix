// Store brain: one read-only view of every layer of a store's site, built on the
// events Semantix already collects per store database. Each layer function takes
// a Mongo Db and { days } and returns plain JSON. Nothing here returns personal
// data: no e-mail, phone, name, address, IP or user agent ever leaves this file.

import { identityFor, idFamily } from './identity.js';
import { ghostCartsFor } from './ghosts.js';
import { paidOrders, orderAudit } from './order-truth.js';
import { isPlan, watchCategory } from './garmin-models.js';
import { withoutTwins, cartKey, clickKey, cartPrice, cartValue } from '../session-links.js';

const DAY_MS = 86400000;
const TZ = 'Asia/Jerusalem';

// Where each collection keeps a Date we can filter on (BSON types differ: cart and
// checkout keep timestamp as a string, so their Date lives in created_at).
export const TIME_FIELD = {
  queries: 'timestamp',
  product_clicks: 'timestamp',
  cart: 'created_at',
  checkout_events: 'created_at',
  tracking_events: 'created_at',
  concierge_conversations: 'created_at',
  zero_searches: 'last_seen',
  visitor_profiles: 'last_seen',
};

// Newest event time in a collection, read from its time field. Sorting by _id is not
// enough: the plugins write string _ids that are hashes (sx-<sha256>), so _id order is
// random and the "last" row can be weeks old. Dates and ISO strings are checked apart,
// because Mongo orders every Date above every string.
export async function lastEventAt(db, col) {
  const field = TIME_FIELD[col];
  if (!field) return null;
  let best = null;
  for (const type of ['date', 'string']) {
    const rows = await db.collection(col)
      .find({ [field]: { $type: type } }, { projection: { [field]: 1 }, sort: { [field]: -1 }, limit: 1 })
      .toArray().catch(() => []);
    const t = rows[0]?.[field] ? new Date(rows[0][field]) : null;
    if (t && !Number.isNaN(t.getTime()) && (!best || t > best)) best = t;
  }
  return best;
}

export const SESSION = { $ifNull: ['$session_id', '$sessionId'] };
const ORDER_TOTAL = {
  $convert: { input: { $ifNull: ['$order_total', { $ifNull: ['$total_price', { $ifNull: ['$total', '$cart_total'] }] }] }, to: 'double', onError: 0, onNull: 0 },
};
const ORDER_ITEMS = { $ifNull: ['$cart_items', { $ifNull: ['$products', { $ifNull: ['$line_items', []] }] }] };
const FAILED_STATUS = ['failed', 'cancelled', 'canceled', 'refunded', 'pending', 'on-hold', 'checkout-draft'];

export function windowFor(days = 30, now) {
  now = Number.isFinite(now) ? now : Date.now();
  const span = Math.max(1, Math.min(365, Number(days) || 30)) * DAY_MS;
  return { from: new Date(now - span), to: new Date(now), prevFrom: new Date(now - 2 * span), days: span / DAY_MS };
}

export function inWindow(collection, from, to) {
  return { [TIME_FIELD[collection]]: { $gte: from, ...(to ? { $lt: to } : {}) } };
}

export async function hasCollection(db, name) {
  const found = await db.listCollections({ name }, { nameOnly: true }).toArray();
  return found.length > 0;
}

export const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : 0);
export const rate = (a, b) => (b ? round((100 * a) / b) : 0);

// ── Orders: completed checkouts, one per order id, unpaid or failed ones dropped ──
export function paidOrdersPipeline(from, to) {
  return [
    { $match: { event_type: 'checkout_completed', ...inWindow('checkout_events', from, to) } },
    { $match: { is_paid: { $ne: false }, order_status: { $nin: FAILED_STATUS } } },
    { $sort: { created_at: 1 } },
    {
      $group: {
        _id: { $ifNull: ['$order_id', { $toString: '$_id' }] },
        sessions: { $addToSet: SESSION },
        total: { $max: ORDER_TOTAL },
        items: { $first: ORDER_ITEMS },
        at: { $first: '$created_at' },
        source: { $first: { $ifNull: ['$attribution.source_type', null] } },
        utm: { $first: { $ifNull: ['$attribution.utm_source', null] } },
        device: { $first: { $ifNull: ['$attribution.device_type', null] } },
        city: { $first: { $ifNull: ['$buyer_location.billing_city', null] } },
        // Some trackers (Mano Vino) send search_query "direct" for orders with no search.
        searched: { $max: { $cond: [{ $and: [{ $gt: [{ $strLenCP: { $ifNull: ['$search_query', ''] } }, 0] }, { $ne: ['$search_query', 'direct'] }, { $ne: ['$search_source', 'direct'] }] }, true, false] } },
      },
    },
  ];
}

// An order is often reported by both the browser and the server, each with its own
// session id; identity.js joins ids that provably belong to one shopper, and every
// set below holds joined ids, so one shopper is counted once.
const NO_ID = { canon: (x) => x };
const orderSessions = (o, id = NO_ID) => [...new Set((o.sessions || []).filter(Boolean).map(id.canon))];
const buyerSet = (orders, id) => new Set(orders.flatMap((o) => orderSessions(o, id)));
const orderHas = (o, set, id) => orderSessions(o, id).some((s) => set.has(s));

async function sessionsWith(db, collection, from, to, extra = {}, id = NO_ID) {
  const ids = await db.collection(collection).distinct('session_id', { ...inWindow(collection, from, to), ...extra });
  return new Set(ids.filter(Boolean).map(id.canon));
}

// ── Layer: traffic ────────────────────────────────────────────────────────────
// Visitors we saw on the site (any Semantix event), per day, plus where buyers came from.
export async function trafficLayer(db, { days = 30, now } = {}) {
  const { from, to } = windowFor(days, now);
  const branch = (col) => [
    { $match: inWindow(col, from, to) },
    { $project: { _id: 0, s: SESSION, d: { $dateToString: { date: `$${TIME_FIELD[col]}`, format: '%Y-%m-%d', timezone: TZ } } } },
  ];
  const cols = ['product_clicks', 'cart', 'checkout_events'];
  const present = [];
  for (const c of cols) if (await hasCollection(db, c)) present.push(c);
  const pipeline = [
    ...branch('queries'),
    ...present.map((c) => ({ $unionWith: { coll: c, pipeline: branch(c) } })),
    { $match: { s: { $type: 'string' } } },
    { $group: { _id: { d: '$d', s: '$s' } } },
  ];
  const id = await identityFor(db, now);
  const { ghosts } = await ghostCartsFor(db, from, to, id);
  const perDay = new Map();
  for (const { _id } of await db.collection('queries').aggregate(pipeline, { allowDiskUse: true }).toArray()) {
    if (ghosts.has(id.canon(_id.s))) continue;
    const day = perDay.get(_id.d) || { joined: new Set(), browser: new Set(), server: new Set() };
    day.joined.add(id.canon(_id.s));
    (idFamily(_id.s) === 'browser' ? day.browser : day.server).add(_id.s);
    perDay.set(_id.d, day);
  }
  // high: every id we could not join counts as its own shopper (over-counts shoppers
  // seen by both the browser and the server); low: the bigger of the two id systems.
  const daily = [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => ({
    day, sessions: d.joined.size, low: Math.min(d.joined.size, Math.max(d.browser.size, d.server.size)), browser_ids: d.browser.size, server_ids: d.server.size,
  }));
  const totalSessionDays = daily.reduce((sum, r) => sum + r.sessions, 0);
  const totalLow = daily.reduce((sum, r) => sum + r.low, 0);

  const bySource = new Map();
  for (const o of await paidOrders(db, from, to)) {
    const key = `${o.source || 'unknown'}|${o.utm || ''}`;
    const r = bySource.get(key) || { source: o.source || 'unknown', utm_source: o.utm || null, orders: 0, revenue: 0 };
    r.orders++; r.revenue += o.total || 0; bySource.set(key, r);
  }
  const sources = [...bySource.values()].sort((a, b) => b.orders - a.orders).slice(0, 15).map((r) => ({ ...r, revenue: round(r.revenue, 0) }));

  let pages = { tracked: false, note: 'Page views (category, product, home) need the profile beacon (visitor_profiles); this store does not send it yet.' };
  if (await hasCollection(db, 'visitor_profiles')) {
    const [row] = await db.collection('visitor_profiles').aggregate([
      { $match: inWindow('visitor_profiles', from, to) },
      { $project: { pt: { $objectToArray: { $ifNull: ['$page_types', {}] } }, active: { $ifNull: ['$active_ms', 0] } } },
      { $facet: {
        visitors: [{ $count: 'n' }],
        time: [{ $group: { _id: null, ms: { $avg: '$active' } } }],
        types: [{ $unwind: '$pt' }, { $group: { _id: '$pt.k', views: { $sum: '$pt.v' } } }, { $sort: { views: -1 } }],
      } },
    ]).toArray();
    pages = {
      tracked: true,
      profiled_visitors: row?.visitors?.[0]?.n || 0,
      avg_active_minutes: round((row?.time?.[0]?.ms || 0) / 60000),
      views_by_page_type: (row?.types || []).map((t) => ({ page_type: t._id, views: t.views })),
    };
  }

  return {
    layer: 'traffic',
    days: windowFor(days, now).days,
    measured_by: 'distinct shoppers per day on any Semantix event (search, product click, add to cart, checkout), after joining ids that met on an order or have a recorded link',
    visitor_days: totalSessionDays,
    avg_daily_visitors: daily.length ? round(totalSessionDays / daily.length, 0) : 0,
    avg_daily_visitors_range: daily.length ? { low: round(totalLow / daily.length, 0), high: round(totalSessionDays / daily.length, 0) } : null,
    range_note: 'The true count lies in the range: shoppers seen by both the browser and the server under ids with no link between them are counted twice at the high end.',
    daily,
    order_sources: sources,
    pages,
  };
}

// ── Layer: search ─────────────────────────────────────────────────────────────
export async function searchLayer(db, { days = 30, limit = 15, now } = {}) {
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const zeroExpr = { $or: [{ $eq: ['$zero_results', true] }, { $eq: [{ $size: { $ifNull: ['$deliveredProducts', []] } }, 0] }] };
  const [agg] = await db.collection('queries').aggregate([
    { $match: inWindow('queries', from, to) },
    { $project: { q: { $toLower: { $trim: { input: { $ifNull: ['$query', ''] } } } }, s: SESSION, zero: zeroExpr, ms: '$elapsedMs', llm: '$llmUsed' } },
    { $facet: {
      totals: [{ $group: { _id: null, searches: { $sum: 1 }, zero: { $sum: { $cond: ['$zero', 1, 0] } }, ms: { $avg: '$ms' }, llm: { $sum: { $cond: ['$llm', 1, 0] } }, sessions: { $addToSet: '$s' } } },
        { $project: { searches: 1, zero: 1, ms: 1, llm: 1, searchers: { $size: '$sessions' } } }],
      top: [{ $group: { _id: '$q', n: { $sum: 1 }, zero: { $sum: { $cond: ['$zero', 1, 0] } } } }, { $sort: { n: -1 } }, { $limit: limit }],
      zero: [{ $match: { zero: true } }, { $group: { _id: '$q', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: limit }],
    } },
  ], { allowDiskUse: true }).toArray();
  const t = agg?.totals?.[0] || { searches: 0, zero: 0, ms: 0, llm: 0, searchers: 0 };

  const searchers = await sessionsWith(db, 'queries', from, to, {}, id);
  const [clickers, carters] = await Promise.all([
    sessionsWith(db, 'product_clicks', from, to, {}, id),
    sessionsWith(db, 'cart', from, to, {}, id),
  ]);
  const orders = await paidOrders(db, from, to);
  const buyers = buyerSet(orders, id);
  const count = (set) => [...searchers].filter((s) => set.has(s)).length;

  return {
    layer: 'search',
    days: windowFor(days, now).days,
    searches: t.searches,
    searchers: t.searchers,
    zero_result_searches: t.zero,
    zero_result_rate_pct: rate(t.zero, t.searches),
    avg_response_ms: round(t.ms || 0, 0),
    llm_share_pct: rate(t.llm, t.searches),
    searchers_who_clicked_pct: rate(count(clickers), searchers.size),
    searchers_who_added_to_cart_pct: rate(count(carters), searchers.size),
    searchers_who_ordered_pct: rate(count(buyers), searchers.size),
    top_queries: (agg?.top || []).map((r) => ({ query: r._id, searches: r.n, zero_results: r.zero })),
    top_zero_result_queries: (agg?.zero || []).map((r) => ({ query: r._id, searches: r.n })),
  };
}

// ── Layer: concierge (chatbot) ────────────────────────────────────────────────
export async function conciergeLayer(db, { days = 30, limit = 10, now } = {}) {
  if (!(await hasCollection(db, 'concierge_conversations'))) return { layer: 'concierge', available: false, note: 'This store has no concierge.' };
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const [agg] = await db.collection('concierge_conversations').aggregate([
    { $match: inWindow('concierge_conversations', from, to) },
    { $facet: {
      totals: [{ $group: { _id: null, conversations: { $sum: 1 }, turns: { $sum: { $ifNull: ['$turns', 0] } }, cost: { $sum: { $ifNull: ['$estimated_cost_usd', 0] } },
        replied: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$turns', 0] }, 1] }, 1, 0] } }, sessions: { $addToSet: '$session_id' } } }],
      openers: [{ $group: { _id: { $toLower: { $ifNull: ['$query', ''] } }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: limit }],
      reasons: [{ $group: { _id: { $ifNull: ['$reason', 'search'] }, n: { $sum: 1 } } }, { $sort: { n: -1 } }],
    } },
  ]).toArray();
  const t = agg?.totals?.[0] || { conversations: 0, turns: 0, cost: 0, replied: 0, sessions: [] };
  const chatSessions = new Set((t.sessions || []).filter(Boolean).map(id.canon));
  const carters = await sessionsWith(db, 'cart', from, to, {}, id);
  const orders = await paidOrders(db, from, to);
  const chatOrders = orders.filter((o) => orderHas(o, chatSessions, id));
  return {
    layer: 'concierge',
    available: true,
    days: windowFor(days, now).days,
    conversations: t.conversations,
    shoppers: chatSessions.size,
    shoppers_who_replied_pct: rate(t.replied, t.conversations),
    avg_turns: t.conversations ? round(t.turns / t.conversations) : 0,
    model_cost_usd: round(t.cost, 2),
    shoppers_who_added_to_cart_pct: rate([...chatSessions].filter((s) => carters.has(s)).length, chatSessions.size),
    orders_from_chat_shoppers: chatOrders.length,
    revenue_from_chat_shoppers: round(chatOrders.reduce((s, o) => s + (o.total || 0), 0), 0),
    attribution_note: 'Orders by shoppers who opened the concierge in the same period; not proof the chat caused them.',
    top_openers: (agg?.openers || []).map((r) => ({ opener: r._id, conversations: r.n })),
    open_reasons: (agg?.reasons || []).map((r) => ({ reason: r._id, conversations: r.n })),
  };
}

// ── Layer: cart ───────────────────────────────────────────────────────────────
export async function cartLayer(db, { days = 30, limit = 15, now } = {}) {
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const allRows = await db.collection('cart').aggregate([
    { $match: { ...inWindow('cart', from, to), event_type: { $in: ['add_to_cart', null] } } },
    { $project: { s: SESSION, session_id: SESSION, created_at: 1, pid: { $toString: '$product_id' }, name: '$product_name', value: { $multiply: [{ $convert: { input: '$price', to: 'double', onError: 0, onNull: 0 } }, { $convert: { input: { $ifNull: ['$quantity', 1] }, to: 'double', onError: 1, onNull: 1 } }] }, searched: { $gt: [{ $strLenCP: { $ifNull: ['$search_query', ''] } }, 0] } } },
  ], { allowDiskUse: true }).toArray();
  const orders = await paidOrders(db, from, to);
  // One add reported by both Garmin plugins is one add.
  const rows = withoutTwins(allRows, db.databaseName, id.canon, (r) => r.pid, cartValue);
  const buyers = buyerSet(orders, id);
  const initiated = await sessionsWith(db, 'checkout_events', from, to, { event_type: 'checkout_initiated' }, id).catch(() => new Set());

  const { ghosts } = await ghostCartsFor(db, from, to, id);
  const sessions = new Map();
  const products = new Map();
  let ghostAdds = 0; let ghostValue = 0;
  for (const r of rows) {
    if (!r.s) continue;
    r.s = id.canon(r.s);
    if (ghosts.has(r.s)) { ghostAdds++; ghostValue += r.value || 0; continue; }
    const s = sessions.get(r.s) || { value: 0, items: [] };
    s.value += r.value || 0; s.items.push(r);
    sessions.set(r.s, s);
  }
  const pricesSent = rows.some((r) => r.value > 0);
  let abandonedValue = 0;
  let abandoned = 0;
  for (const [sid, s] of sessions) {
    const bought = buyers.has(sid);
    if (!bought) { abandoned++; abandonedValue += s.value; }
    for (const r of s.items) {
      if (pricesSent && !(r.value > 0)) continue; // added at price 0: a gift that rides along, not a choice
      const p = products.get(r.pid) || { product_id: r.pid, product_name: r.name, adds: 0, abandoned_adds: 0 };
      p.adds++; if (!bought) p.abandoned_adds++;
      products.set(r.pid, p);
    }
  }
  const top = [...products.values()].sort((a, b) => b.adds - a.adds);
  return {
    layer: 'cart',
    days: windowFor(days, now).days,
    add_to_cart_events: rows.length - ghostAdds,
    from_search_pct: rate(rows.filter((r) => r.searched).length, rows.length - ghostAdds),
    cart_sessions: sessions.size,
    reached_checkout_pct: rate([...sessions.keys()].filter((s) => initiated.has(s)).length, sessions.size),
    ordered_pct: rate([...sessions.keys()].filter((s) => buyers.has(s)).length, sessions.size),
    abandoned_carts: abandoned,
    abandoned_value: pricesSent ? round(abandonedValue, 0) : null,
    prices_sent: pricesSent,
    ghost_carts: { sessions: ghosts.size, adds: ghostAdds, value: round(ghostValue, 0), pct_of_cart_sessions: rate(ghosts.size, ghosts.size + sessions.size) },
    note: 'Abandoned = a session added to cart and has no paid order in the period. Ghost carts (one product, server-side id, no search, click or checkout: crawlers following add-to-cart links) are left out and counted in ghost_carts. Items added at price 0 (gifts) are left out of the product lists.',
    top_added: top.slice(0, limit),
    top_abandoned: [...top].sort((a, b) => b.abandoned_adds - a.abandoned_adds).slice(0, limit),
  };
}

// ── Layer: orders ─────────────────────────────────────────────────────────────
export async function ordersLayer(db, { days = 30, limit = 15, now } = {}) {
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const orders = await paidOrders(db, from, to);
  const searchers = await sessionsWith(db, 'queries', from, to, {}, id);
  const chatters = (await hasCollection(db, 'concierge_conversations')) ? await sessionsWith(db, 'concierge_conversations', from, to, {}, id) : new Set();
  const revenue = orders.reduce((s, o) => s + (o.total || 0), 0);
  const byDay = new Map();
  const items = new Map();
  const devices = new Map();
  for (const o of orders) {
    const d = new Date(o.at).toLocaleDateString('en-CA', { timeZone: TZ });
    const day = byDay.get(d) || { day: d, orders: 0, revenue: 0 };
    day.orders++; day.revenue += o.total || 0; byDay.set(d, day);
    if (o.device) devices.set(o.device, (devices.get(o.device) || 0) + 1);
    for (const it of Array.isArray(o.items) ? o.items : []) {
      const id = String(it.product_id ?? it.id ?? it.name ?? '');
      const name = it.product_name || it.name || null;
      // Colours of one model are separate product ids with the same name: one line in the list.
      const key = name ? name.replace(/\s+/g, ' ').trim() : id;
      const p = items.get(key) || { product_id: id, product_name: name, quantity: 0, revenue: 0, orders: 0 };
      const q = Number(it.quantity) || 1;
      p.quantity += q; p.orders++; p.revenue += (Number(it.price) || 0) * q;
      items.set(key, p);
    }
  }
  const searchOrders = orders.filter((o) => o.searched || orderHas(o, searchers, id));
  const chatOrders = orders.filter((o) => orderHas(o, chatters, id));
  return {
    layer: 'orders',
    days: windowFor(days, now).days,
    paid_orders: orders.length,
    revenue: round(revenue, 0),
    avg_order_value: orders.length ? round(revenue / orders.length, 0) : 0,
    orders_with_session_pct: rate(orders.filter((o) => orderSessions(o).length).length, orders.length),
    orders_after_search: searchOrders.length,
    revenue_after_search: round(searchOrders.reduce((s, o) => s + (o.total || 0), 0), 0),
    orders_after_concierge: chatOrders.length,
    by_device: [...devices].map(([device, n]) => ({ device, orders: n })),
    daily: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => ({ ...d, revenue: round(d.revenue, 0) })),
    top_products: [...items.values()].sort((a, b) => b.revenue - a.revenue).slice(0, limit).map((p) => ({ ...p, revenue: round(p.revenue, 0) })),
    note: 'Paid orders only, one per order id. "After search" = the order or its session had a Semantix search in the period.',
  };
}

// ── Layer: categories ─────────────────────────────────────────────────────────
// Clicks, adds to cart and purchases rolled up to the product's store category.
const PROMO_CATEGORY = /black\s*friday|cyber|sale|outlet|clearance|new arrivals?|best\s*sellers?|uncategori[sz]ed|מבצע|סייל|הנחה|חדש|אאוטלט|עודפים|חיסול|מתנות לחג|כל המוצרים|ללא קטגוריה|מחיר מיוחד|הכי נמכר|רבי.?מכר|נמכרים ביותר|מוצר שני|1\+1|^(ינואר|פברואר|מרץ|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר)(\s|$)/i;
export function categoryOf(p) {
  const name = (c) => (typeof c === 'string' ? c : c?.name);
  // The store's own categories (what its category pages are) first, then ours.
  const list = [p?.categories, p?.Category, p?.category].flat().map(name).filter((c) => typeof c === 'string' && c.trim());
  // Promotion and catch-all categories (Black Friday, sale, new) say nothing about the product.
  return list.find((c) => !PROMO_CATEGORY.test(c)) || list[0] || 'ללא קטגוריה';
}

export async function productIndex(db, ids, names = new Map()) {
  const strings = [...new Set(ids.filter(Boolean).map(String))];
  const nums = strings.map(Number).filter(Number.isFinite);
  const docs = await db.collection('products').find(
    { $or: [{ id: { $in: nums } }, { id: { $in: strings } }, { slug: { $in: strings } }] },
    { projection: { id: 1, slug: 1, name: 1, url: 1, category: 1, categories: 1, Category: 1 } },
  ).toArray();
  const map = new Map();
  for (const d of docs) { map.set(String(d.id), d); if (d.slug) map.set(String(d.slug), d); }
  // Some stores report a product by the slug in its URL (Garmin: "instinct-2").
  const slugs = strings.filter((x) => !map.has(x) && !/^\d+$/.test(x) && /^[\w%.-]{2,120}$/.test(x)).slice(0, 300);
  if (slugs.length) {
    const escape = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`/(${slugs.map(escape).join('|')})/?$`);
    const bySlug = await db.collection('products').find({ url: { $regex: re } }, { projection: { id: 1, url: 1, category: 1, categories: 1, Category: 1 } }).toArray();
    for (const d of bySlug) { const m = String(d.url).match(re); if (m) map.set(m[1], d); }
  }
  // Last resort: the product name the event carried.
  const byName = strings.filter((x) => !map.has(x) && names.get(x)).slice(0, 500);
  if (byName.length) {
    const docs2 = await db.collection('products').find({ name: { $in: byName.map((x) => names.get(x)) } }, { projection: { name: 1, category: 1, categories: 1, Category: 1 } }).toArray();
    const byTitle = new Map(docs2.map((d) => [d.name, d]));
    for (const x of byName) if (byTitle.has(names.get(x))) map.set(x, byTitle.get(names.get(x)));
  }
  return map;
}

export async function categoriesLayer(db, { days = 30, limit = 20, now } = {}) {
  const { from, to } = windowFor(days, now);
  const byProduct = (col, extra = {}) => db.collection(col).aggregate([
    { $match: { ...inWindow(col, from, to), ...extra } },
    { $group: { _id: { $toString: '$product_id' }, n: { $sum: 1 }, name: { $first: '$product_name' } } },
    { $sort: { n: -1 } }, { $limit: 3000 },
  ], { allowDiskUse: true }).toArray();
  const [clicks, carts, orders] = await Promise.all([
    byProduct('product_clicks'),
    byProduct('cart'),
    paidOrders(db, from, to).then((list) => {
      const sold = new Map();
      for (const it of list.flatMap((o) => (Array.isArray(o.items) ? o.items : []))) {
        const key = String(it.product_id ?? it.id ?? '');
        const r = sold.get(key) || { _id: key, name: it.product_name || null, n: 0, revenue: 0 };
        const q = Number(it.quantity) || 1;
        r.n += q; r.revenue += (Number(it.price) || 0) * q; sold.set(key, r);
      }
      return [...sold.values()];
    }),
  ]);
  const all = [...clicks, ...carts, ...orders];
  const index = await productIndex(db, all.map((r) => r._id), new Map(all.filter((r) => r.name).map((r) => [r._id, r.name])));
  const cats = new Map();
  const add = (rows, key) => {
    for (const r of rows) {
      const cat = index.has(r._id) ? categoryOf(index.get(r._id)) : 'מוצר לא מזוהה';
      const c = cats.get(cat) || { category: cat, clicks: 0, adds_to_cart: 0, units_sold: 0, revenue: 0 };
      c[key] += r.n; if (key === 'units_sold') c.revenue += r.revenue || 0;
      cats.set(cat, c);
    }
  };
  add(clicks, 'clicks'); add(carts, 'adds_to_cart'); add(orders, 'units_sold');
  // Garmin sells most watches inside NeuroBrave plans: without this a series looks unsold next to its clicks.
  if (db.databaseName === 'garmin') for (const r of orders) if (isPlan(r.name)) { const c = cats.get(watchCategory(r.name)); if (c) c.units_in_plans = (c.units_in_plans || 0) + r.n; }
  // Adds straight from a list have no click, so a rate above 100% (or with no clicks) means nothing.
  const list = [...cats.values()].map((c) => ({ ...c, revenue: round(c.revenue, 0), click_to_cart_pct: c.clicks && c.adds_to_cart <= c.clicks ? rate(c.adds_to_cart, c.clicks) : null }))
    .sort((a, b) => (b.revenue - a.revenue) || (b.clicks - a.clicks));
  return {
    layer: 'categories',
    days: windowFor(days, now).days,
    categories: list.slice(0, limit),
    note: 'Rolled up from product events to each product\'s first store category. Category page views need the profile beacon (see traffic.pages). click_to_cart_pct is null where products are added straight from lists. units_in_plans (Garmin) = watches of that series sold inside NeuroBrave plans, on top of units_sold.',
  };
}

// ── Layer: catalog ────────────────────────────────────────────────────────────
export async function catalogLayer(db) {
  const products = db.collection('products');
  const [total, inStock, onSale, noEmbedding, noCategory, module] = await Promise.all([
    products.estimatedDocumentCount(),
    products.countDocuments({ $or: [{ stockStatus: 'instock' }, { stock_status: 'instock' }] }),
    products.countDocuments({ onSale: true }),
    products.countDocuments({ $or: [{ embedding: null }, { embedding: { $exists: false } }] }),
    products.countDocuments({ $and: [{ $or: [{ category: { $size: 0 } }, { category: { $exists: false } }] }, { $or: [{ categories: { $size: 0 } }, { categories: { $exists: false } }] }] }),
    // A store served by a published Semantix module searches the module's own cards and
    // vectors, not products.embedding, so that field being empty says nothing about search.
    db.collection('semantix_module').findOne({ kind: 'head' }, { projection: { slug: 1, revision: 1, products: 1, publishedAt: 1 } }).catch(() => null),
  ]);
  return {
    layer: 'catalog',
    products: total,
    in_stock: inStock,
    in_stock_pct: rate(inStock, total),
    on_sale: onSale,
    missing_embedding: module ? null : noEmbedding,
    without_category: noCategory,
    ...(module ? {
      search_module: { slug: module.slug, revision: module.revision, products: module.products, published_at: module.publishedAt || null },
      legacy_missing_embedding: noEmbedding,
      embedding_note: 'Search runs on the published Semantix module, which keeps its own product cards and vectors; products.embedding is only used by the old search.',
    } : {}),
  };
}

// ── One shopper's journey (by opaque session id) ──────────────────────────────
export async function sessionJourney(db, { session_id } = {}) {
  if (!session_id || typeof session_id !== 'string') throw new Error('session_id is required');
  const id = await identityFor(db);
  const ids = id.members ? id.members(session_id) : [session_id];
  const bySession = { $or: [{ session_id: { $in: ids } }, { sessionId: { $in: ids } }] };
  const take = (col, projection) => db.collection(col).find(bySession, { projection, sort: { _id: 1 }, limit: 200 }).toArray().catch(() => []);
  const [searches, allClicks, allCarts, checkouts, chats, profiles] = await Promise.all([
    take('queries', { query: 1, timestamp: 1, deliveredIds: { $slice: 5 }, zero_results: 1 }),
    take('product_clicks', { session_id: 1, product_id: 1, product_name: 1, search_query: 1, source: 1, timestamp: 1 }),
    take('cart', { session_id: 1, product_id: 1, product_name: 1, price: 1, quantity: 1, search_query: 1, created_at: 1 }),
    take('checkout_events', { event_type: 1, order_id: 1, order_total: 1, total_price: 1, is_paid: 1, order_status: 1, created_at: 1, 'attribution.source_type': 1, 'attribution.utm_source': 1 }),
    take('concierge_conversations', { query: 1, created_at: 1, turns: 1, 'transcript.message': 1, 'transcript.reply': 1, 'transcript.at': 1, 'transcript.products.name': 1 }),
    // Page views from the browsing beacon (one profile per id: the last 40 pages and 20 visits).
    db.collection('visitor_profiles').find({ _id: { $in: ids } }, { projection: { trail: 1, visits_log: 1 } }).toArray().catch(() => []),
  ]);
  const clicks = withoutTwins(allClicks, db.databaseName, id.canon, clickKey);
  const carts = withoutTwins(allCarts, db.databaseName, id.canon, cartKey, cartPrice);
  const events = [
    ...searches.map((r) => ({ at: r.timestamp, type: 'search', query: r.query, zero_results: !!r.zero_results })),
    ...clicks.map((r) => ({ at: r.timestamp, type: 'product_click', product: r.product_name || r.product_id, from_search: r.search_query || null, source: r.source || null })),
    ...carts.map((r) => ({ at: r.created_at, type: 'add_to_cart', product: r.product_name || r.product_id, price: r.price, quantity: r.quantity })),
    ...checkouts.map((r) => ({ at: r.created_at, type: r.event_type, order_id: r.order_id || null, total: r.order_total ?? r.total_price ?? null, paid: r.is_paid ?? null, status: r.order_status || null, source: r.attribution?.source_type || null })),
    ...chats.flatMap((c) => (c.transcript || []).map((t) => ({ at: t.at || c.created_at, type: 'concierge', shopper: (t.message || c.query || '').slice(0, 300), reply: (t.reply || '').slice(0, 400), products: (t.products || []).map((p) => p?.name).filter(Boolean).slice(0, 5) }))),
    ...profiles.flatMap((p) => (p.visits_log || []).map((v) => ({ at: v.at, type: 'visit', source: v.src || v.ref || '(direct)', campaign: v.campaign || null, landing: v.landing || null, device: v.device || null }))),
    ...profiles.flatMap((p) => (p.trail || []).map((t) => ({ at: t.at, type: 'page_view', page_type: t.t || null, path: t.p || null, name: t.n || null, seconds: t.ms ? Math.round(t.ms / 1000) : 0, scroll_pct: t.s ?? null }))),
  ].filter((e) => e.at).sort((a, b) => new Date(a.at) - new Date(b.at));
  return { session_id, joined_ids: ids.length, events: events.slice(0, 300), note: 'All ids joined to this shopper are included. Page views (page_view, visit) cover only the last 40 pages and 20 visits of each id, from stores that send the browsing beacon. No personal details.' };
}

// ── Snapshot: every layer, this period against the one before ─────────────────
export async function storeSnapshot(db, { days = 7, now = Date.now() } = {}) {
  const span = windowFor(days, now).days;
  const prev = now - span * DAY_MS;
  const [traffic, search, concierge, cart, orders, catalog, prevSearch, prevOrders, prevCart, health] = await Promise.all([
    trafficLayer(db, { days: span, now }), searchLayer(db, { days: span, now, limit: 5 }), conciergeLayer(db, { days: span, now, limit: 5 }),
    cartLayer(db, { days: span, now, limit: 5 }), ordersLayer(db, { days: span, now, limit: 5 }), catalogLayer(db),
    searchLayer(db, { days: span, now: prev, limit: 1 }), ordersLayer(db, { days: span, now: prev, limit: 1 }), cartLayer(db, { days: span, now: prev, limit: 1 }),
    dataHealthLayer(db, { days: span, now }),
  ]);
  const delta = (a, b) => (b ? round((100 * (a - b)) / b) : null);
  // New vs returning (customers.js imports this file, so it is loaded on use).
  const customers = await import('./customers.js').then((m) => m.customerSplit(db, { days: span, now })).catch(() => null);
  return {
    days: span,
    generated_at: new Date().toISOString(),
    kpis: {
      avg_daily_visitors: traffic.avg_daily_visitors,
      avg_daily_visitors_range: traffic.avg_daily_visitors_range,
      searches: { value: search.searches, change_pct: delta(search.searches, prevSearch.searches) },
      zero_result_rate_pct: { value: search.zero_result_rate_pct, previous: prevSearch.zero_result_rate_pct },
      searchers_who_ordered_pct: { value: search.searchers_who_ordered_pct, previous: prevSearch.searchers_who_ordered_pct },
      concierge_conversations: concierge.available ? concierge.conversations : null,
      cart_sessions: { value: cart.cart_sessions, change_pct: delta(cart.cart_sessions, prevCart.cart_sessions) },
      abandoned_value: cart.abandoned_value,
      paid_orders: { value: orders.paid_orders, change_pct: delta(orders.paid_orders, prevOrders.paid_orders) },
      revenue: { value: orders.revenue, change_pct: delta(orders.revenue, prevOrders.revenue) },
      avg_order_value: orders.avg_order_value,
      customers,
    },
    data_health: { score: health.score, grade: health.grade, checks: health.checks.map(({ key, title, status, value, detail, fix }) => ({ key, title, status, value, detail, fix })) },
    layers: { traffic, search, concierge, cart, orders, catalog },
  };
}

// ── Data health: how far each number can be trusted ───────────────────────────
// Every check says what it measured, its status (ok / warn / bad / missing) and
// what fixes it. The score weighs only what the store can be held to.
const STATUS_WEIGHT = { ok: 1, warn: 0.5, bad: 0 };

function check(key, title, status, value, detail, fix) {
  return { key, title, status, value, detail, fix: status === 'ok' ? null : fix };
}

export async function dataHealthLayer(db, { days = 7, now } = {}) {
  const { from, to } = windowFor(days, now);
  const nowMs = Number.isFinite(now) ? now : Date.now();
  const checks = [];

  // 1. Orders reported under ids that let us join them to the shopper's journey.
  const audit = await orderAudit(db, from, to);
  // Where the store reports payment statuses, only its paid orders are checked (the source may come from the status report).
  const orders = audit
    ? (await paidOrders(db, from, to)).map((o) => ({ _id: o._id, s: o.sessions || [], attr: o.source || o.utm ? 1 : 0 }))
    : await db.collection('checkout_events').aggregate([
      { $match: { event_type: 'checkout_completed', ...inWindow('checkout_events', from, to) } },
      { $group: { _id: { $ifNull: ['$order_id', { $toString: '$_id' }] }, s: { $addToSet: SESSION }, attr: { $max: { $cond: [{ $ifNull: ['$attribution.source_type', false] }, 1, 0] } } } },
    ], { allowDiskUse: true }).toArray().catch(() => []);
  const id = await identityFor(db, now);
  const journeys = new Set();
  for (const col of ['queries', 'product_clicks', 'cart']) for (const sid of await sessionsWith(db, col, from, to, {}, id)) journeys.add(sid);
  const linked = orders.filter((o) => o.s.some((sid) => sid && journeys.has(id.canon(sid)))).length;
  const both = orders.filter((o) => { const f = new Set(o.s.filter(Boolean).map(idFamily)); return f.has('browser') && f.has('server'); }).length;
  const noSession = orders.filter((o) => !o.s.some(Boolean)).length;
  const linkPct = rate(linked, orders.length);
  checks.push(orders.length
    ? check('orders_linked', 'הזמנות שמקושרות למסע הגלישה', linkPct >= 85 ? 'ok' : linkPct >= 60 ? 'warn' : 'bad', `${linkPct}%`,
      `${linked} מתוך ${orders.length} הזמנות שייכות לקונה שראינו גם בחיפוש, בקליק או בעגלה, ולכן אפשר לדעת מה הוביל אליהן.${both ? ` ${both} דווחו גם מהדפדפן וגם מהשרת וחוברו לקונה אחד.` : ''}${noSession ? ` ${noSession} בלי מזהה בכלל.` : ''}`,
      'לשמור את מזהה המבקר מה-cookie על ההזמנה עצמה בקופה (meta בהזמנה ב-Woo, cart attribute ב-Shopify).')
    : check('orders_linked', 'מעקב הזמנות', 'bad', 'לא נאסף', 'לא הגיעו הזמנות בתקופה, אז אי אפשר למדוד הכנסה או המרה.', 'להתקין את מעקב הרכישות (עמוד תודה / פיקסל) או לחבר את ה-API של החנות.'));

  // 2. Orders against the store's own payment statuses, or (without them) against the order numbers it used.
  const numeric = orders.map((o) => Number(o._id)).filter((n) => Number.isInteger(n) && n > 0).sort((x, y) => x - y);
  const lo = numeric[Math.floor(numeric.length * 0.02)];
  const hi = numeric[Math.max(0, Math.ceil(numeric.length * 0.98) - 1)];
  const inCore = numeric.filter((n) => n >= lo && n <= hi).length;
  const span = numeric.length ? hi - lo + 1 : 0;
  if (audit) {
    const cov = rate(audit.paid, audit.paid + audit.missing);
    checks.push(check('orders_coverage', 'הזמנות מאומתות מול סטטוס התשלום בחנות', cov >= 97 ? 'ok' : cov >= 85 ? 'warn' : 'bad', `${cov}%`,
      `${num(audit.paid)} הזמנות ששולמו נספרות.${audit.missing ? ` ${num(audit.missing)} הזמנות ששולמו לפי החנות לא הגיעו למעקב.` : ' לא חסרה אף הזמנה ששולמה.'} לא נספרות: ${num(audit.unpaid)} שהתשלום בהן נכשל, בוטל או לא הושלם${audit.reopened ? `, ו-${num(audit.reopened)} הזמנות ישנות שהלקוח פתח מחדש את דף התודה שלהן` : ''}.`,
      'לבדוק שדיווח ההזמנות של התוסף רץ.'));
  } else if (numeric.length > 20 && span / inCore <= 15) {
    const cov = rate(inCore, span);
    checks.push(check('orders_coverage', 'כיסוי הזמנות מול החנות (הערכה)', cov >= 85 ? 'ok' : 'warn', `לפחות ${cov}%`,
      `ראינו ${inCore} הזמנות בטווח מספרי ההזמנה \u2066${lo}–${hi}\u2069 (${span} מספרים). חלק מהמספרים הם טיוטות, הזמנות שנכשלו או פוסטים אחרים, אז הכיסוי האמיתי גבוה מזה. רק חיבור ל-API של החנות יגיד בדיוק.`,
      'למשוך הזמנות ישירות מהפלטפורמה (Woo REST / Shopify webhooks) ולהשתמש בפיקסל רק לקישור למבקר.'));
  } else {
    checks.push(check('orders_coverage', 'כיסוי הזמנות מול החנות', 'missing', 'לא ניתן להעריך', numeric.length > 20 ? 'מספרי ההזמנה בחנות הזו לא רצים ברצף, אז אי אפשר להעריך מהם כמה הזמנות פספסנו.' : 'אין מספיק הזמנות כדי להעריך כיסוי.', 'לחבר את ה-API של הפלטפורמה כדי להשוות להזמנות האמיתיות.'));
  }

  // 3. Shoppers seen under two id systems that never meet.
  const traffic = await trafficLayer(db, { days, now });
  const r = traffic.avg_daily_visitors_range;
  const spread = r && r.high ? round((100 * (r.high - r.low)) / r.high) : 0;
  checks.push(check('identity', 'מבקר אחד, מזהה אחד', !r ? 'missing' : spread <= 10 ? 'ok' : spread <= 30 ? 'warn' : 'bad', r ? `\u2066${num(r.low)}–${num(r.high)}\u2069 ביום` : null,
    r ? `מספר המבקרים ביום הוא טווח: הדפדפן והשרת מייצרים מזהים שונים לאותו אדם, ומחברים אותם רק כשהם נפגשים על הזמנה או כשנרשם קישור ביניהם. פער של ${spread}% בין הקצוות.` : 'אין אירועים בתקופה.',
    'שהשרת יקרא את מזהה הדפדפן מה-cookie במקום לייצר מזהה משלו.'));

  // 4. Order source (campaign / channel) on orders.
  const attrPct = rate(orders.filter((o) => o.attr).length, orders.length);
  checks.push(check('attribution', 'מקור ההזמנה (ערוץ / קמפיין)', !orders.length || attrPct === 0 ? 'missing' : attrPct >= 80 ? 'ok' : 'warn', attrPct === 0 ? 'לא נאסף' : `${attrPct}%`,
    `${attrPct}% מההזמנות הגיעו עם מקור (גוגל, ישיר, קמפיין).`, 'לשלוח את נתוני ה-Order Attribution של החנות עם כל הזמנה.'));

  // 5. Page views.
  const pages = traffic.pages?.tracked;
  checks.push(check('pageviews', 'צפיות בדפים (קטגוריה, מוצר, בית)', pages ? 'ok' : 'missing', pages ? `${num(traffic.pages.profiled_visitors)} מבקרים` : 'לא נאסף',
    pages ? 'ביקון העמודים פעיל.' : 'בלי צפיות בדפים אין תנועה אמיתית לדפי קטגוריה, ומבקר שרק גלש לא נספר.', 'להפעיל את ביקון העמודים בתוסף או ב-app של החנות.'));

  // 6. Products in events that we can find in the catalog.
  const ids = await db.collection('product_clicks').aggregate([
    { $match: inWindow('product_clicks', from, to) },
    { $group: { _id: { $toString: '$product_id' }, n: { $sum: 1 }, name: { $first: '$product_name' } } }, { $sort: { n: -1 } }, { $limit: 1500 },
  ]).toArray().catch(() => []);
  const index = ids.length ? await productIndex(db, ids.map((x) => x._id), new Map(ids.filter((x) => x.name).map((x) => [x._id, x.name]))) : new Map();
  const totalClicks = ids.reduce((sum, x) => sum + x.n, 0);
  const known = ids.filter((x) => index.has(x._id)).reduce((sum, x) => sum + x.n, 0);
  const knownPct = rate(known, totalClicks);
  checks.push(check('products', 'מוצרים מזוהים באירועים', !totalClicks ? 'missing' : knownPct >= 95 ? 'ok' : knownPct >= 80 ? 'warn' : 'bad', `${knownPct}%`,
    `${knownPct}% מהקליקים מתייחסים למוצר שקיים בקטלוג (לפי מזהה, slug או שם).`, 'לשלוח בכל אירוע את מזהה המוצר והווריאציה של הפלטפורמה.'));

  // 7. Duplicate events.
  const [dup] = await db.collection('product_clicks').aggregate([
    { $match: { ...inWindow('product_clicks', from, to), event_id: { $type: 'string' } } },
    { $group: { _id: '$event_id', n: { $sum: 1 } } },
    { $group: { _id: null, events: { $sum: '$n' }, distinct: { $sum: 1 } } },
  ]).toArray().catch(() => []);
  if (dup?.events) {
    const dupPct = rate(dup.events - dup.distinct, dup.events);
    checks.push(check('duplicates', 'אירועים כפולים', dupPct <= 1 ? 'ok' : dupPct <= 5 ? 'warn' : 'bad', `${dupPct}%`,
      `${num(dup.events - dup.distinct)} קליקים נשמרו יותר מפעם אחת (אותו event_id).`, 'לשמור אירועים לפי event_id (upsert) במקום להוסיף כל שליחה.'));
  }

  // 7b. Ghost carts: add-to-cart events no shopper made (crawlers on add-to-cart links).
  const ghostInfo = await ghostCartsFor(db, from, to, id).catch(() => null);
  if (ghostInfo?.cartSessions) {
    const gPct = rate(ghostInfo.ghosts.size, ghostInfo.cartSessions);
    checks.push(check('ghost_carts', 'עגלות רפאים (בוטים)', gPct <= 10 ? 'ok' : gPct <= 30 ? 'warn' : 'bad', `${gPct}%`,
      `${num(ghostInfo.ghosts.size)} מתוך ${num(ghostInfo.cartSessions)} סשני עגלה הם מוצר אחד בלי חיפוש, קליק או קופה, כמו זחלן שעוקב אחרי קישור add-to-cart. הם לא נספרים בנטישה, במסע ובתנועה.`,
      'להוסיף rel="nofollow" לכל קישור add-to-cart (למשל כפתור "קנייה מהירה"), ולחסום ?add-to-cart= ב-robots.txt.'));
  }

  // 8. Freshness: when each source last reported.
  const sources = [['queries', 'חיפוש'], ['product_clicks', 'קליקים'], ['cart', 'עגלה'], ['checkout_events', 'קופה והזמנות'], ['concierge_conversations', "צ'אטבוט"]];
  const OPTIONAL = new Set(['concierge_conversations']);
  const stale = [];
  let coreStale = false;
  const fresh = {};
  for (const [col, label] of sources) {
    const at = await lastEventAt(db, col);
    if (!at) continue;
    const hours = round((nowMs - new Date(at).getTime()) / 3600000);
    fresh[col] = { last_event: new Date(at).toISOString(), hours_ago: hours };
    if (hours > 24) { stale.push(`${label} (${hours} שעות)`); if (!OPTIONAL.has(col)) coreStale = true; }
  }
  checks.push(check('freshness', 'עדכניות המקורות', coreStale ? 'bad' : stale.length ? 'warn' : 'ok', stale.length ? `${stale.length} מקורות שקטים` : 'כולם עדכניים',
    stale.length ? `לא הגיעו אירועים ביממה האחרונה: ${stale.join(', ')}.` : 'כל המקורות דיווחו ביממה האחרונה.', 'לבדוק שהתוסף או הסקריפט עדיין טעונים באתר.'));

  const scored = checks.filter((c) => c.status in STATUS_WEIGHT);
  const score = scored.length ? Math.round((100 * scored.reduce((sum, c) => sum + STATUS_WEIGHT[c.status], 0)) / scored.length) : null;
  return {
    layer: 'data_health',
    days: windowFor(days, now).days,
    score,
    grade: score == null ? null : score >= 85 ? 'אמין' : score >= 60 ? 'אמין חלקית' : 'לא אמין',
    checks,
    freshness: fresh,
    note: 'Use this before quoting numbers: a warn or bad check means the related figures are estimates.',
  };
}

const num = (n) => (Number.isFinite(n) ? n.toLocaleString('en-US') : n);
