import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { readGarminOrderVerification } from './garmin-concierge-orders.js';

// Concierge impact for Garmin: what shoppers who used the concierge clicked, added to cart and bought, and how much
// paid order money followed. One shopper = one browser session. An action counts when it happened up to 24 hours after
// that browser used the concierge; "shown" means the concierge presented that product before the action.
const DAY = 86400000;
const MAX_ROWS = 150000;
const PAGE_SIZE = 10;
const MAX_STEPS = 60;
const RANGES = ['all', '30', '7'];
const VIEWS = ['purchase', 'cart', 'click'];
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const sessionPattern = /^(?:sess[-_]|vis-)\S+$/;

const text = value => typeof value === 'string' ? value.trim() : '';
const productId = value => { const id = value == null ? '' : String(value).trim(); return id && id !== '0' ? id : ''; };
const parseTime = value => {
  if (value instanceof Date) return Number.isFinite(+value) ? +value : null;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{9,13}$/.test(value))) { const n = Number(value); return Number.isFinite(n) ? n < 1e12 ? n * 1000 : n : null; }
  const n = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(n) ? n : null;
};
const at = row => parseTime(row.timestamp) ?? parseTime(row.created_at) ?? parseTime(row.received_at);
const sessionOf = row => { const id = text(row.session_id || row.sessionId); return sessionPattern.test(id) ? id : null; };
const webLink = value => { try { const url = new URL(value); if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null; url.search = ''; url.hash = ''; return url.href; } catch { return null; } };
const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
const scope = name => { if (name !== 'garmin') fail('אימפקט הקונסיירז׳ אינו זמין בחנות זו', 404); };
const iso = value => new Date(value).toISOString();
// The conversation is saved a few milliseconds after its first answer.
const activationOf = row => {
  const created = parseTime(row.created_at);
  const answers = (row.transcript || []).map(t => parseTime(t.finished_at) ?? parseTime(t.at)).filter(t => t != null);
  const all = created == null ? answers : [created, ...answers];
  return all.length ? Math.min(...all) : null;
};

function moneyOf(orders) {
  const totals = new Map();
  let missingOrders = 0;
  for (const order of orders) {
    if (order.cents == null || !order.currency) { missingOrders++; continue; }
    totals.set(order.currency, (totals.get(order.currency) || 0) + order.cents);
  }
  return { orders: orders.length, missingOrders, totals: [...totals].map(([currency, cents]) => ({ currency, amount: cents / 100 })) };
}

