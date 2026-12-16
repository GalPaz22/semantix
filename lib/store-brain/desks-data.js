// Data for the journey and campaign desks. Same rules as layers.js: read-only,
// per store database, ids joined through identity.js, no personal details.
import { identityFor } from './identity.js';
import { ghostCartsFor } from './ghosts.js';
import { windowFor, inWindow, paidOrdersPipeline, hasCollection, round, rate, SESSION, TIME_FIELD } from './layers.js';

const STEP_LABEL = { search: 'חיפוש', click: 'קליק על מוצר', cart: 'הוספה לעגלה', checkout: 'קופה', concierge: "צ'אטבוט", order: 'הזמנה' };
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

async function eventsOf(db, from, to) {
  const take = async (col, type, extra = {}) => {
    if (!(await hasCollection(db, col))) return [];
    return db.collection(col).find({ ...inWindow(col, from, to), ...extra }, { projection: { _id: 0, session_id: 1, sessionId: 1, [TIME_FIELD[col]]: 1 }, limit: 150000 }).toArray()
      .then((rows) => rows.map((r) => ({ s: r.session_id || r.sessionId, t: new Date(r[TIME_FIELD[col]]).getTime(), type })).filter((e) => e.s && e.t));
  };
  const parts = await Promise.all([
    take('queries', 'search'), take('product_clicks', 'click'), take('cart', 'cart'),
    take('checkout_events', 'checkout', { event_type: 'checkout_initiated' }), take('concierge_conversations', 'concierge'),
  ]);
  return parts.flat();
}

// ── Customer journey: how shoppers move from first step to order ──────────────
export async function journeyLayer(db, { days = 14, now } = {}) {
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const [events, orders] = await Promise.all([
    eventsOf(db, from, to),
    db.collection('checkout_events').aggregate(paidOrdersPipeline(from, to), { allowDiskUse: true }).toArray().catch(() => []),
  ]);
  const { ghosts } = await ghostCartsFor(db, from, to, id);
  const shoppers = new Map();
  for (const e of events) {
    const k = id.canon(e.s);
    if (ghosts.has(k)) continue;
    if (!shoppers.has(k)) shoppers.set(k, []);
    shoppers.get(k).push(e);
  }
  for (const o of orders) {
    const ks = [...new Set((o.sessions || []).filter(Boolean).map(id.canon))];
    const k = ks.find((x) => shoppers.has(x)) || ks[0];
    if (!k) continue;
    if (!shoppers.has(k)) shoppers.set(k, []);
    shoppers.get(k).push({ s: k, t: new Date(o.at).getTime(), type: 'order', total: o.total || 0 });
  }

  const funnel = { shoppers: 0, search: 0, click: 0, cart: 0, checkout: 0, order: 0, concierge: 0 };
  const entries = new Map();
  const buyerPaths = new Map();
  const abandonPaths = new Map();
  const hoursToOrder = [];
  const activeDays = [];
  let sameDay = 0; let buyers = 0; let searchedBuyers = 0; let chatBuyers = 0; let multiDay = 0;
  // Each step once, in the order the shopper first reached it (loops of click ↔ cart collapse).
  const pathOf = (evs) => { const out = []; for (const e of evs) if (!out.includes(e.type)) out.push(e.type); return out.map((x) => STEP_LABEL[x]).join(' ← '); };
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  for (const evs of shoppers.values()) {
    evs.sort((a, b) => a.t - b.t);
    const types = new Set(evs.map((e) => e.type));
    funnel.shoppers++;
    for (const k of ['search', 'click', 'cart', 'checkout', 'order', 'concierge']) if (types.has(k)) funnel[k]++;
    bump(entries, STEP_LABEL[evs[0].type]);
    const firstOrder = evs.find((e) => e.type === 'order');
    if (firstOrder) {
      buyers++;
      const before = evs.filter((e) => e.t <= firstOrder.t);
      const hours = (firstOrder.t - before[0].t) / 3600000;
      hoursToOrder.push(hours);
      if (hours < 24) sameDay++;
      const days_ = new Set(before.map((e) => new Date(e.t).toISOString().slice(0, 10))).size;
      activeDays.push(days_); if (days_ > 1) multiDay++;
      if (before.some((e) => e.type === 'search')) searchedBuyers++;
      if (before.some((e) => e.type === 'concierge')) chatBuyers++;
      bump(buyerPaths, pathOf(before));
    } else if (types.has('cart')) {
      bump(abandonPaths, pathOf(evs));
    }
  }
  const top = (map, n = 6) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([path, shoppers_]) => ({ path, shoppers: shoppers_ }));
  const step = (k) => ({ step: STEP_LABEL[k] || k, shoppers: funnel[k], of_all_pct: rate(funnel[k], funnel.shoppers) });
  return {
    layer: 'journey',
    days: windowFor(days, now).days,
    shoppers: funnel.shoppers,
    funnel: [{ step: 'כל הקונים שראינו', shoppers: funnel.shoppers, of_all_pct: 100 }, step('click'), step('cart'), step('checkout'), step('order')],
    side_paths: [step('search'), step('concierge')],
    entry_points: [...entries].sort((a, b) => b[1] - a[1]).map(([entry, n]) => ({ entry, shoppers: n, pct: rate(n, funnel.shoppers) })),
    buyers: {
      count: buyers,
      median_hours_to_order: round(median(hoursToOrder) ?? 0),
      bought_within_24h_pct: rate(sameDay, buyers),
      came_back_on_another_day_pct: rate(multiDay, buyers),
      median_active_days: median(activeDays) ?? 0,
      searched_before_buying_pct: rate(searchedBuyers, buyers),
      used_concierge_before_buying_pct: rate(chatBuyers, buyers),
    },
    top_buyer_paths: top(buyerPaths),
    top_abandon_paths: top(abandonPaths),
    note: `Shoppers are joined ids (see data_health); ghost carts (crawlers following add-to-cart links) are left out. The journey only sees steps Semantix tracks (search, product click, cart, checkout, chatbot, order); page views without one of these are invisible. Time to order is measured from the first tracked step inside the ${windowFor(days, now).days}-day window, so long journeys are cut short.`,
  };
}

