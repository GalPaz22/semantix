// What buyers did before they paid: visits, pages, the models they compared and the one they took.
// Built per paid order from the browsing beacon (visitor_profiles.trail), searches, chatbot and cart, on the
// shopper's joined ids. Opaque numbers only: no name, contact, city or id of a buyer leaves this file.
import { identityFor } from './identity.js';
import { windowFor, hasCollection, round, rate, productIndex, categoryOf } from './layers.js';
import { paidOrders } from './order-truth.js';
import { personaPlan } from './personas.js';
import { productLabel, modelOf, planOf, orderGroup, channelLabel, isPaymentReturn } from './garmin-models.js';

const VISIT_GAP_MS = 30 * 60000;
const DAY_MS = 86400000;
const LOOKBACK_DAYS = 30;
// The order event is written when the order is created; the payment page follows it.
const AFTER_ORDER_MS = 2 * 60000;
const TZ = 'Asia/Jerusalem';
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const dayOf = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const daysBetween = (a, b) => Math.round((Date.parse(dayOf(b)) - Date.parse(dayOf(a))) / DAY_MS);
const clean = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/^ארכיון\s+/, '').replace(/\s+/g, ' ').trim();
// Page titles carry marketing tails ("שעונים לנשים: … | Garmin") and WordPress wording.
const pageName = (type, s) => {
  if (type === 'home' || type === 'checkout' || type === 'cart_page') return null;
  if (type === 'search_page') return null;
  const t = clean(s).split(/\s[|–]\s|:\s/)[0].trim();
  return ({ 'Contact New': 'צור קשר', Branches: 'סניפים', Neurobrave: 'NeuroBrave' })[t] || t || null;
};
const isSearchPage = (t) => t.t === 'search' || /^You searched for/i.test(String(t.n || ''));
const mainItem = (o) => [...(Array.isArray(o.items) ? o.items : [])].sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0))[0];

const PAGE = { home: 'home', category: 'category', product: 'product', page: 'page', other: 'page', account: 'page', search: 'search_page', cart: 'cart_page', checkout: 'checkout' };

/**
 * Pure: one order and its shopper's events ({ t, type, name, id, sec }) → the journey, or null when no product page
 * was seen before the order (then there is no journey to tell, only a purchase).
 */
export function journeyOf(order, events) {
  const at = new Date(order.at).getTime();
  const before = events.filter((e) => e.t <= at + AFTER_ORDER_MS && e.t >= at - LOOKBACK_DAYS * DAY_MS).sort((a, b) => a.t - b.t);
  const viewed = before.filter((e) => e.type === 'product');
  if (!viewed.length) return null;
  const visits = [];
  for (const e of before) {
    const last = visits[visits.length - 1];
    if (!last || e.t - last.end > VISIT_GAP_MS) visits.push({ start: e.t, end: e.t + (e.sec || 0) * 1000, events: [e] });
    else { last.end = Math.max(last.end, e.t + (e.sec || 0) * 1000); last.events.push(e); }
  }
  const item = mainItem(order) || {};
  const boughtName = clean(item.product_name || item.name);
  const bought = productLabel(boughtName);
  const models = []; // in the order first seen
  for (const v of viewed) { const m = productLabel(v.name); if (m && !models.includes(m)) models.push(m); }
  return {
    order_id: String(order._id), at, total: order.total || 0, bought, bought_name: boughtName, plan: planOf(boughtName),
    visits, first: before[0].t, days: daysBetween(before[0].t, at),
    pages: before.filter((e) => ['home', 'category', 'product', 'page'].includes(e.type)).length,
    seconds: before.reduce((s, e) => s + (e.sec || 0), 0),
    models, first_model: models[0], saw_bought: models.includes(bought),
    searched: before.some((e) => e.type === 'search'), chatted: before.some((e) => e.type === 'chat'),
    channel: channelLabel(order.utm, order.medium, order.source), device: order.device || null,
  };
}

// Pure: journeys → the figures a merchandiser asks for.
export function journeyStats(list) {
  const n = list.length;
  if (!n) return { orders: 0 };
  const pct = (fn) => rate(list.filter(fn).length, n);
  return {
    orders: n,
    median_visits: median(list.map((j) => j.visits.length)),
    median_pages: median(list.map((j) => j.pages)),
    median_minutes: round((median(list.map((j) => j.seconds)) || 0) / 60),
    median_models: median(list.map((j) => j.models.length)),
    compared_pct: pct((j) => j.models.length >= 2),
    compared_3_pct: pct((j) => j.models.length >= 3),
    changed_mind_pct: pct((j) => j.first_model !== j.bought),
    returned_pct: pct((j) => j.visits.length >= 2),
    other_day_pct: pct((j) => j.days >= 1),
    searched_pct: pct((j) => j.searched),
    chatted_pct: pct((j) => j.chatted),
  };
}

