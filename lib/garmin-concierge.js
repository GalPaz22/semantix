const DAY = 86400000;
const GAP = 30 * 60000;
export const GARMIN_DB = 'garmin';
const time = value => {
  if (value instanceof Date) return Number.isFinite(+value) ? +value : null;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{9,13}$/.test(value.trim()))) {
    const n = Number(value);
    return Number.isFinite(n) ? n < 1e12 ? n * 1000 : n : null;
  }
  const n = typeof value === 'string' && value.trim() ? Date.parse(value) : NaN;
  return Number.isFinite(n) ? n : null;
};
const at = row => time(row.timestamp) ?? time(row.created_at) ?? time(row.received_at) ?? row._id?.getTimestamp?.().getTime();
const visitor = row => {
  const value = row.session_id || row.sessionId;
  return typeof value === 'string' && /^(?:sess[-_]|vis-)\S+$/.test(value.trim()) ? value.trim() : null;
};
const productId = value => {
  const id = value == null ? '' : String(value).trim();
  return id && id !== '0' ? id : null;
};
const items = row => Array.isArray(row.cart_items) ? row.cart_items : [];

// Garmin IDs persist across visits. Attribute recorded actions only within a
// reconstructed visit, after activation; recommendation matches also require
// that this product was presented before the action in that same visit.
export function summarizeGarminConcierge(rows, window) {
  const from = time(window?.from), to = time(window?.to);
  if (from == null || to == null || from >= to) throw Error('Invalid concierge window');
  const visitors = new Map();
  const add = (row, kind, timestamp = at(row), products = []) => {
    const id = visitor(row);
    if (!id || timestamp == null || timestamp < from - 2 * DAY || timestamp >= to) return;
    if (!visitors.has(id)) visitors.set(id, []);
    visitors.get(id).push({ row, kind, timestamp, products });
  };
  const coverage = { conversations: 0, identifiedConversations: 0, conversationsWithProducts: 0, orders: 0, identifiedOrders: 0 };
  for (const row of rows.concierge_conversations) {
    const created = at(row);
    if (created >= from && created < to) {
      coverage.conversations++;
      if (visitor(row)) coverage.identifiedConversations++;
      if ((row.recommendations || []).some(turn => time(turn.at) < to && turn.products?.length)) coverage.conversationsWithProducts++;
    }
    const firstAnswer = (row.recommendations || []).map(turn => time(turn.at)).find(t => t != null);
    // Conversation persistence happens a few milliseconds after its first answer.
    const activation = firstAnswer == null ? created : Math.min(created ?? firstAnswer, firstAnswer);
    add(row, 'concierge', activation);
    for (const turn of row.recommendations || []) {
      const timestamp = time(turn.at);
      if (timestamp != null && timestamp >= activation) add(row, 'recommendation', timestamp, (turn.products || []).map(productId).filter(Boolean));
    }
  }
  for (const row of rows.queries) add(row, 'search');
  for (const row of rows.product_clicks) add(row, 'click');
  // Garmin's current plugin records browser cart/thank-you events, not paid
  // server webhooks. Report recorded conversions without claiming payment.
  for (const row of rows.cart) if (!row.event_type || row.event_type === 'add_to_cart') add(row, 'cart');
  const orders = new Map();
  for (const row of [...rows.checkout_events].sort((a, b) => at(a) - at(b))) {
    if (row.event_type === 'checkout_initiated') add(row, 'checkout');
    const timestamp = at(row);
    if (row.event_type !== 'checkout_completed' || !row.order_id || timestamp == null || timestamp < from - 2 * DAY || timestamp >= to) continue;
    const key = String(row.order_id);
    if (!orders.has(key)) orders.set(key, { timestamp, visitors: new Map() });
    const order = orders.get(key), id = visitor(row);
    if (id && !order.visitors.has(id)) order.visitors.set(id, row);
  }
  for (const order of orders.values()) {
    // Legacy and current plugins can attach different session IDs to one order.
    // Retain each identity as evidence, then credit the order to at most one visit.
    for (const row of order.visitors.values()) add(row, 'purchase');
    if (order.timestamp >= from) {
      coverage.orders++;
      if (order.visitors.size) coverage.identifiedOrders++;
    }
  }
  const totals = { visits: 0, engagedVisits: 0, recommendationVisits: 0, clickVisits: 0, cartVisits: 0, purchaseVisits: 0 };
  const recommended = { clickVisits: 0, cartVisits: 0, purchaseVisits: 0 };
  const creditedOrders = new Set();
  const count = events => {
    const first = events.find(e => e.kind === 'concierge');
    if (!first || first.timestamp < from) return;
    totals.visits++;
    if (events.some(e => e.kind === 'concierge' && (e.row.hasMessage || e.row.turns > 1))) totals.engagedVisits++;
    const presented = new Map();
    for (const e of events) if (e.kind === 'recommendation') for (const id of e.products) if (!presented.has(id)) presented.set(id, e.timestamp);
    if (presented.size) totals.recommendationVisits++;
    for (const kind of ['click', 'cart', 'purchase']) {
      const actions = events.filter(e => e.kind === kind && e.timestamp >= first.timestamp && (kind !== 'purchase' || !creditedOrders.has(String(e.row.order_id))));
      if (actions.length) totals[`${kind}Visits`]++;
      if (kind === 'purchase') for (const e of actions) creditedOrders.add(String(e.row.order_id));
      if (actions.some(e => (kind === 'purchase' ? items(e.row).map(i => productId(i.product_id ?? i.id)) : [productId(e.row.product_id)]).some(id => presented.has(id) && presented.get(id) <= e.timestamp))) recommended[`${kind}Visits`]++;
    }
  };
  const visits = [];
  for (const events of visitors.values()) {
    events.sort((a, b) => a.timestamp - b.timestamp);
    let visit = [];
    for (const e of events) {
      if (visit.length && e.timestamp - visit[visit.length - 1].timestamp > GAP) { visits.push(visit); visit = []; }
      visit.push(e);
    }
    if (visit.length) visits.push(visit);
  }
  visits.sort((a, b) => a[0].timestamp - b[0].timestamp);
  for (const visit of visits) count(visit);
  const rates = value => totals.visits ? value / totals.visits : null;
  return {
    status: 'ok', dbName: GARMIN_DB, window, inactivityMinutes: 30, ...totals,
    clickRate: rates(totals.clickVisits), cartRate: rates(totals.cartVisits),
    purchaseRate: coverage.orders ? rates(totals.purchaseVisits) : null,
    recommended: { ...recommended, clickRate: rates(recommended.clickVisits), cartRate: rates(recommended.cartVisits), purchaseRate: coverage.orders ? rates(recommended.purchaseVisits) : null },
    coverage,
  };
}
