import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { describeDevice } from './dashboard-visitor.js';
import { readGarminOrderVerification } from './garmin-concierge-orders.js';
const DAY = 86400000, GAP = 30 * 60000, MAX_ROWS = 2500, PAGE_SIZE = 12;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const validSession = value => typeof value === 'string' && /^(?:sess[-_]|vis-)\S+$/.test(value);
const text = value => typeof value === 'string' ? value.trim() : '';
const pid = value => value == null ? '' : String(value).trim();
const parseTime = value => {
  if (value instanceof Date) return Number.isFinite(+value) ? +value : null;
  if (typeof value === 'number' || typeof value === 'string' && /^\d{9,13}$/.test(value)) { const n = Number(value); return Number.isFinite(n) ? n < 1e12 ? n * 1000 : n : null; }
  const n = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(n) ? n : null;
};
const at = row => parseTime(row.timestamp) ?? parseTime(row.created_at) ?? parseTime(row.received_at);
const webLink = value => { try { const url = new URL(value); if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null; url.search = ''; url.hash = ''; return url.href; } catch { return null; } };
const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
const scope = name => { if (name !== 'garmin') fail('מסעות לקוח אינם זמינים בחנות זו', 404); };
const iso = value => new Date(value).toISOString();
const activation = row => Math.min(at(row) ?? Infinity, ...(row.transcript || []).map(t => parseTime(t.finished_at) ?? parseTime(t.at)).filter(t => t != null));

export async function listDashboardJourneys(client, dbName, { days = '30', page = '1', query = '' } = {}) {
  scope(dbName);
  if (![7, 30, 90].includes(Number(days)) || !/^\d+$/.test(String(page)) || Number(page) < 1 || Number(page) > 5000 || typeof query !== 'string' || query.length > 200) fail('סינון מסעות לא תקין');
  const to = Date.now(), from = to - Number(days) * DAY;
  const match = { created_at: { $gte: new Date(from), $lt: new Date(to) }, session_id: /^(?:sess[-_]|vis-)\S+$/, conversation_id: { $regex: idPattern } };
  if (query.trim()) match.query = { $regex: query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  // One row per persistent browser session. Its latest matching conversation
  // anchors the visit; individual older conversations can deep-link to their visit.
  const [result] = await client.db(dbName).collection('concierge_conversations').aggregate([
    { $match: match }, { $sort: { created_at: -1 } },
    { $group: { _id: '$session_id', id: { $first: '$conversation_id' }, query: { $first: '$query' }, startedAt: { $first: '$created_at' }, conversations: { $sum: 1 } } },
    { $sort: { startedAt: -1, id: 1 } },
    { $facet: { journeys: [{ $skip: (Number(page) - 1) * PAGE_SIZE }, { $limit: PAGE_SIZE }, { $project: { _id: 0, id: 1, query: 1, startedAt: 1, conversations: 1 } }], total: [{ $count: 'count' }] } },
  ], { maxTimeMS: 10000 }).toArray();
  const total = result?.total?.[0]?.count || 0;
  return { journeys: result?.journeys || [], total, page: Number(page), totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)), days: Number(days), generatedAt: iso(to) };
}