// Pure: "looked at X first, bought Y", and which models are weighed against each other.
export function switches(list, limit = 8) {
  const from = new Map(); const versus = new Map();
  for (const j of list) {
    if (j.first_model && j.first_model !== j.bought) { const k = `${j.first_model}\u0000${j.bought}`; from.set(k, (from.get(k) || 0) + 1); }
    for (const m of j.models) if (m !== j.bought) { const k = `${m}\u0000${j.bought}`; versus.set(k, (versus.get(k) || 0) + 1); }
  }
  const top = (map, a, b) => [...map].sort((x, y) => y[1] - x[1]).filter(([, c]) => c >= 2).slice(0, limit).map(([k, orders]) => { const [x, y] = k.split('\u0000'); return { [a]: x, [b]: y, orders }; });
  return { first_seen_vs_bought: top(from, 'first_seen', 'bought'), considered: top(versus, 'considered', 'bought') };
}

const MAX_VISITS = 6; const MAX_STEPS = 7;
// Pure: a journey as the screen draws it.
export function storyOf(j, persona = null) {
  const visitRows = j.visits.map((v) => {
    const steps = [];
    for (const e of v.events) {
      if (e.type === 'search_page' && steps[steps.length - 1]?.type === 'search') continue;
      const label = e.type === 'product' ? productLabel(e.name) : e.name;
      const last = steps[steps.length - 1];
      if (last && last.type === e.type && (last.label === label || e.type === 'cart_page' || e.type === 'checkout')) { last.seconds += e.sec || 0; last.times += 1; continue; }
      steps.push({ type: e.type, label: label || null, seconds: e.sec || 0, times: 1 });
    }
    return { day: daysBetween(j.first, v.start), minutes: round(v.events.reduce((s, e) => s + (e.sec || 0), 0) / 60), hidden_steps: Math.max(0, steps.length - MAX_STEPS), steps: steps.length > MAX_STEPS ? [...steps.slice(0, 3), ...steps.slice(-(MAX_STEPS - 3))] : steps };
  });
  // The first visit and the last ones: where it started and how it was decided.
  const shown = visitRows.length > MAX_VISITS ? [visitRows[0], ...visitRows.slice(-(MAX_VISITS - 1))] : visitRows;
  return {
    persona, bought: j.bought, bought_name: j.bought_name, plan: j.plan, total: round(j.total, 0), channel: j.channel, device: j.device,
    days_to_order: j.days, visits: j.visits.length, pages: j.pages, minutes: round(j.seconds / 60),
    models_seen: j.models.slice(0, 8), models_count: j.models.length, first_model: j.first_model, changed_mind: j.first_model !== j.bought,
    searched: j.searched, chatted: j.chatted, hidden_visits: visitRows.length - shown.length, timeline: shown,
  };
}

// Garmin's stories are about watches and plans: accessories say little, and a watch at a service price is not a purchase.
const orderIsStory = (j) => (modelOf(j.bought_name) || j.plan) && j.total >= 800;

// The richest stories first, at most two per bought model and three per persona, so the list shows different people.
export function pickStories(list, limit = 8) {
  const score = (j) => Math.min(j.visits.length, 6) * 2 + Math.min(j.models.length, 6) * 1.5 + (j.searched ? 4 : 0) + (j.chatted ? 6 : 0) + (j.days ? 3 : 0) + (j.first_model !== j.bought ? 2 : 0) + (j.saw_bought ? 3 : 0) - (j.pages > 38 ? 4 : 0);
  const perModel = new Map(); const perPersona = new Map(); const out = []; const later = [];
  const plansAtMost = Math.max(1, limit - 3); // leave room for people who bought a watch without a plan
  let plans = 0;
  const real = list.filter(orderIsStory).sort((a, b) => score(b) - score(a) || b.at - a.at);
  for (const j of real) {
    if (out.length >= limit) break;
    if ((perModel.get(j.bought) || 0) >= 2 || (perPersona.get(j.persona) || 0) >= 3) continue;
    if (j.plan && plans >= plansAtMost) { later.push(j); continue; }
    perModel.set(j.bought, (perModel.get(j.bought) || 0) + 1); perPersona.set(j.persona, (perPersona.get(j.persona) || 0) + 1);
    if (j.plan) plans += 1;
    out.push(j);
  }
  out.push(...later.slice(0, limit - out.length));
  return out;
}

