// Data for the journey and campaign desks. Same rules as layers.js: read-only,
// per store database, ids joined through identity.js, no personal details.
import { identityFor } from './identity.js';
import { personaPlan } from './personas.js';
import { ghostCartsFor } from './ghosts.js';
import { paidOrders, STATUS_STORES } from './order-truth.js';
import { journeysFor, journeyStats } from './buyer-journeys.js';
import { modelOf, planOf, orderGroup, channelLabel, isPaymentReturn } from './garmin-models.js';
import { FIXED_PERSONAS } from './garmin-personas.js';
import { buyerWorlds } from './buyer-worlds.js';
import { windowFor, inWindow, hasCollection, round, rate, TIME_FIELD, productIndex, categoryOf } from './layers.js';

const STEP_LABEL = { home: 'דף הבית', category: 'דף קטגוריה', product_view: 'צפייה במוצר', page: 'דף תוכן', search: 'חיפוש', click: 'קליק על מוצר', cart: 'הוספה לעגלה', checkout: 'קופה', concierge: "צ'אטבוט", order: 'הזמנה' };
// Browsing beacon page types → journey steps. Search, cart and checkout pages are already steps of their own.
const PAGE_STEP_TYPES = new Set(['home', 'category', 'product_view', 'page']);
const PAGE_STEP = { home: 'home', category: 'category', product: 'product_view', page: 'page', other: 'page', account: 'page' };
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

async function eventsOf(db, from, to) {
  const take = async (col, type, extra = {}) => {
    if (!(await hasCollection(db, col))) return [];
    return db.collection(col).find({ ...inWindow(col, from, to), ...extra }, { projection: { _id: 0, session_id: 1, sessionId: 1, [TIME_FIELD[col]]: 1 }, limit: 150000 }).toArray()
      .then((rows) => rows.map((r) => ({ s: r.session_id || r.sessionId, t: new Date(r[TIME_FIELD[col]]).getTime(), type })).filter((e) => e.s && e.t));
  };
  const parts = await Promise.all([
    take('queries', 'search'), take('product_clicks', 'click'), take('cart', 'cart'),
    // Garmin's script also reports a "checkout" when a buyer returns from the card company or reopens an order; those
    // carry no cart. The server's own checkout event does, so there a script event alone is weak evidence.
    ...(STATUS_STORES.has(db.databaseName)
      ? [take('checkout_events', 'checkout', { event_type: 'checkout_initiated', source: { $ne: 'checkout_page' } }), take('checkout_events', 'checkout_weak', { event_type: 'checkout_initiated', source: 'checkout_page' })]
      : [take('checkout_events', 'checkout', { event_type: 'checkout_initiated' })]),
    take('concierge_conversations', 'concierge'),
    pageViewsOf(db, from, to),
  ]);
  return parts.flat();
}

// Page views from the browsing beacon (visitor_profiles.trail: the last 40 pages of each id), inside the window.
export async function pageViewsOf(db, from, to) {
  if (!(await hasCollection(db, 'visitor_profiles'))) return [];
  const rows = await db.collection('visitor_profiles').find(inWindow('visitor_profiles', from, to), { projection: { 'trail.at': 1, 'trail.t': 1 }, limit: 60000 }).toArray().catch(() => []);
  const out = [];
  for (const r of rows) {
    for (const p of r.trail || []) {
      const type = PAGE_STEP[p.t];
      const t = new Date(p.at).getTime();
      if (type && t >= from.getTime() && (!to || t < to.getTime())) out.push({ s: r._id, t, type });
    }
  }
  return out;
}

const sameDay = (list, journeys) => {
  const own = list.map((o) => journeys.get(String(o._id))).filter(Boolean);
  return { same_day_pct: own.length >= 10 ? rate(own.filter((j) => j.days < 1).length, own.length) : null, over_week_pct: own.length >= 10 ? rate(own.filter((j) => j.days >= 7).length, own.length) : null };
};