// Reconstruct a single visit, rather than merging every visit on a persistent ID.
export function summarizeCustomerJourney({ conversation, conversations = [], queries = [], clicks = [], cart = [], checkout = [], paymentVerification = { status: 'unavailable' }, onOrderIds }) {
  const anchor = activation(conversation);
  if (!Number.isFinite(anchor)) fail('לא ניתן לזהות את זמן השיחה', 422);
  const events = [];
  const add = (row, kind, time = at(row), extra = {}) => { if (time != null && time >= anchor - DAY && time <= anchor + DAY && time <= Date.now()) events.push({ kind, time, row, ...extra }); };
  const allConversations = [conversation, ...conversations.filter(c => c.conversation_id !== conversation.conversation_id)];
  for (const row of allConversations) {
    add(row, 'concierge', activation(row), { selected: row.conversation_id === conversation.conversation_id });
    for (const turn of row.transcript || []) add(row, 'recommendation', parseTime(turn.finished_at) ?? parseTime(turn.at), { products: (turn.products || []).map(p => ({ id: pid(p.product_id ?? p.id), name: text(p.name) })).filter(p => p.id) });
  }
  for (const row of queries) if (text(row.query)) add(row, 'search');
  for (const row of clicks) if (pid(row.product_id)) add(row, 'click');
  for (const row of cart) if (pid(row.product_id) && (!row.event_type || row.event_type === 'add_to_cart')) add(row, 'cart');
  const orders = new Map();
  for (const row of [...checkout].sort((a, b) => at(a) - at(b))) {
    if (row.event_type === 'checkout_initiated') add(row, 'checkout');
    if (row.event_type !== 'checkout_completed' || !row.order_id) continue;
    const id = String(row.order_id);
    if (!orders.has(id)) orders.set(id, { ...row, cart_items: Array.isArray(row.cart_items) ? row.cart_items : [] });
    else if (!orders.get(id).cart_items.length && row.cart_items?.length) orders.get(id).cart_items = row.cart_items;
  }
  for (const row of orders.values()) add(row, 'order');
  events.sort((a, b) => a.time - b.time);
  const visits = []; let current = [];
  for (const e of events) {
    if (current.length && e.time - current.at(-1).time > GAP) { visits.push(current); current = []; }
    current.push(e);
  }
  if (current.length) visits.push(current);
  const visit = visits.find(v => v.some(e => e.kind === 'concierge' && e.selected)) || [];
  const presented = new Map(), steps = [], seen = new Map();
  const counts = { clicks: 0, carts: 0, purchases: 0 }, afterConversation = { clicks: 0, carts: 0, purchases: 0 };
  const revenue = new Map(); let missingAmounts = 0;
  for (const e of visit) {
    const row = e.row, after = e.time >= anchor;
    const product = pid(row.product_id);
    const signature = ['click', 'cart'].includes(e.kind) ? `${e.kind}:${product}` : e.kind === 'search' ? `search:${text(row.query)}` : null;
    if (signature && e.time - (seen.get(signature) ?? -Infinity) <= 1000) continue;
    if (signature) seen.set(signature, e.time);
    const step = { kind: e.kind, at: iso(e.time), beforeConversation: !after };
    if (e.kind === 'concierge') Object.assign(step, { query: text(row.query), selected: !!e.selected });
    if (e.kind === 'recommendation') {
      for (const p of e.products) if (!presented.has(p.id)) presented.set(p.id, e.time);
      if (!e.products.length) continue;
      step.products = e.products;
    }
    if (e.kind === 'search') step.query = text(row.query);
    if (['click', 'cart'].includes(e.kind)) {
      Object.assign(step, { productId: product, product: text(row.product_name) || null, url: webLink(row.product_url), fromConversation: presented.has(product) && presented.get(product) <= e.time });
      const key = e.kind === 'click' ? 'clicks' : 'carts'; counts[key]++; if (after) afterConversation[key]++;
    }
    if (e.kind === 'order') {
      const verification = paymentVerification.status === 'ok' ? paymentVerification.orders.get(String(row.order_id)) : null;
      Object.assign(step, { kind: verification?.paid ? 'purchase' : 'order', orderId: String(row.order_id), paymentStatus: verification?.status || 'unverified', verified: !!verification,
        total: verification?.paid && verification.cents != null ? verification.cents / 100 : null, currency: verification?.currency || null,
        items: row.cart_items.map(i => ({ productId: pid(i.product_id ?? i.id), name: text(i.product_name ?? i.name), quantity: Number(i.quantity) > 0 ? Number(i.quantity) : 1, fromConversation: presented.has(pid(i.product_id ?? i.id)) && presented.get(pid(i.product_id ?? i.id)) <= e.time })) });
      step.fromConversation = step.items.some(i => i.fromConversation);
      if (verification?.paid) {
        counts.purchases++; if (after) afterConversation.purchases++;
        if (verification.cents == null || !verification.currency) missingAmounts++;
        else revenue.set(verification.currency, (revenue.get(verification.currency) || 0) + verification.cents);
      }
    }
    steps.push(step);
  }
  onOrderIds?.([...new Set(visit.filter(e => e.kind === 'order').map(e => String(e.row.order_id)))]);
  if (paymentVerification.status !== 'ok') { counts.purchases = null; afterConversation.purchases = null; }
  return {
    id: conversation.conversation_id, query: text(conversation.query), anchorAt: iso(anchor),
    visit: { from: visit.length ? iso(visit[0].time) : iso(anchor), to: visit.length ? iso(visit.at(-1).time) : iso(anchor), inactivityMinutes: 30 },
    device: visit.map(e => describeDevice(e.row.user_agent)).find(Boolean) || null,
    counts, afterConversation, paymentVerification: { status: paymentVerification.status, checkedAt: paymentVerification.checkedAt || null },
    revenue: paymentVerification.status === 'ok' ? { totals: [...revenue].map(([currency, cents]) => ({ currency, amount: cents / 100 })), missingOrders: missingAmounts } : null,
    steps: steps.slice(-300), truncated: steps.length > 300,
  };
}