// Events of many shoppers at once, keyed by joined id.
async function eventsFor(db, id, sessions, from, to) {
  const all = [...new Set(sessions.flatMap((s) => (id.members ? id.members(s) : [s])))];
  const events = new Map();
  const add = (sid, e) => { const k = id.canon(sid); if (!Number.isFinite(e.t)) return; if (!events.has(k)) events.set(k, []); events.get(k).push(e); };
  const read = async (col, field, projection) => ((await hasCollection(db, col)) ? db.collection(col).find({ session_id: { $in: all }, [field]: { $gte: from, $lt: to } }, { projection: { _id: 0, session_id: 1, [field]: 1, ...projection } }).toArray() : []);
  const [profiles, searches, chats, carts] = await Promise.all([
    (await hasCollection(db, 'visitor_profiles')) ? db.collection('visitor_profiles').find({ _id: { $in: all } }, { projection: { trail: 1 } }).toArray() : [],
    read('queries', 'timestamp', { query: 1 }), read('concierge_conversations', 'created_at', { query: 1 }), read('cart', 'created_at', { product_name: 1 }),
  ]);
  for (const p of profiles) for (const t of p.trail || []) if (PAGE[t.t]) add(p._id, { t: new Date(t.at).getTime(), type: isSearchPage(t) ? 'search_page' : PAGE[t.t], name: t.t === 'product' ? clean(t.n) : pageName(isSearchPage(t) ? 'search_page' : PAGE[t.t], t.n), sec: Math.min(1800, Math.round((Number(t.ms) || 0) / 1000)) });
  for (const r of searches) if (r.query && !/@|\d{7}/.test(r.query)) add(r.session_id, { t: new Date(r.timestamp).getTime(), type: 'search', name: clean(r.query).slice(0, 80) });
  for (const r of chats) add(r.session_id, { t: new Date(r.created_at).getTime(), type: 'chat', name: null });
  for (const r of carts) add(r.session_id, { t: new Date(r.created_at).getTime(), type: 'cart', name: productLabel(clean(r.product_name)) });
  return events;
}

// Journeys of the given paid orders (rows of paidOrders). Map: order id → journey.
export async function journeysFor(db, orders, id, now) {
  const to = new Date(Number.isFinite(now) ? now : Date.now());
  const from = new Date(Math.min(...orders.map((o) => new Date(o.at).getTime()), to.getTime()) - LOOKBACK_DAYS * DAY_MS);
  const events = await eventsFor(db, id, orders.flatMap((o) => (o.sessions || []).filter(Boolean)), from, to);
  const out = new Map();
  for (const o of orders) {
    const own = [...new Set((o.sessions || []).filter(Boolean).map(id.canon))].flatMap((k) => events.get(k) || []);
    const j = own.length ? journeyOf(o, own) : null;
    if (j) out.set(String(o._id), j);
  }
  return out;
}

export async function buyerJourneysLayer(db, { days = 7, limit = 8, now } = {}) {
  const { from, to } = windowFor(days, now);
  if (!(await hasCollection(db, 'visitor_profiles'))) return { layer: 'buyer_journeys', tracked: false, note: 'Needs the browsing beacon (visitor_profiles).' };
  const id = await identityFor(db, now);
  const [orders, first, plan] = await Promise.all([
    paidOrders(db, from, to, { fields: { medium: { $max: '$attribution.utm_medium' } } }),
    db.collection('visitor_profiles').find({}, { projection: { first_seen: 1 } }).sort({ first_seen: 1 }).limit(1).toArray(),
    personaPlan(db, db.databaseName, []).catch(() => null),
  ]);
  for (const o of orders) if (isPaymentReturn(o.utm)) o.utm = null;
  const journeys = await journeysFor(db, orders, id, to.getTime());
  const personaOf = new Map((plan?.personas || []).flatMap((p) => p.groups.map((g) => [g, p.name])));
  const byId = new Map(orders.map((o) => [String(o._id), mainItem(o)]));
  const list = [...journeys.values()];
  const index = await productIndex(db, list.map((j) => byId.get(j.order_id)?.product_id), new Map(list.map((j) => [String(byId.get(j.order_id)?.product_id), byId.get(j.order_id)?.product_name])));
  for (const j of list) {
    const item = byId.get(j.order_id); const doc = index.get(String(item?.product_id));
    j.persona = personaOf.get(orderGroup(db.databaseName, item?.product_name, doc ? categoryOf(doc) : null)) || null;
  }
  return {
    layer: 'buyer_journeys', tracked: true, days: windowFor(days, now).days,
    paid_orders: orders.length, orders_with_journey: list.length, coverage_pct: rate(list.length, orders.length),
    page_views_since: first[0]?.first_seen ? dayOf(new Date(first[0].first_seen).getTime()) : null,
    stats: journeyStats(list), ...switches(list),
    stories: pickStories(list, Math.min(20, Math.max(1, Number(limit) || 8))).map((j) => storyOf(j, j.persona)),
    note: 'Paid orders whose buyer was seen on at least one product page before the order (page views need analytics consent and start at page_views_since, so earlier steps of long journeys may be missing). "first_seen" = the first model whose page was opened; "considered" = other models opened before buying. Stories are the richest ones, not a typical sample; the typical buyer is in stats. No personal details.',
  };
}
