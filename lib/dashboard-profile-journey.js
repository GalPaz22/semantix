// One customer's journey on the site, for the profiles page: every browser session tied to the customer (by order or
// signed-in account, session_identities) laid out as visits, each a timeline of searches, product clicks, cart,
// checkout, concierge conversations, pages seen and orders. Unlike the concierge screens it covers customers who never
// opened the concierge. Everything is read from the authenticated store's own database.
//
// Orders: the thank-you event of the search plugin (source woocommerce_thankyou) carries is_paid / order_status; the
// Garmin plugin 1.4.7 adds order_payment (paid, failed, cancelled, refunded) and order_erp_confirmed (ERP SO- number),
// which win when present. A checkout_completed without a source comes from another sender that fires before payment,
// failed orders included, so on its own it is never a purchase.
import { describeDevice, shopperSearches } from './dashboard-visitor.js';
import { mergeIdentities } from './dashboard-profiles.js';

const DAY = 86400000;
const VISIT_GAP_MS = 30 * 60 * 1000;
const MAX_ROWS = 400;
const MAX_SESSIONS = 60;
const MAX_STEPS = 200;
const MAX_VISITS = 40;

const str = (value) => (typeof value === 'string' ? value.trim() : '');
const parseTime = (value) => {
  if (value instanceof Date) return Number.isFinite(+value) ? +value : null;
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
};
const timeOf = (row) => parseTime(row?.timestamp) ?? parseTime(row?.created_at) ?? parseTime(row?.received_at);
const iso = (time) => new Date(time).toISOString();
const webLink = (value) => (/^https?:\/\//i.test(str(value)) ? str(value) : null);
const id = (value) => { const v = value == null ? '' : String(value).trim(); return v && v !== '0' ? v : ''; };
const money = (row) => {
  const value = Number(String(row.order_total ?? row.total_price ?? row.cart_total ?? '').replace(/,/g, ''));
  return Number.isFinite(value) && value > 0 ? value : null;
};

const PAYMENT = { paid: 'paid', failed: 'failed', cancelled: 'cancelled', refunded: 'refunded' };
// Order status from the store when no payment event says otherwise.
const STATUS = { processing: 'paid', completed: 'paid', failed: 'failed', cancelled: 'cancelled', refunded: 'refunded', pending: 'pending', 'on-hold': 'pending' };

/** Every report of one order → its state. */
export function orderState(rows) {
  const sorted = [...rows].sort((a, b) => (timeOf(a) ?? 0) - (timeOf(b) ?? 0));
  const payments = sorted.filter((r) => r.event_type === 'order_payment' && PAYMENT[r.payment_state]);
  const thankYou = sorted.filter((r) => r.event_type === 'checkout_completed' && r.source === 'woocommerce_thankyou');
  const erp = sorted.find((r) => r.event_type === 'order_erp_confirmed' && str(r.erp_number))
    || sorted.find((r) => /^SO-/i.test(str(r.erp_number)));
  let status = 'unconfirmed', basis = 'other-sender';
  if (payments.length) {
    // A refund or cancellation after the payment is the final word.
    status = PAYMENT[payments.at(-1).payment_state]; basis = 'payment';
  } else if (thankYou.length) {
    const last = thankYou.at(-1);
    // Thank-you events before the Garmin plugin 1.4.5 carry no payment status: the shopper reached the page, no more.
    status = last.is_paid === true ? 'paid' : STATUS[str(last.order_status)] || (last.is_paid === false ? 'pending' : 'thank-you');
    basis = 'thank-you';
  }
  const withItems = sorted.find((r) => Array.isArray(r.cart_items) && r.cart_items.length);
  const withTotal = [...thankYou, ...sorted].find((r) => money(r) != null);
  const created = sorted.map((r) => parseTime(r.order_created)).find((t) => t != null);
  return {
    status, basis,
    erp: erp ? str(erp.erp_number) : null,
    total: withTotal ? money(withTotal) : null,
    currency: str((withTotal || {}).currency) || 'ILS',
    // Reopening an old thank-you page resends the order: the first report, or the order's own date, is when it happened.
    time: created ?? timeOf(sorted[0]),
    items: (withItems?.cart_items || []).map((item) => ({ productId: id(item.product_id), name: str(item.product_name || item.name), quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1 })).filter((item) => item.name || item.productId),
  };
}

/**
 * Pure part: a customer's stored rows → visits, newest first. `sessions` are the customer's session ids; rows of other
 * sessions are only used for the orders the customer placed (an order can be reported under another session id).
 */
export function buildProfileJourney({ sessions = [], queries = [], clicks = [], cart = [], checkout = [], orderEvents = [], conversations = [], browsing = [] }) {
  const own = new Set(sessions);
  const steps = [];
  const add = (session, time, step) => { if (time != null) steps.push({ session, time, ...step }); };

  // Products a concierge answer showed, to mark what the customer then did with them (within a day).
  const shown = [];
  for (const c of conversations) {
    const started = parseTime(c.created_at) ?? parseTime(c.transcript?.[0]?.at);
    const presented = new Set();
    for (const turn of c.transcript || []) {
      const t = parseTime(turn.finished_at) ?? parseTime(turn.at) ?? started;
      for (const p of turn.products || []) { const pid = id(p.product_id ?? p.id); if (pid && t != null) { shown.push({ session: c.session_id, id: pid, time: t }); presented.add(pid); } }
    }
    const questions = (c.transcript || []).map((turn) => str(turn.message)).filter(Boolean);
    add(c.session_id, started, { kind: 'concierge', conversationId: str(c.conversation_id) || null, query: str(c.query) || questions[0] || null, turns: typeof c.turns === 'number' ? c.turns : (c.transcript || []).length, shown: presented.size });
  }
  const fromConcierge = (pid, time) => shown.some((s) => s.id === pid && s.time <= time && time - s.time <= DAY);

  const bySession = (rows) => { const map = new Map(); for (const r of rows) { const s = str(r.session_id); if (own.has(s)) map.set(s, [...(map.get(s) || []), r]); } return map; };
  for (const [session, rows] of bySession(queries)) {
    for (const { row, time, query, empty } of shopperSearches(rows)) add(session, time, { kind: 'search', query, empty, results: Array.isArray(row.deliveredIds) ? row.deliveredIds.length : null });
  }
  for (const [session, rows] of bySession(clicks)) {
    const last = new Map();
    for (const row of rows.sort((a, b) => timeOf(a) - timeOf(b))) {
      const pid = id(row.product_id), time = timeOf(row);
      if (!pid || time == null || time - (last.get(pid) ?? -Infinity) < 10000) continue;
      last.set(pid, time);
      add(session, time, { kind: 'click', productId: pid, product: str(row.product_name) || null, url: webLink(row.product_url), query: str(row.search_query) || null, fromConcierge: fromConcierge(pid, time) });
    }
  }
  for (const [session, rows] of bySession(cart)) {
    const last = new Map();
    for (const row of rows.sort((a, b) => timeOf(a) - timeOf(b))) {
      if (row.event_type && row.event_type !== 'add_to_cart') continue;
      const pid = id(row.product_id), time = timeOf(row);
      if (!pid || time == null || time - (last.get(pid) ?? -Infinity) < 120000) continue;
      last.set(pid, time);
      add(session, time, { kind: 'cart', productId: pid, product: str(row.product_name) || null, url: webLink(row.product_url), price: Number(row.price) > 0 ? Number(row.price) : null, fromConcierge: fromConcierge(pid, time) });
    }
  }
  for (const [session, rows] of bySession(checkout.filter((r) => r.event_type === 'checkout_initiated'))) {
    let last = -Infinity;
    for (const row of rows.sort((a, b) => timeOf(a) - timeOf(b))) {
      const time = timeOf(row);
      if (time == null) continue;
      if (time - last > 10 * 60 * 1000) add(session, time, { kind: 'checkout' });
      last = time;
    }
  }

  // Orders: once each, under the customer's session that reported it (or the first report).
  const reports = new Map();
  for (const row of [...checkout.filter((r) => r.event_type === 'checkout_completed'), ...orderEvents]) {
    const oid = id(row.order_id);
    if (oid) reports.set(oid, [...(reports.get(oid) || []), row]);
  }
  const orders = [];
  for (const [orderId, rows] of reports) {
    if (!rows.some((r) => own.has(str(r.session_id)))) continue;
    const state = orderState(rows);
    if (state.time == null) continue;
    const session = str(rows.find((r) => own.has(str(r.session_id)))?.session_id);
    const items = state.items.map((item) => ({ ...item, fromConcierge: !!item.productId && fromConcierge(item.productId, state.time) }));
    const order = { orderId, at: iso(state.time), status: state.status, basis: state.basis, erp: state.erp, total: state.total, currency: state.currency, items };
    orders.push(order);
    add(session, state.time, { kind: 'order', ...order });
  }

  // Pages (plugin 1.4.6 browsing, only with analytics consent): the stored trail is the last 40 pages per session.
  const visitSources = [];
  for (const doc of browsing) {
    const session = str(doc._id);
    if (!own.has(session)) continue;
    for (const t of doc.trail || []) add(session, parseTime(t.at), { kind: 'page', page: str(t.t) || 'page', name: str(t.n) || null, path: str(t.p) || null, ms: Number(t.ms) || 0 });
    for (const v of doc.visits_log || []) { const time = parseTime(v.at); if (time != null) visitSources.push({ session, time, source: str(v.src) || str(v.ref) || 'direct', campaign: str(v.campaign) || null, device: str(v.device) || null }); }
  }

  // Devices: from the browser's own agent on any row of the session.
  const deviceOf = new Map();
  for (const row of [...clicks, ...cart, ...queries, ...checkout, ...conversations]) {
    const s = str(row.session_id);
    if (own.has(s) && !deviceOf.has(s)) { const d = describeDevice(row.user_agent); if (d) deviceOf.set(s, d); }
  }

  // Visits: one session's steps, split where it was quiet for half an hour.
  steps.sort((a, b) => a.time - b.time);
  const visits = [];
  const open = new Map();
  for (const step of steps) {
    let visit = open.get(step.session);
    if (!visit || step.time - visit.end > VISIT_GAP_MS) {
      visit = { session: step.session, start: step.time, end: step.time, steps: [] };
      visits.push(visit); open.set(step.session, visit);
    }
    visit.end = step.time;
    const { session, time, ...rest } = step;
    visit.steps.push({ ...rest, at: iso(time) });
  }
  const count = (kind) => steps.filter((s) => s.kind === kind).length;
  let kept = 0;
  const shownVisits = visits.reverse().slice(0, MAX_VISITS).map((visit) => {
    const source = visitSources.filter((v) => v.session === visit.session && v.time <= visit.start + 60000 && v.time >= visit.start - VISIT_GAP_MS).sort((a, b) => b.time - a.time)[0] || null;
    const room = Math.max(0, MAX_STEPS - kept);
    // The end of a long visit is where the order is.
    const visitSteps = visit.steps.slice(-room);
    kept += visitSteps.length;
    return {
      startedAt: iso(visit.start), endedAt: iso(visit.end),
      device: deviceOf.get(visit.session) || null,
      source: source ? { name: source.source, campaign: source.campaign } : null,
      steps: visitSteps, truncated: visitSteps.length < visit.steps.length,
      ordered: visit.steps.some((s) => s.kind === 'order' && s.status === 'paid'),
    };
  }).filter((v) => v.steps.length);
  return {
    visits: shownVisits,
    moreVisits: Math.max(0, visits.length - shownVisits.length),
    devices: [...new Map([...deviceOf.values()].map((d) => [`${d.type}|${d.system}|${d.browser}`, d])).values()],
    totals: { visits: visits.length, searches: count('search'), clicks: count('click'), cart: count('cart'), conversations: count('concierge'), pages: count('page'), orders: orders.length, paidOrders: orders.filter((o) => o.status === 'paid').length },
    orders: orders.sort((a, b) => b.at.localeCompare(a.at)),
  };
}

/** The journey of one profile (its key as the profiles page gives it: email, or phone when there is no email). */
export async function getProfileJourney(client, dbName, key) {
  const wanted = str(key).toLowerCase();
  if (!wanted || wanted.length > 200) throw Object.assign(new Error('לקוח לא תקין'), { status: 400 });
  const db = client.db(dbName);
  const exact = new RegExp(`^${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  const identities = await db.collection('session_identities').find({ $or: [{ email: exact }, { phone: exact }] },
    { projection: { _id: 0, session_id: 1, email: 1, first_name: 1, phone: 1, source: 1, order_ids: 1, created_at: 1, updated_at: 1 }, maxTimeMS: 20000 })
    .sort({ updated_at: -1 }).limit(500).toArray();
  // The same merge as the list, so the journey belongs to exactly the profile that was opened.
  const profile = mergeIdentities(identities).find((p) => p.key === wanted);
  if (!profile) throw Object.assign(new Error('הלקוח לא נמצא'), { status: 404 });
  const sessions = profile.sessions.slice(0, MAX_SESSIONS);
  const common = { _id: 0, session_id: 1, timestamp: 1, created_at: 1, received_at: 1, user_agent: 1 };
  const read = (name, filter, projection) => db.collection(name).find(filter, { projection: { ...common, ...projection }, maxTimeMS: 20000 })
    .sort({ _id: -1 }).limit(MAX_ROWS * 2).toArray().catch(() => []);
  // Per session for searches, so one busy session cannot crowd the others out.
  const perSession = (name, projection) => Promise.all(sessions.map((s) => db.collection(name).find({ session_id: s }, { projection: { ...common, ...projection }, maxTimeMS: 20000 })
    .sort({ _id: -1 }).limit(MAX_ROWS).toArray().catch(() => []))).then((lists) => lists.flat());
  const orderFields = { event_type: 1, order_id: 1, order_total: 1, total_price: 1, currency: 1, cart_items: 1, is_paid: 1, order_status: 1, erp_number: 1, order_created: 1, source: 1, payment_state: 1 };
  const [queries, clicks, cart, checkout, conversations, browsing] = await Promise.all([
    perSession('queries', { query: 1, search_query: 1, zero_results: 1, deliveredIds: 1 }),
    perSession('product_clicks', { product_id: 1, product_name: 1, product_url: 1, search_query: 1 }),
    perSession('cart', { event_type: 1, product_id: 1, product_name: 1, product_url: 1, price: 1 }),
    read('checkout_events', { $or: [{ session_id: { $in: sessions } }, ...(profile.orderIds.length ? [{ order_id: { $in: profile.orderIds } }] : [])] }, orderFields),
    db.collection('concierge_conversations').find({ session_id: { $in: sessions } },
      { projection: { _id: 0, conversation_id: 1, session_id: 1, query: 1, created_at: 1, turns: 1, user_agent: 1, 'transcript.at': 1, 'transcript.finished_at': 1, 'transcript.message': 1, 'transcript.products.product_id': 1 }, maxTimeMS: 20000 })
      .sort({ created_at: -1 }).limit(100).toArray().catch(() => []),
    db.collection('visitor_profiles').find({ _id: { $in: sessions } }, { projection: { trail: 1, visits_log: 1 }, maxTimeMS: 20000 }).toArray().catch(() => []),
  ]);
  // Payment and ERP events (Garmin plugin 1.4.7) for every order of the customer, whatever session reported them.
  const orderIds = [...new Set([...profile.orderIds, ...checkout.map((r) => id(r.order_id)).filter(Boolean)])];
  const orderEvents = orderIds.length ? await read('tracking_events', { order_id: { $in: orderIds }, event_type: { $in: ['order_payment', 'order_erp_confirmed'] } }, orderFields) : [];
  return {
    key: profile.key,
    sessions: profile.sessions.length,
    ...buildProfileJourney({ sessions, queries, clicks, cart, checkout, orderEvents, conversations, browsing }),
  };
}