export async function getDashboardJourney(client, dbName, conversationId, { verifyOrders = readGarminOrderVerification } = {}) {
  scope(dbName);
  if (!idPattern.test(conversationId)) fail('מזהה מסע לא תקין');
  const db = client.db(dbName);
  const conversationProjection = { _id: 0, conversation_id: 1, session_id: 1, query: 1, created_at: 1, user_agent: 1, 'transcript.at': 1, 'transcript.finished_at': 1, 'transcript.products.product_id': 1, 'transcript.products.name': 1 };
  const conversation = await db.collection('concierge_conversations').findOne({ conversation_id: conversationId }, { projection: conversationProjection, maxTimeMS: 10000 });
  if (!conversation) return null;
  const session = conversation.session_id;
  if (!validSession(session)) return { status: 'unidentified', id: conversationId };
  const anchor = activation(conversation);
  if (!Number.isFinite(anchor)) fail('זמן השיחה אינו זמין', 422);
  const from = anchor - 3 * DAY, to = anchor + 3 * DAY;
  const bounds = { _id: { $gte: ObjectId.createFromTime(Math.floor(from / 1000)), $lt: ObjectId.createFromTime(Math.ceil(to / 1000)) } };
  const read = async (name, fields) => {
    const filter = { $and: [{ $or: [{ session_id: session }, { sessionId: session }] }, { $or: [bounds, { created_at: { $gte: new Date(from), $lt: new Date(to) } }, { timestamp: { $gte: new Date(from), $lt: new Date(to) } }, { timestamp: { $gte: iso(from), $lt: iso(to) } }] }] };
    const rows = await db.collection(name).find(filter, { projection: { _id: 0, timestamp: 1, created_at: 1, received_at: 1, user_agent: 1, ...fields }, maxTimeMS: 10000 }).limit(MAX_ROWS + 1).toArray();
    if (rows.length > MAX_ROWS) fail('הסשן כולל יותר מדי אירועים להצגה מלאה. נסו שוב מאוחר יותר.', 503);
    return rows;
  };
  const [queries, clicks, cart, checkout, conversations] = await Promise.all([
    read('queries', { query: 1 }), read('product_clicks', { product_id: 1, product_name: 1, product_url: 1 }),
    read('cart', { product_id: 1, product_name: 1, product_url: 1, event_type: 1 }),
    read('checkout_events', { event_type: 1, order_id: 1, 'cart_items.product_id': 1, 'cart_items.product_name': 1, 'cart_items.quantity': 1 }),
    read('concierge_conversations', conversationProjection),
  ]);
  const rows = { conversation, conversations, queries, clicks, cart, checkout };
  let ids = [];
  summarizeCustomerJourney({ ...rows, onOrderIds: value => { ids = value; } });
  const paymentVerification = await verifyOrders(client, ids);
  const result = summarizeCustomerJourney({ ...rows, paymentVerification });
  return { status: 'ok', ...result, sessionReference: createHash('sha256').update(`${dbName}:${session}:${result.visit.from}`).digest('hex').slice(0, 10), generatedAt: iso(Date.now()) };
}