export function buildConciergeImpact({ conversations = [], clicks = [], cart = [], checkout = [] }, { from, to, verification = { status: 'unavailable' }, onOrderIds, reference = 'garmin' }) {
  const verified = verification.status === 'ok';
  const shoppers = new Map();
  for (const row of conversations) {
    const session = sessionOf(row), activation = activationOf(row);
    if (!session || activation == null || activation < from || activation >= to) continue;
    if (!shoppers.has(session)) shoppers.set(session, { session, activations: [], conversations: [], questions: [], presented: [], events: [], orders: [] });
    const shopper = shoppers.get(session);
    shopper.activations.push(activation);
    const talk = { id: text(row.conversation_id), time: activation, query: text(row.query), presented: [] };
    if (idPattern.test(talk.id)) shopper.conversations.push(talk);
    shopper.events.push({ kind: 'concierge', time: activation, query: text(row.query) });
    const question = (value, time) => { if (text(value)) shopper.questions.push({ text: text(value), time }); };
    question(row.query, activation);
    for (const turn of row.transcript || []) {
      const time = parseTime(turn.finished_at) ?? parseTime(turn.at);
      // Typed messages follow the search that opened the conversation.
      question(turn.message, Math.max(parseTime(turn.at) ?? activation, activation));
      if (time == null) continue;
      for (const p of turn.products || []) {
        const id = productId(p.product_id ?? p.id);
        if (!id) continue;
        shopper.presented.push({ id, time });
        talk.presented.push({ id, time });
      }
    }
  }
  for (const shopper of shoppers.values()) shopper.activations.sort((a, b) => a - b);

  // The first activation within the 24 hours before an action; null when the action does not belong to the concierge.
  const activationBefore = (shopper, time) => shopper.activations.find(a => a <= time && time - a <= DAY) ?? null;
  const wasShown = (shopper, id, since, time) => !!id && shopper.presented.some(p => p.id === id && p.time >= since && p.time <= time);

  for (const [kind, rows] of [['click', clicks], ['cart', cart]]) {
    const last = new Map();
    for (const row of [...rows].sort((a, b) => at(a) - at(b))) {
      const shopper = shoppers.get(sessionOf(row)), time = at(row), id = productId(row.product_id);
      if (!shopper || time == null || time > to || !id) continue;
      if (kind === 'cart' && row.event_type && row.event_type !== 'add_to_cart') continue;
      const since = activationBefore(shopper, time);
      if (since == null) continue;
      // Two trackers can report the same action within a second.
      const key = `${shopper.session}:${id}`;
      if (time - (last.get(key) ?? -Infinity) <= 1000) continue;
      last.set(key, time);
      shopper.events.push({ kind, time, productId: id, name: text(row.product_name), url: webLink(row.product_url), shown: wasShown(shopper, id, since, time) });
    }
  }

  // One order can be reported several times and under more than one session id: count it once.
  const orders = new Map();
  for (const row of [...checkout].sort((a, b) => at(a) - at(b))) {
    if (row.event_type !== 'checkout_completed' || !row.order_id || at(row) == null || at(row) > to) continue;
    const id = String(row.order_id);
    if (!orders.has(id)) orders.set(id, []);
    orders.get(id).push(row);
  }
  const attributed = [];
  for (const [orderId, records] of orders) {
    const items = records.find(r => r.cart_items?.length)?.cart_items || [];
    const matches = [];
    for (const row of records) {
      const shopper = shoppers.get(sessionOf(row)), time = at(row);
      if (!shopper || matches.some(m => m.shopper === shopper)) continue;
      const since = activationBefore(shopper, time);
      if (since != null) matches.push({ shopper, time, since });
    }
    if (!matches.length) continue;
    matches.sort((a, b) => a.since - b.since);
    const lines = items.map(item => {
      const id = productId(item.product_id ?? item.id);
      return { productId: id, name: text(item.product_name ?? item.name), quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1, shown: matches.some(m => wasShown(m.shopper, id, m.since, m.time)) };
    });
    const check = verified ? verification.orders.get(orderId) : null;
    const order = { orderId, time: matches[0].time, paid: !!check?.paid, status: check?.status || 'unverified', cents: check?.paid ? check.cents : null, currency: check?.currency || null, items: lines, shown: lines.some(l => l.shown) };
    attributed.push(order);
    matches[0].shopper.orders.push(order);
    matches[0].shopper.events.push({ kind: 'order', time: order.time, order });
  }
  onOrderIds?.(attributed.map(o => o.orderId));

  const publicOrder = o => ({ orderId: o.orderId, at: iso(o.time), paid: o.paid, status: o.status, amount: o.cents == null ? null : o.cents / 100, currency: o.currency, shown: o.shown, items: o.items.map(({ name, quantity, shown, productId }) => ({ productId, name: name || `מוצר ${productId}`, quantity, shown })) });
  const products = new Map();
  const product = (name, id) => {
    const label = name || `מוצר ${id}`, key = label.toLowerCase().replace(/\s+/g, ' ');
    if (!products.has(key)) products.set(key, { name: label, url: null, clicked: new Set(), carted: new Set(), purchased: 0, shownClicked: new Set(), shownCarted: new Set(), shownPurchased: 0 });
    return products.get(key);
  };

  const journeys = [...shoppers.values()].map(shopper => {
    shopper.events.sort((a, b) => a.time - b.time);
    const picked = kind => {
      const list = new Map();
      for (const e of shopper.events.filter(e => e.kind === kind)) {
        const p = product(e.name, e.productId);
        p.url ||= e.url;
        p[kind === 'click' ? 'clicked' : 'carted'].add(shopper.session);
        if (e.shown) p[kind === 'click' ? 'shownClicked' : 'shownCarted'].add(shopper.session);
        const old = list.get(e.productId);
        list.set(e.productId, { productId: e.productId, name: e.name || old?.name || `מוצר ${e.productId}`, url: e.url || old?.url || null, shown: e.shown || !!old?.shown, at: iso(e.time) });
      }
      return [...list.values()];
    };
    const clicked = picked('click'), carted = picked('cart');
    for (const order of shopper.orders) if (order.paid) for (const line of order.items) {
      const p = product(line.name, line.productId);
      p.purchased += line.quantity;
      if (line.shown) p.shownPurchased += line.quantity;
    }
    const questions = [...new Set(shopper.questions.sort((a, b) => a.time - b.time).map(q => q.text))];
    const steps = shopper.events.map(e => e.kind === 'concierge' ? { kind: e.kind, at: iso(e.time), query: e.query || null }
      : e.kind === 'order' ? { kind: e.kind, at: iso(e.time), order: publicOrder(e.order) }
        : { kind: e.kind, at: iso(e.time), name: e.name || `מוצר ${e.productId}`, url: e.url, shown: e.shown });
    // The strongest thing that later happened to a product this conversation presented.
    const acted = [
      ['purchase', shopper.orders.filter(o => o.paid).flatMap(o => o.items.map(line => ({ productId: line.productId, time: o.time })))],
      ['cart', shopper.events.filter(e => e.kind === 'cart')],
      ['click', shopper.events.filter(e => e.kind === 'click')],
    ];
    const conversations = shopper.conversations.sort((a, b) => a.time - b.time).map(talk => ({
      id: talk.id, at: iso(talk.time), query: talk.query || null,
      highlight: acted.find(([, list]) => list.some(a => talk.presented.some(p => p.id === a.productId && p.time <= a.time && a.time - p.time <= DAY)))?.[0] ?? null,
    }));
    return {
      id: createHash('sha256').update(`${reference}:${shopper.session}`).digest('hex').slice(0, 10),
      conversations,
      startedAt: iso(shopper.activations[0]),
      questions: questions.slice(0, 4),
      clicked, carted, orders: shopper.orders.map(publicOrder),
      // Keep the newest steps: an order is at the end of a long journey.
      steps: steps.slice(-MAX_STEPS), truncated: steps.length > MAX_STEPS,
    };
  });

  const count = test => journeys.filter(test).length;
  const paid = attributed.filter(o => o.paid);
  const excluded = {};
  if (verified) for (const order of attributed) if (!order.paid) excluded[order.status] = (excluded[order.status] || 0) + 1;
  return {
    status: 'ok', windowHours: 24, from: iso(from), to: iso(to),
    shoppers: journeys.length,
    clicked: { all: count(j => j.clicked.length), shown: count(j => j.clicked.some(p => p.shown)) },
    carted: { all: count(j => j.carted.length), shown: count(j => j.carted.some(p => p.shown)) },
    purchased: verified ? { all: count(j => j.orders.some(o => o.paid)), shown: count(j => j.orders.some(o => o.paid && o.shown)) } : null,
    revenue: verified ? { all: moneyOf(paid), shown: moneyOf(paid.filter(o => o.shown)) } : null,
    paymentVerification: { status: verification.status, checkedAt: verification.checkedAt || null, excluded },
    products: [...products.values()]
      .map(p => ({ ...p, clicked: p.clicked.size, carted: p.carted.size, shownClicked: p.shownClicked.size, shownCarted: p.shownCarted.size }))
      .sort((a, b) => b.purchased - a.purchased || b.carted - a.carted || b.clicked - a.clicked),
    journeys,
  };
}

