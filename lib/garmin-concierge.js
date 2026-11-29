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


const amount = row => {
  for (const raw of [row.order_total, row.orderData?.total_price, row.orderData?.total, row.total_price, row.total, row.cart_total]) {
    if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) continue;
    const value = typeof raw === 'string' ? Number(raw.replace(/,/g, '')) : raw;
    const cents = Math.round(value * 100);
    if (Number.isFinite(value) && value >= 0 && Number.isSafeInteger(cents)) return cents;
  }
  return null;
};
const currency = row => {
  const value = row.currency ?? row.orderData?.currency;
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value.trim()) ? value.trim() : null;
};
function summarizeRevenue(ids, orders, available) {
  if (!available) return null;
  const totals = new Map();
  let measuredOrders = 0, conflictingOrders = 0;
  for (const id of ids) {
    // Read all duplicate records: a legacy event may omit the amount/currency.
    // Conflicting amounts are kept out of the total rather than guessed.
    const pairs = new Map();
    const verified = orders.get(id).verified;
    if (verified) {
      if (verified.cents != null && verified.currency) pairs.set('verified', { code: verified.currency, cents: verified.cents });
    }
    for (const row of verified ? [] : orders.get(id).records) {
      const cents = amount(row), code = currency(row);
      if (cents != null && code) pairs.set(JSON.stringify([code, cents]), { code, cents });
    }
    if (pairs.size > 1) { conflictingOrders++; continue; }
    if (!pairs.size) continue;
    const { code, cents } = pairs.values().next().value;
    const total = totals.get(code) || { cents: 0, orders: 0 };
    total.cents += cents; total.orders++;
    totals.set(code, total); measuredOrders++;
  }
  return { orders: ids.size, measuredOrders, missingOrders: ids.size - measuredOrders, conflictingOrders,
    totals: [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, total]) => ({ currency, amount: total.cents / 100, orders: total.orders })) };
}

// Garmin IDs persist across visits. Attribute recorded actions only within a
// reconstructed visit, after activation; recommendation matches also require
// that this product was presented before the action in that same visit.
export function summarizeGarminConcierge(rows, window, { orderVerification, onOrderIds } = {}) {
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
    if (!orders.has(key)) orders.set(key, { timestamp, visitors: new Map(), records: [] });
    const order = orders.get(key), id = visitor(row);
    order.records.push(row);
    if (id && !order.visitors.has(id)) order.visitors.set(id, row);
  }
  for (const order of orders.values()) {
    // Legacy and current plugins can attach different session IDs to one order.
    // Retain each identity as evidence, then credit the order to at most one visit.
    order.verified = orderVerification?.status === 'ok' ? orderVerification.orders.get(String(order.records[0].order_id)) : null;
    const purchase = !orderVerification || orderVerification.status === 'ok' && order.verified?.paid;
    for (const row of order.visitors.values()) add(row, purchase ? 'purchase' : 'order_activity');
    if (order.timestamp >= from) {
      coverage.orders++;
      if (order.visitors.size) coverage.identifiedOrders++;
    }
  }
  const totals = { visits: 0, engagedVisits: 0, recommendationVisits: 0, clickVisits: 0, cartVisits: 0, purchaseVisits: 0 };
  const recommended = { clickVisits: 0, cartVisits: 0, purchaseVisits: 0 };
  const creditedOrders = new Set(), recommendedOrders = new Set();
  const matchesProduct = (id, presented, timestamp) => orders.get(id).records.some(row => items(row).some(item => {
    const product = productId(item.product_id ?? item.id);
    return presented.has(product) && presented.get(product) <= timestamp;
  }));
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
      const matching = actions.filter(e => kind === 'purchase' ? matchesProduct(String(e.row.order_id), presented, e.timestamp) : presented.has(productId(e.row.product_id)) && presented.get(productId(e.row.product_id)) <= e.timestamp);
      if (matching.length) recommended[`${kind}Visits`]++;
      if (kind === 'purchase') for (const e of matching) recommendedOrders.add(String(e.row.order_id));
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
  // Supplement the strict visit metric with an explicitly labelled 24h window.
  // Only activations in the selected cohort qualify; future orders are excluded.
  const followUpOrders = new Set(), followUpRecommended = new Set();
  for (const events of visitors.values()) {
    const activations = events.filter(e => e.kind === 'concierge' && e.timestamp >= from);
    for (const purchase of events.filter(e => e.kind === 'purchase')) {
      const eligible = activations.filter(e => e.timestamp <= purchase.timestamp && purchase.timestamp - e.timestamp <= DAY);
      if (!eligible.length) continue;
      const id = String(purchase.row.order_id);
      followUpOrders.add(id);
      const firstActivation = eligible[0].timestamp, presented = new Map();
      for (const e of events) if (e.kind === 'recommendation' && e.timestamp >= firstActivation && e.timestamp <= purchase.timestamp) {
        for (const product of e.products) if (!presented.has(product)) presented.set(product, e.timestamp);
      }
      if (matchesProduct(id, presented, purchase.timestamp)) followUpRecommended.add(id);
    }
  }
  const candidateIds = new Set([...creditedOrders, ...followUpOrders]);
  onOrderIds?.([...candidateIds]);
  const paymentVerified = orderVerification?.status === 'ok';
  const revenueAvailable = coverage.orders > 0 && (!orderVerification || paymentVerified);
  const excludedStatuses = {};
  if (paymentVerified) for (const order of orderVerification.orders.values()) if (!order.paid) excludedStatuses[order.status || 'unknown'] = (excludedStatuses[order.status || 'unknown'] || 0) + 1;
  const rates = value => totals.visits ? value / totals.visits : null;
  return {
    status: 'ok', dbName: GARMIN_DB, schemaVersion: 3, window, inactivityMinutes: 30, ...totals,
    clickRate: rates(totals.clickVisits), cartRate: rates(totals.cartVisits),
    purchaseRate: revenueAvailable ? rates(totals.purchaseVisits) : null,
    recommended: { ...recommended, clickRate: rates(recommended.clickVisits), cartRate: rates(recommended.cartVisits), purchaseRate: revenueAvailable ? rates(recommended.purchaseVisits) : null },
    paymentVerification: { status: orderVerification?.status || 'not_requested', checkedAt: orderVerification?.checkedAt || null, excludedOrders: Object.values(excludedStatuses).reduce((sum, n) => sum + n, 0), excludedStatuses },
    revenue: summarizeRevenue(creditedOrders, orders, revenueAvailable),
    recommendedRevenue: summarizeRevenue(recommendedOrders, orders, revenueAvailable),
    followUp: { hours: 24, revenue: summarizeRevenue(followUpOrders, orders, revenueAvailable), recommendedRevenue: summarizeRevenue(followUpRecommended, orders, revenueAvailable) },
    coverage,
  };
}