// ── Customer journey: how shoppers move from first step to order ──────────────
export async function journeyLayer(db, { days = 14, now } = {}) {
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const [events, orders] = await Promise.all([
    eventsOf(db, from, to),
    paidOrders(db, from, to),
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

  const funnel = { shoppers: 0, product: 0, search: 0, cart: 0, checkout: 0, order: 0, concierge: 0 };
  const pagesBeforeOrder = [];
  let withPages = 0;
  const entries = new Map();
  const buyerPaths = new Map();
  const abandonPaths = new Map();
  const hoursToOrder = [];
  const activeDays = [];
  let sameDay = 0; let buyers = 0; let searchedBuyers = 0; let chatBuyers = 0; let multiDay = 0;
  // Each step once, in the order the shopper first reached it (loops of click ↔ cart collapse).
  const pathOf = (evs) => { const out = []; for (const e of evs) if (!out.includes(e.type)) out.push(e.type); return out.map((x) => STEP_LABEL[x]).join(' ← '); };
  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1);

  for (const all of shoppers.values()) {
    const real = all.some((e) => e.type === 'cart' || e.type === 'checkout' || e.type === 'order');
    const evs = all.filter((e) => e.type !== 'checkout_weak' || real).map((e) => (e.type === 'checkout_weak' ? { ...e, type: 'checkout' } : e));
    if (!evs.length) continue;
    evs.sort((a, b) => a.t - b.t);
    const types = new Set(evs.map((e) => e.type));
    funnel.shoppers++;
    // A step counts whoever reached it or any later one: a buyer whose add to cart was not recorded still had a cart.
    const reached = types.has('order') ? 4 : types.has('checkout') ? 3 : types.has('cart') ? 2 : types.has('click') || types.has('product_view') ? 1 : 0;
    ['product', 'cart', 'checkout', 'order'].forEach((k, i) => { if (reached > i) funnel[k]++; });
    for (const k of ['search', 'concierge']) if (types.has(k)) funnel[k]++;
    if (evs.some((x) => PAGE_STEP_TYPES.has(x.type))) withPages++;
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
      const pages = before.filter((e) => PAGE_STEP_TYPES.has(e.type)).length;
      if (pages) pagesBeforeOrder.push(pages);
      if (before.some((e) => e.type === 'concierge')) chatBuyers++;
      bump(buyerPaths, pathOf(before));
    } else if (types.has('cart')) {
      bump(abandonPaths, pathOf(evs));
    }
  }
  const top = (map, n = 6) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([path, shoppers_]) => ({ path, shoppers: shoppers_ }));
  const step = (k, before) => ({ step: k === 'product' ? 'התעניינו במוצר' : STEP_LABEL[k] || k, shoppers: funnel[k], of_all_pct: rate(funnel[k], funnel.shoppers), ...(before ? { of_previous_pct: rate(funnel[k], funnel[before]) } : {}) });
  return {
    layer: 'journey',
    days: windowFor(days, now).days,
    shoppers: funnel.shoppers,
    funnel: [{ step: 'כל הקונים שראינו', shoppers: funnel.shoppers, of_all_pct: 100 }, step('product', 'shoppers'), step('cart', 'product'), step('checkout', 'cart'), step('order', 'checkout')],
    page_views: withPages ? { shoppers_with_page_views: withPages, pct_of_shoppers: rate(withPages, funnel.shoppers), median_pages_before_order: median(pagesBeforeOrder) ?? 0 } : { tracked: false },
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
    note: `Funnel steps are cumulative: each counts shoppers who reached that step or a later one; of_previous_pct is the share that moved on from the step before. Shoppers are joined ids (see data_health); ghost carts (crawlers following add-to-cart links) are left out. Steps are search, product click, cart, checkout, chatbot and order, plus page views (home, category, product page, content page) where the store sends the browsing beacon (page_views.tracked false = it does not; then pages between steps are invisible). Page views come from the last 40 pages kept per id. Time to order is measured from the first tracked step inside the ${windowFor(days, now).days}-day window, so long journeys are cut short.`,
  };
}

