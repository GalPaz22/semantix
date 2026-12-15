// Store brain: one read-only view of every layer of a store's site, built on the
// events Semantix already collects per store database. Each layer function takes
// a Mongo Db and { days } and returns plain JSON. Nothing here returns personal
// data: no e-mail, phone, name, address, IP or user agent ever leaves this file.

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
  visitor_profiles: 'updated_at',
};

const SESSION = { $ifNull: ['$session_id', '$sessionId'] };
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

function inWindow(collection, from, to) {
  return { [TIME_FIELD[collection]]: { $gte: from, ...(to ? { $lt: to } : {}) } };
}

async function hasCollection(db, name) {
  const found = await db.listCollections({ name }, { nameOnly: true }).toArray();
  return found.length > 0;
}

const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : 0);
const rate = (a, b) => (b ? round((100 * a) / b) : 0);

// ── Orders: completed checkouts, one per order id, unpaid or failed ones dropped ──
function paidOrdersPipeline(from, to) {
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
        searched: { $first: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$search_query', ''] } }, 0] }, true, false] } },
      },
    },
  ];
}

// An order is often reported by both the browser and the server, each with its own
// session id: an order belongs to every session id it was reported under.
const orderSessions = (o) => (o.sessions || []).filter(Boolean);
const buyerSet = (orders) => new Set(orders.flatMap(orderSessions));
const orderHas = (o, set) => orderSessions(o).some((s) => set.has(s));