/** The journeys of one list view, newest relevant action first. Unpaid orders never make a purchase journey. */
export function selectJourneys(journeys, view, shownOnly) {
  const matching = journey => view === 'purchase' ? journey.orders.filter(o => o.paid && (!shownOnly || o.shown))
    : (view === 'cart' ? journey.carted : journey.clicked).filter(p => !shownOnly || p.shown);
  return journeys.map(journey => ({ journey, latest: matching(journey).map(x => x.at).sort().at(-1) }))
    .filter(x => x.latest).sort((a, b) => b.latest.localeCompare(a.latest)).map(x => x.journey);
}

async function load(client, range, now, verifyOrders) {
  const db = client.db('garmin');
  const since = range === 'all' ? null : now - Number(range) * DAY;
  const read = async (name, filter, projection) => {
    const rows = await db.collection(name).find(filter, { projection: { _id: 0, ...projection }, maxTimeMS: 30000 }).limit(MAX_ROWS + 1).toArray();
    if (rows.length > MAX_ROWS) fail('יש יותר מדי אירועים בטווח הזה. בחרו טווח קצר יותר.', 503);
    return rows;
  };
  const conversations = await read('concierge_conversations', { session_id: sessionPattern, ...(since ? { created_at: { $gte: new Date(since) } } : {}) },
    { conversation_id: 1, session_id: 1, query: 1, created_at: 1, 'transcript.at': 1, 'transcript.finished_at': 1, 'transcript.message': 1, 'transcript.products.product_id': 1 });
  const activations = conversations.map(activationOf).filter(t => t != null);
  // Reduce, not spread: the conversation list grows without bound.
  const from = since ?? activations.reduce((min, t) => Math.min(min, t), now);
  const sessions = [...new Set(conversations.map(sessionOf).filter(Boolean))];
  let events = [[], [], []];
  if (sessions.length) {
    const own = { _id: { $gte: ObjectId.createFromTime(Math.floor((from - 2 * DAY) / 1000)) }, $or: [{ session_id: { $in: sessions } }, { sessionId: { $in: sessions } }] };
    const common = { session_id: 1, sessionId: 1, timestamp: 1, created_at: 1, received_at: 1, event_type: 1 };
    const productFields = { ...common, product_id: 1, product_name: 1, product_url: 1 };
    const orderFields = { ...common, order_id: 1, 'cart_items.product_id': 1, 'cart_items.product_name': 1, 'cart_items.quantity': 1 };
    events = await Promise.all([
      read('product_clicks', own, productFields),
      read('cart', own, productFields),
      read('checkout_events', { ...own, event_type: 'checkout_completed' }, orderFields),
    ]);
    // Another report of the same order, under a different session id, may be the one that carries its items.
    const ids = [...new Set(events[2].map(r => r.order_id).filter(Boolean))];
    if (ids.length) events[2] = await read('checkout_events', { event_type: 'checkout_completed', order_id: { $in: ids } }, orderFields);
  }
  const rows = { conversations, clicks: events[0], cart: events[1], checkout: events[2] };
  const options = { from, to: now };
  let ids = [];
  buildConciergeImpact(rows, { ...options, onOrderIds: value => { ids = value; } });
  const verification = await verifyOrders(client, ids);
  return buildConciergeImpact(rows, { ...options, verification });
}