// ── Campaigns and traffic sources: what brought the orders ────────────────────
export async function campaignsLayer(db, { days = 30, now, limit = 15 } = {}) {
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const rows = await paidOrders(db, from, to, { fields: {
    source: { $max: '$attribution.source_type' }, utm_source: { $max: '$attribution.utm_source' }, utm_medium: { $max: '$attribution.utm_medium' },
    utm_campaign: { $max: '$attribution.utm_campaign' }, landing: { $max: '$attribution.landing_page' }, device: { $max: '$attribution.device_type' },
  } });
  const extra = await orderAttribution(db, rows.map((r) => r._id));
  for (const r of rows) {
    const a = extra.get(String(r._id)); if (!a) continue;
    if (isPaymentReturn(r.utm_source)) r.utm_source = null;
    r.source ||= a.source; r.utm_source ||= isPaymentReturn(a.utm_source) ? null : a.utm_source; r.utm_medium ||= a.utm_medium; r.utm_campaign ||= a.utm_campaign; r.landing ||= a.landing; r.device ||= a.device;
  }
  const withSource = rows.filter((r) => r.source || r.utm_source);
  const group = (keyFn) => {
    const m = new Map();
    for (const r of withSource) { const k = keyFn(r); const g = m.get(k) || { key: k, orders: 0, revenue: 0 }; g.orders++; g.revenue += r.total; m.set(k, g); }
    return [...m.values()].sort((a, b) => b.revenue - a.revenue).slice(0, limit).map((g) => ({ ...g, revenue: round(g.revenue, 0), avg_order: round(g.revenue / g.orders, 0) }));
  };
  const channel = (r) => (STATUS_STORES.has(db.databaseName) ? channelLabel(r.utm_source, r.utm_medium, r.source) || 'לא ידוע' : r.utm_source ? `${r.utm_source}${r.utm_medium ? ` / ${r.utm_medium}` : ''}` : ({ typein: 'ישיר', organic: 'אורגני', referral: 'הפניה', utm: 'קמפיין', admin: 'מנהל' }[r.source] || r.source));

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

// Order source and city sent after the fact (Garmin plugin 1.4.9: order_attribution
// events in tracking_events, backfilled up to 90 days). Keyed by order id.
export async function orderAttribution(db, orderIds) {
  const ids = [...new Set(orderIds.filter(Boolean).map(String))];
  if (!ids.length || !(await hasCollection(db, 'tracking_events'))) return new Map();
  const rows = await db.collection('tracking_events').find(
    { event_type: 'order_attribution', order_id: { $in: ids } },
    { projection: { _id: 0, order_id: 1, 'attribution.source_type': 1, 'attribution.utm_source': 1, 'attribution.utm_medium': 1, 'attribution.utm_campaign': 1, 'attribution.device_type': 1, 'attribution.landing_page': 1, 'buyer_location.city': 1, 'buyer_location.billing_city': 1 } },
  ).toArray().catch(() => []);
  return new Map(rows.map((r) => [String(r.order_id), {
    source: r.attribution?.source_type || null, utm_source: r.attribution?.utm_source || null, utm_medium: r.attribution?.utm_medium || null,
    utm_campaign: r.attribution?.utm_campaign || null, device: r.attribution?.device_type || null, landing: r.attribution?.landing_page || null,
    city: r.buyer_location?.city || r.buyer_location?.billing_city || null,
  }]));
}

// ── Profiles and avatars: who the buyers are ──────────────────────────────────
// An avatar is a group of buyers who bought the same kind of thing (the category
// of the order's main item), described by how they buy: order size, how fast they
// decide, whether they search or ask the chatbot, come back, and where from.
// Orders without items (some stores send none) take the buyer's cart before the order.
const topOf = (values, n = 3) => { const m = new Map(); for (const v of values) if (v) m.set(v, (m.get(v) || 0) + 1); const total = values.filter(Boolean).length; return [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, count]) => ({ key, pct: rate(count, total) })); };
const CHANNEL = { typein: 'ישיר', organic: 'אורגני', referral: 'הפניה', utm: 'קמפיין', admin: 'מנהל', mobile_app: 'אפליקציה' };