async function sessionsWith(db, collection, from, to, extra = {}) {
  const ids = await db.collection(collection).distinct('session_id', { ...inWindow(collection, from, to), ...extra });
  return new Set(ids.filter(Boolean));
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
    { $group: { _id: '$_id.d', sessions: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ];
  const daily = (await db.collection('queries').aggregate(pipeline, { allowDiskUse: true }).toArray()).map((r) => ({ day: r._id, sessions: r.sessions }));
  const totalSessionDays = daily.reduce((s, r) => s + r.sessions, 0);

  const orders = await db.collection('checkout_events').aggregate([...paidOrdersPipeline(from, to),
    { $group: { _id: { source: '$source', utm: '$utm' }, orders: { $sum: 1 }, revenue: { $sum: '$total' } } },
    { $sort: { orders: -1 } }, { $limit: 15 }]).toArray().catch(() => []);
  const sources = orders.map((r) => ({ source: r._id.source || 'unknown', utm_source: r._id.utm || null, orders: r.orders, revenue: round(r.revenue, 0) }));

  let pages = { tracked: false, note: 'Page views (category, product, home) need the profile beacon (visitor_profiles); this store does not send it yet.' };
  if (await hasCollection(db, 'visitor_profiles')) {
    const [row] = await db.collection('visitor_profiles').aggregate([
      { $match: inWindow('visitor_profiles', from, to) },
      { $project: { pt: { $objectToArray: { $ifNull: ['$counters.page_types', {}] } }, active: { $ifNull: ['$active_ms', 0] } } },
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
    measured_by: 'distinct session ids seen on any Semantix event (search, product click, add to cart, checkout) per day',
    visitor_days: totalSessionDays,
    avg_daily_visitors: daily.length ? round(totalSessionDays / daily.length, 0) : 0,
    daily,
    order_sources: sources,
    pages,
  };
}

// ── Layer: search ─────────────────────────────────────────────────────────────
export async function searchLayer(db, { days = 30, limit = 15, now } = {}) {
  const { from, to } = windowFor(days, now);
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

  const searchers = await sessionsWith(db, 'queries', from, to);
  const [clickers, carters] = await Promise.all([
    sessionsWith(db, 'product_clicks', from, to),
    sessionsWith(db, 'cart', from, to),
  ]);
  const orders = await db.collection('checkout_events').aggregate(paidOrdersPipeline(from, to)).toArray().catch(() => []);
  const buyers = buyerSet(orders);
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
  const chatSessions = new Set((t.sessions || []).filter(Boolean));
  const carters = await sessionsWith(db, 'cart', from, to);
  const orders = await db.collection('checkout_events').aggregate(paidOrdersPipeline(from, to)).toArray().catch(() => []);
  const chatOrders = orders.filter((o) => orderHas(o, chatSessions));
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
  const rows = await db.collection('cart').aggregate([
    { $match: { ...inWindow('cart', from, to), event_type: { $in: ['add_to_cart', null] } } },
    { $project: { s: SESSION, pid: { $toString: '$product_id' }, name: '$product_name', value: { $multiply: [{ $convert: { input: '$price', to: 'double', onError: 0, onNull: 0 } }, { $convert: { input: { $ifNull: ['$quantity', 1] }, to: 'double', onError: 1, onNull: 1 } }] }, searched: { $gt: [{ $strLenCP: { $ifNull: ['$search_query', ''] } }, 0] } } },
  ], { allowDiskUse: true }).toArray();
  const orders = await db.collection('checkout_events').aggregate(paidOrdersPipeline(from, to)).toArray().catch(() => []);
  const buyers = buyerSet(orders);
  const initiated = await sessionsWith(db, 'checkout_events', from, to, { event_type: 'checkout_initiated' }).catch(() => new Set());

  const sessions = new Map();
  const products = new Map();
  for (const r of rows) {
    if (!r.s) continue;
    const s = sessions.get(r.s) || { value: 0, items: [] };
    s.value += r.value || 0; s.items.push(r);
    sessions.set(r.s, s);
  }
  let abandonedValue = 0;
  let abandoned = 0;
  for (const [sid, s] of sessions) {
    const bought = buyers.has(sid);
    if (!bought) { abandoned++; abandonedValue += s.value; }
    for (const r of s.items) {
      const p = products.get(r.pid) || { product_id: r.pid, product_name: r.name, adds: 0, abandoned_adds: 0 };
      p.adds++; if (!bought) p.abandoned_adds++;
      products.set(r.pid, p);
    }
  }
  const top = [...products.values()].sort((a, b) => b.adds - a.adds);
  return {
    layer: 'cart',
    days: windowFor(days, now).days,
    add_to_cart_events: rows.length,
    from_search_pct: rate(rows.filter((r) => r.searched).length, rows.length),
    cart_sessions: sessions.size,
    reached_checkout_pct: rate([...sessions.keys()].filter((s) => initiated.has(s)).length, sessions.size),
    ordered_pct: rate([...sessions.keys()].filter((s) => buyers.has(s)).length, sessions.size),
    abandoned_carts: abandoned,
    abandoned_value: round(abandonedValue, 0),
    note: 'Abandoned = a session added to cart and has no paid order in the period (orders without a session id count as abandoned).',
    top_added: top.slice(0, limit),
    top_abandoned: [...top].sort((a, b) => b.abandoned_adds - a.abandoned_adds).slice(0, limit),
  };
}

// ── Layer: orders ─────────────────────────────────────────────────────────────
export async function ordersLayer(db, { days = 30, limit = 15, now } = {}) {
  const { from, to } = windowFor(days, now);
  const orders = await db.collection('checkout_events').aggregate(paidOrdersPipeline(from, to), { allowDiskUse: true }).toArray().catch(() => []);
  const searchers = await sessionsWith(db, 'queries', from, to);
  const chatters = (await hasCollection(db, 'concierge_conversations')) ? await sessionsWith(db, 'concierge_conversations', from, to) : new Set();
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
      const p = items.get(id) || { product_id: id, product_name: it.product_name || it.name || null, quantity: 0, revenue: 0, orders: 0 };
      const q = Number(it.quantity) || 1;
      p.quantity += q; p.orders++; p.revenue += (Number(it.price) || 0) * q;
      items.set(id, p);
    }
  }
  const searchOrders = orders.filter((o) => o.searched || orderHas(o, searchers));
  const chatOrders = orders.filter((o) => orderHas(o, chatters));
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
function categoryOf(p) {
  const name = (c) => (typeof c === 'string' ? c : c?.name);
  // The store's own categories (what its category pages are) first, then ours.
  const list = [p?.categories, p?.Category, p?.category].flat().map(name).filter((c) => typeof c === 'string' && c.trim());
  return list[0] || 'ללא קטגוריה';
}

async function productIndex(db, ids, names = new Map()) {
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
    db.collection('checkout_events').aggregate([...paidOrdersPipeline(from, to), { $unwind: '$items' },
      { $group: { _id: { $toString: { $ifNull: ['$items.product_id', '$items.id'] } }, name: { $first: '$items.product_name' }, n: { $sum: { $convert: { input: { $ifNull: ['$items.quantity', 1] }, to: 'double', onError: 1, onNull: 1 } } },
        revenue: { $sum: { $multiply: [{ $convert: { input: '$items.price', to: 'double', onError: 0, onNull: 0 } }, { $convert: { input: { $ifNull: ['$items.quantity', 1] }, to: 'double', onError: 1, onNull: 1 } }] } } } }]).toArray().catch(() => []),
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
  const list = [...cats.values()].map((c) => ({ ...c, revenue: round(c.revenue, 0), click_to_cart_pct: rate(c.adds_to_cart, c.clicks) }))
    .sort((a, b) => (b.revenue - a.revenue) || (b.clicks - a.clicks));
  return {
    layer: 'categories',
    days: windowFor(days, now).days,
    categories: list.slice(0, limit),
    note: 'Rolled up from product events to each product\'s first store category. Category page views need the profile beacon (see traffic.pages).',
  };
}

// ── Layer: catalog ────────────────────────────────────────────────────────────
export async function catalogLayer(db) {
  const products = db.collection('products');
  const [total, inStock, onSale, noEmbedding, noCategory] = await Promise.all([
    products.estimatedDocumentCount(),
    products.countDocuments({ $or: [{ stockStatus: 'instock' }, { stock_status: 'instock' }] }),
    products.countDocuments({ onSale: true }),
    products.countDocuments({ $or: [{ embedding: null }, { embedding: { $exists: false } }] }),
    products.countDocuments({ $and: [{ $or: [{ category: { $size: 0 } }, { category: { $exists: false } }] }, { $or: [{ categories: { $size: 0 } }, { categories: { $exists: false } }] }] }),
  ]);
  return {
    layer: 'catalog',
    products: total,
    in_stock: inStock,
    in_stock_pct: rate(inStock, total),
    on_sale: onSale,
    missing_embedding: noEmbedding,
    without_category: noCategory,
  };
}

// ── One shopper's journey (by opaque session id) ──────────────────────────────
export async function sessionJourney(db, { session_id } = {}) {
  if (!session_id || typeof session_id !== 'string') throw new Error('session_id is required');
  const bySession = { $or: [{ session_id }, { sessionId: session_id }] };
  const take = (col, projection) => db.collection(col).find(bySession, { projection, sort: { _id: 1 }, limit: 200 }).toArray().catch(() => []);
  const [searches, clicks, carts, checkouts, chats] = await Promise.all([
    take('queries', { query: 1, timestamp: 1, deliveredIds: { $slice: 5 }, zero_results: 1 }),
    take('product_clicks', { product_id: 1, product_name: 1, search_query: 1, source: 1, timestamp: 1 }),
    take('cart', { product_id: 1, product_name: 1, price: 1, quantity: 1, search_query: 1, created_at: 1 }),
    take('checkout_events', { event_type: 1, order_id: 1, order_total: 1, total_price: 1, is_paid: 1, order_status: 1, created_at: 1, 'attribution.source_type': 1, 'attribution.utm_source': 1 }),
    take('concierge_conversations', { query: 1, created_at: 1, turns: 1, 'transcript.message': 1, 'transcript.reply': 1, 'transcript.at': 1, 'transcript.products.name': 1 }),
  ]);
  const events = [
    ...searches.map((r) => ({ at: r.timestamp, type: 'search', query: r.query, zero_results: !!r.zero_results })),
    ...clicks.map((r) => ({ at: r.timestamp, type: 'product_click', product: r.product_name || r.product_id, from_search: r.search_query || null, source: r.source || null })),
    ...carts.map((r) => ({ at: r.created_at, type: 'add_to_cart', product: r.product_name || r.product_id, price: r.price, quantity: r.quantity })),
    ...checkouts.map((r) => ({ at: r.created_at, type: r.event_type, order_id: r.order_id || null, total: r.order_total ?? r.total_price ?? null, paid: r.is_paid ?? null, status: r.order_status || null, source: r.attribution?.source_type || null })),
    ...chats.flatMap((c) => (c.transcript || []).map((t) => ({ at: t.at || c.created_at, type: 'concierge', shopper: (t.message || c.query || '').slice(0, 300), reply: (t.reply || '').slice(0, 400), products: (t.products || []).map((p) => p?.name).filter(Boolean).slice(0, 5) }))),
  ].filter((e) => e.at).sort((a, b) => new Date(a.at) - new Date(b.at));
  return { session_id, events: events.slice(0, 300), note: 'No personal details are included.' };
}

// ── Snapshot: every layer, this period against the one before ─────────────────
export async function storeSnapshot(db, { days = 7, now = Date.now() } = {}) {
  const span = windowFor(days, now).days;
  const prev = now - span * DAY_MS;
  const [traffic, search, concierge, cart, orders, catalog, prevSearch, prevOrders, prevCart] = await Promise.all([
    trafficLayer(db, { days: span, now }), searchLayer(db, { days: span, now, limit: 5 }), conciergeLayer(db, { days: span, now, limit: 5 }),
    cartLayer(db, { days: span, now, limit: 5 }), ordersLayer(db, { days: span, now, limit: 5 }), catalogLayer(db),
    searchLayer(db, { days: span, now: prev, limit: 1 }), ordersLayer(db, { days: span, now: prev, limit: 1 }), cartLayer(db, { days: span, now: prev, limit: 1 }),
  ]);
  const delta = (a, b) => (b ? round((100 * (a - b)) / b) : null);
  return {
    days: span,
    generated_at: new Date().toISOString(),
    kpis: {
      avg_daily_visitors: traffic.avg_daily_visitors,
      searches: { value: search.searches, change_pct: delta(search.searches, prevSearch.searches) },
      zero_result_rate_pct: { value: search.zero_result_rate_pct, previous: prevSearch.zero_result_rate_pct },
      searchers_who_ordered_pct: { value: search.searchers_who_ordered_pct, previous: prevSearch.searchers_who_ordered_pct },
      concierge_conversations: concierge.available ? concierge.conversations : null,
      cart_sessions: { value: cart.cart_sessions, change_pct: delta(cart.cart_sessions, prevCart.cart_sessions) },
      abandoned_value: cart.abandoned_value,
      paid_orders: { value: orders.paid_orders, change_pct: delta(orders.paid_orders, prevOrders.paid_orders) },
      revenue: { value: orders.revenue, change_pct: delta(orders.revenue, prevOrders.revenue) },
      avg_order_value: orders.avg_order_value,
    },
    layers: { traffic, search, concierge, cart, orders, catalog },
  };
}