// ── Campaigns and traffic sources: what brought the orders ────────────────────
export async function campaignsLayer(db, { days = 30, now, limit = 15 } = {}) {
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const rows = await db.collection('checkout_events').aggregate([
    ...paidOrdersPipeline(from, to).slice(0, 3),
    { $group: {
      _id: { $ifNull: ['$order_id', { $toString: '$_id' }] },
      total: { $max: { $convert: { input: { $ifNull: ['$order_total', { $ifNull: ['$total_price', '$total'] }] }, to: 'double', onError: 0, onNull: 0 } } },
      source: { $max: '$attribution.source_type' }, utm_source: { $max: '$attribution.utm_source' }, utm_medium: { $max: '$attribution.utm_medium' },
      utm_campaign: { $max: '$attribution.utm_campaign' }, landing: { $max: '$attribution.landing_page' }, device: { $max: '$attribution.device_type' },
      sessions: { $addToSet: SESSION },
    } },
  ], { allowDiskUse: true }).toArray().catch(() => []);
  const withSource = rows.filter((r) => r.source || r.utm_source);
  const group = (keyFn) => {
    const m = new Map();
    for (const r of withSource) { const k = keyFn(r); const g = m.get(k) || { key: k, orders: 0, revenue: 0 }; g.orders++; g.revenue += r.total; m.set(k, g); }
    return [...m.values()].sort((a, b) => b.revenue - a.revenue).slice(0, limit).map((g) => ({ ...g, revenue: round(g.revenue, 0), avg_order: round(g.revenue / g.orders, 0) }));
  };
  const channel = (r) => (r.utm_source ? `${r.utm_source}${r.utm_medium ? ` / ${r.utm_medium}` : ''}` : ({ typein: 'ישיר', organic: 'אורגני', referral: 'הפניה', utm: 'קמפיין', admin: 'מנהל' }[r.source] || r.source));

  // Google Ads clicks that leak into product URLs (gclid) before attribution existed.
  const gclidCarts = await db.collection('cart').find({ ...inWindow('cart', from, to), product_url: { $regex: 'gclid=' } }, { projection: { session_id: 1 } }).toArray().catch(() => []);
  const adShoppers = new Set(gclidCarts.map((c) => id.canon(c.session_id)).filter(Boolean));
  const adOrders = rows.filter((r) => r.sessions.some((s) => s && adShoppers.has(id.canon(s))));

  return {
    layer: 'campaigns',
    days: windowFor(days, now).days,
    paid_orders: rows.length,
    orders_with_source: withSource.length,
    source_coverage_pct: rate(withSource.length, rows.length),
    by_channel: group(channel),
    by_campaign: group((r) => r.utm_campaign || '(בלי קמפיין)').filter((g) => g.key !== '(בלי קמפיין)'),
    by_landing_page: group((r) => r.landing || '(לא ידוע)').filter((g) => g.key !== '(לא ידוע)'),
    by_device: group((r) => r.device || '(לא ידוע)'),
    google_ads_signal: { carts_with_gclid: gclidCarts.length, shoppers: adShoppers.size, their_paid_orders: adOrders.length, their_revenue: round(adOrders.reduce((s, r) => s + r.total, 0), 0) },
    note: withSource.length ? 'Channels come from the store\'s order attribution, sent with each order. Orders without it are not in the channel tables.' : 'This store does not send order attribution yet, so channels and campaigns cannot be measured; only the Google Ads click signal (gclid) is available.',
  };
}