// Garmin avatars: models and plans bought, price range, when they buy, where they land and how they got to the order.
const HOUR = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Jerusalem' });
const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Jerusalem' });
const DAY_NAME = { Sun: 'ראשון', Mon: 'שני', Tue: 'שלישי', Wed: 'רביעי', Thu: 'חמישי', Fri: 'שישי', Sat: 'שבת' };
const PART = (h) => (h < 6 ? 'לילה (0–6)' : h < 12 ? 'בוקר (6–12)' : h < 17 ? 'צהריים (12–17)' : h < 21 ? 'ערב (17–21)' : 'לילה מאוחר (21–24)');
const landingName = (url) => {
  if (!url) return null;
  let p = '/'; try { p = decodeURIComponent(new URL(url).pathname); } catch { return null; }
  if (/^\/product-category\/neurobrave/.test(p)) return 'דף NeuroBrave';
  if (p === '/') return 'דף הבית';
  if (/^\/(checkout|cart)/.test(p)) return 'ישר לקופה';
  if (p.startsWith('/product-category/')) return 'דף קטגוריה';
  return p.startsWith('/product/') ? 'דף מוצר' : 'דף אחר';
};
export function detailsOf(list, journeys = new Map()) {
  const totals = list.map((o) => o.total || 0).sort((a, b) => a - b);
  const at = (q) => round(totals[Math.min(totals.length - 1, Math.floor(q * totals.length))] || 0, 0);
  const when = list.map((o) => ({ h: Number(HOUR.format(new Date(o.at))) % 24, d: WEEKDAY.format(new Date(o.at)) }));
  const work = when.filter((w) => !['Fri', 'Sat'].includes(w.d) && w.h >= 9 && w.h < 17).length;
  const own = list.map((o) => journeys.get(String(o._id))).filter(Boolean);
  return {
    price_range: { from: at(0.25), to: at(0.75) },
    models: topOf(list.map((o) => o.model), 4), plans: topOf(list.map((o) => o.plan), 4),
    landing: topOf(list.map((o) => landingName(o.landing)), 3),
    when: { top_day: topOf(when.map((w) => DAY_NAME[w.d]), 1)[0] || null, top_part: topOf(when.map((w) => PART(w.h)), 1)[0] || null, work_hours_pct: rate(work, when.length) },
    // Page views exist only since the beacon went live and only with consent: a sample, shown with its size.
    journey: own.length >= 10 ? journeyStats(own) : null,
  };
}