const cache = new Map();
export async function getDashboardJourneys(client, dbName, { range = 'all', view = 'purchase', shown = '', page = '1', conversation = '' } = {}, { verifyOrders = readGarminOrderVerification, now = Date.now(), useCache = true } = {}) {
  scope(dbName);
  if (!RANGES.includes(range) || !VIEWS.includes(view) || !['', '1'].includes(shown) || !/^\d{1,4}$/.test(page) || Number(page) < 1 || (conversation && !idPattern.test(conversation))) fail('סינון לא תקין');
  let entry = useCache ? cache.get(range) : null;
  if (!entry || entry.expires <= Date.now()) {
    entry = { expires: Date.now() + 60000 };
    entry.result = load(client, range, now, verifyOrders);
    if (useCache) {
      cache.set(range, entry);
      // A failed read or payment check is retried on the next request.
      entry.result.then(r => { if (r.paymentVerification.status !== 'ok') cache.delete(range); }, () => cache.delete(range));
    }
  }
  const { journeys, ...summary } = await entry.result;
  const filtered = selectJourneys(journeys, view, shown === '1');
  const counts = Object.fromEntries(VIEWS.map(v => [v, selectJourneys(journeys, v, shown === '1').length]));
  const focused = conversation ? journeys.find(j => j.conversations.some(c => c.id === conversation)) : null;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(Number(page), totalPages);
  return {
    ...summary, range, view, counts, page: current, totalPages,
    journeys: filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
    focused: focused || null,
    generatedAt: summary.to,
  };
}