export async function profilesLayer(db, { days = 90, now, limit = 8, personas = true, refresh = false, generate = false, members = false } = {}) {
  const { from, to } = windowFor(days, now);
  const id = await identityFor(db, now);
  const orders = await paidOrders(db, from, to);
  if (!orders.length) return { layer: 'profiles', days: windowFor(days, now).days, buyers: 0, avatars: [], note: 'No paid orders in the period.' };
  for (const o of orders) o.buyer = [...new Set((o.sessions || []).filter(Boolean).map(id.canon))].sort((a, b) => (a.startsWith('sess-') ? -1 : 1))[0] || `order:${o._id}`;
  const buyerIds = [...new Set(orders.map((o) => o.buyer))];
  const rawIds = [...new Set(orders.flatMap((o) => (o.sessions || []).filter(Boolean)))];
  const allIds = [...new Set(rawIds.flatMap((s) => (id.members ? id.members(s) : [s])))];

  // Items: from the order, or from the buyer's cart adds before it.
  const noItems = orders.filter((o) => !Array.isArray(o.items) || !o.items.length);
  if (noItems.length) {
    const carts = await db.collection('cart').find({ session_id: { $in: allIds }, created_at: { $gte: new Date(from.getTime() - 86400000), $lt: to } }, { projection: { _id: 0, session_id: 1, product_id: 1, product_name: 1, price: 1, created_at: 1 } }).toArray().catch(() => []);
    const byBuyer = new Map();
    for (const c of carts) { const k = id.canon(c.session_id); if (!byBuyer.has(k)) byBuyer.set(k, []); byBuyer.get(k).push(c); }
    for (const o of noItems) {
      const t = new Date(o.at).getTime();
      o.items = (byBuyer.get(o.buyer) || []).filter((c) => { const ct = new Date(c.created_at).getTime(); return ct <= t && ct > t - 86400000; });
    }
  }
  const pids = orders.flatMap((o) => (o.items || []).map((i) => i.product_id));
  const names = new Map(orders.flatMap((o) => (o.items || []).map((i) => [String(i.product_id), i.product_name])));
  const index = await productIndex(db, pids, names);
  const detailed = STATUS_STORES.has(db.databaseName); // models, plans, hours and journeys: Garmin only
  const mainItem = (o) => [...(o.items || [])].sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0))[0];
  for (const o of orders) {
    const m = mainItem(o);
    o.product = m ? (m.product_name || m.name || index.get(String(m.product_id))?.name || null) : null;
    o.category = m ? orderGroup(db.databaseName, o.product, index.has(String(m.product_id)) ? categoryOf(index.get(String(m.product_id))) : 'מוצר לא מזוהה') : 'לא ידוע';
    o.model = detailed ? modelOf(o.product) : null; o.plan = detailed ? planOf(o.product) : null;
  }

  // How each buyer reached the order: first tracked step, search, chatbot.
  const firstSeen = new Map(); const searchers = new Set(); const chatters = new Set();
  const lookback = new Date(from.getTime() - 30 * 86400000);
  for (const [col, field] of [['queries', 'timestamp'], ['product_clicks', 'timestamp'], ['cart', 'created_at'], ['concierge_conversations', 'created_at']]) {
    if (!(await hasCollection(db, col))) continue;
    const rows = await db.collection(col).aggregate([
      { $match: { session_id: { $in: allIds }, [field]: { $gte: lookback, $lt: to } } },
      { $group: { _id: '$session_id', first: { $min: `$${field}` } } },
    ], { allowDiskUse: true }).toArray().catch(() => []);
    for (const r of rows) {
      const k = id.canon(r._id); const t = new Date(r.first).getTime();
      if (!firstSeen.has(k) || t < firstSeen.get(k)) firstSeen.set(k, t);
      if (col === 'queries') searchers.add(k);
      if (col === 'concierge_conversations') chatters.add(k);
    }
  }
  const attr = await orderAttribution(db, orders.map((o) => o._id));
  for (const o of orders) {
    const a = attr.get(String(o._id));
    if (detailed) o.channel = channelLabel(o.utm || a?.utm_source, a?.utm_medium, o.source || a?.source);
    else o.channel = o.utm || a?.utm_source || (o.source || a?.source ? CHANNEL[o.source || a.source] || o.source || a.source : null);
    o.landing = a?.landing || null;
    o.device = o.device || a?.device || null;
    o.city = o.city || a?.city || null;
  }
  const journeys = detailed ? await journeysFor(db, orders, id, to.getTime()) : new Map();
  const ordersPerBuyer = new Map(); for (const o of orders) ordersPerBuyer.set(o.buyer, (ordersPerBuyer.get(o.buyer) || 0) + 1);

  // Decision time is measurable only if some buyers were seen on an earlier day; where
  // ids reset every visit (no link across visits) every order looks same-day.
  const timingKnown = orders.filter((o) => { const f = firstSeen.get(o.buyer); return f && new Date(o.at).getTime() - f >= 86400000; }).length >= orders.length * 0.02;
  const groups = new Map();
  for (const o of orders) { if (!groups.has(o.category)) groups.set(o.category, []); groups.get(o.category).push(o); }
  const ranked = [...groups].sort((a, b) => b[1].length - a[1].length);
  const kept = ranked.filter(([cat, list]) => cat !== 'לא ידוע' && cat !== 'מוצר לא מזוהה' && list.length >= Math.max(5, orders.length * 0.02)).slice(0, limit);
  const total = orders.length; const revenue = orders.reduce((s, o) => s + (o.total || 0), 0);
  const describe = ([cat, list], extra = {}) => {
    const buyers = [...new Set(list.map((o) => o.buyer))];
    const hours = list.map((o) => { const f = firstSeen.get(o.buyer); return f ? Math.max(0, (new Date(o.at).getTime() - f) / 3600000) : null; }).filter((h) => h != null);
    const rev = list.reduce((s, o) => s + (o.total || 0), 0);
    const withAttr = list.filter((o) => o.channel || o.device || o.city).length;
    return {
      name: cat, ...extra,
      orders: list.length, share_pct: rate(list.length, total), revenue: round(rev, 0), revenue_share_pct: rate(rev, revenue),
      buyers: buyers.length, median_order: round(median(list.map((o) => o.total || 0)) ?? 0, 0),
      same_day_pct: timingKnown ? rate(hours.filter((h) => h < 24).length, hours.length) : null,
      over_week_pct: timingKnown ? rate(hours.filter((h) => h >= 168).length, hours.length) : null,
      searched_pct: rate(buyers.filter((b) => searchers.has(b)).length, buyers.length),
      concierge_pct: rate(buyers.filter((b) => chatters.has(b)).length, buyers.length),
      repeat_pct: rate(buyers.filter((b) => ordersPerBuyer.get(b) > 1).length, buyers.length),
      top_products: topOf(list.map((o) => o.product), 3).map((p) => ({ product: p.key, pct: p.pct })),
      source_known_pct: rate(withAttr, list.length),
      channels: withAttr >= 10 ? topOf(list.map((o) => o.channel)) : [],
      devices: withAttr >= 10 ? topOf(list.map((o) => o.device), 2) : [],
      cities: withAttr >= 10 ? topOf(list.map((o) => o.city)) : [],
      ...(detailed ? detailsOf(list, journeys) : {}),
      // Page views see more than clicks do: where they exist, "same day" comes from the journeys alone.
      ...(detailed ? sameDay(list, journeys) : {}),
      // Server-only (audiences.js): the persona's orders, never returned by a tool.
      ...(members ? { member_orders: list.map((o) => ({ order_id: String(o._id), sessions: (o.sessions || []).filter(Boolean) })) } : {}),
    };
  };
  // Buyer personas: category groups merged and named by the model (see personas.js).
  let avatars = null; let personaNote = null; let personaStatus = 'off';
  if (personas) {
    const candidates = ranked.filter(([cat, list]) => cat !== 'לא ידוע' && cat !== 'מוצר לא מזוהה' && list.length >= (detailed ? 1 : 3)).slice(0, detailed ? 60 : 24);
    const summary = candidates.map((g) => { const a = describe(g); return { group: a.name, orders: a.orders, share: a.share_pct, median: a.median_order, same_day: a.same_day_pct, over_week: a.over_week_pct, searched: a.searched_pct, chat: a.concierge_pct, repeat: a.repeat_pct, top: a.top_products.slice(0, 2).map((t) => t.product).filter(Boolean).map((t) => t.slice(0, 50)) }; });
    try {
      const plan = await personaPlan(db, db.databaseName, summary, { now: now ? new Date(now).getTime() : Date.now(), force: refresh, generate });
      const byCat = new Map(candidates);
      avatars = plan.personas.map((p) => describe([p.name, p.groups.flatMap((g) => byCat.get(g) || [])], { who: p.who, action: p.action, groups: p.groups, ...(p.family ? { family: p.family } : {}) }))
        .filter((a) => a.orders > 0).sort((a, b) => b.orders - a.orders);
      personaNote = plan.fixed ? 'Personas are fixed groups by what was bought, so they mean the same over time; their numbers come from their paid orders.' : `Personas named and grouped by the model on ${new Date(plan.at).toISOString().slice(0, 10)} (kept a week); their numbers come from their orders.`;
      personaStatus = plan.stale ? 'stale' : 'ready';
    } catch (e) {
      personaStatus = e.pending ? 'pending' : 'failed';
      personaNote = e.pending ? 'Personas are being built; showing store categories meanwhile.' : `Personas unavailable (${e.message}); showing store categories.`;
      if (generate) throw e;
    }
  }
  avatars ||= kept.map((g) => describe(g));
  const restOrders = total - avatars.reduce((s, a) => s + a.orders, 0);
  const identified = await db.collection('session_identities').estimatedDocumentCount().catch(() => 0);
  const browsing = await hasCollection(db, 'visitor_profiles') ? await db.collection('visitor_profiles').estimatedDocumentCount() : 0;
  return {
    layer: 'profiles',
    days: windowFor(days, now).days,
    orders: total, revenue: round(revenue, 0), buyers: buyerIds.length,
    repeat_buyers_pct: rate([...ordersPerBuyer.values()].filter((n) => n > 1).length, buyerIds.length),
    identified_customers: identified,
    browsing_profiles: browsing,
    orders_with_source_pct: rate(orders.filter((o) => o.channel).length, total),
    avatars,
    ...(detailed ? { worlds: await buyerWorlds(db, { from, to, orders, id }) } : {}),
    other_orders: restOrders,
    personas_note: personaNote,
    personas_status: personaStatus,
    personas_fixed: !!FIXED_PERSONAS[db.databaseName],
    decision_time_known: timingKnown,
    note: 'Avatars group paid orders by the store category of the order\'s main (most expensive) item. Timing counts from the buyer\'s first tracked step (search, click, cart, chatbot) up to 30 days before the window. Channels, devices and cities appear only where at least 10 of the avatar\'s orders carry the order source. No personal details.',
  };
}
