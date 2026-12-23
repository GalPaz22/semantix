// Which orders were really paid. The one place every layer of the store brain reads paid orders from.
//
// A checkout_completed event alone does not prove a sale. On Garmin (checked 23.12.2026, 90 days):
//   - the old server plugin reports an order when it is CREATED, before the card is charged, so orders that
//     failed or were cancelled at the payment page looked paid (none of 812 cancelled orders had a transaction);
//   - customers who reopened the thank-you link of an order from months ago made it look like a new order (1,874).
// Together they doubled the 90-day revenue. The store also reports WooCommerce's own status of every order
// (order_payment, order_attribution), so where a store does, only orders with a paid status count.
import { SESSION, inWindow, paidOrdersPipeline } from './layers.js';

const DAY_MS = 86400000;
export const STATUS_STORES = new Set(['garmin']);
// Item prices reach us without VAT while order totals include it.
const ITEM_VAT = { garmin: 1.18 };

const PAID = new Set(['paid', 'completed', 'processing']);
const CACHE_MS = 60000;
const cache = new Map();
const ms = (v) => { const t = new Date(v).getTime(); return Number.isFinite(t) ? t : null; };

// Pure: status rows (oldest first) → { since, byOrder }. The last report of an order wins.
export function readStatuses(rows) {
  const byOrder = new Map();
  let since = Infinity;
  for (const r of rows) {
    const key = String(r.order_id ?? '');
    if (!key) continue;
    const status = r.payment_state || r.order_status || null;
    const prev = byOrder.get(key) || {};
    const a = r.attribution || {};
    byOrder.set(key, {
      status: status || prev.status || null,
      paid: status ? PAID.has(status) : !!prev.paid,
      reported_at: ms(r.created_at) ?? prev.reported_at ?? null,
      order_created: ms(r.order_created) ?? prev.order_created ?? null,
      source: a.source_type || prev.source || null,
      utm: a.utm_source || prev.utm || null,
      device: a.device_type || prev.device || null,
      city: r.buyer_location?.city || r.buyer_location?.billing_city || prev.city || null,
    });
    const created = ms(r.order_created);
    if (created != null && created < since) since = created;
  }
  return { byOrder, since: Number.isFinite(since) ? since : null };
}

// null = this store reports no order statuses.
export async function orderStatuses(db, now = Date.now()) {
  if (!STATUS_STORES.has(db.databaseName)) return null;
  const key = `${db.databaseName}:${Math.floor(now / CACHE_MS)}`;
  if (cache.has(key)) return cache.get(key);
  const promise = db.collection('tracking_events').find(
    { event_type: { $in: ['order_payment', 'order_attribution'] } },
    { projection: { _id: 0, order_id: 1, payment_state: 1, order_status: 1, order_created: 1, created_at: 1, 'attribution.source_type': 1, 'attribution.utm_source': 1, 'attribution.device_type': 1, 'buyer_location.city': 1, 'buyer_location.billing_city': 1 } },
  ).sort({ created_at: 1 }).toArray().then(readStatuses);
  cache.set(key, promise);
  if (cache.size > 20) cache.delete(cache.keys().next().value);
  promise.catch(() => cache.delete(key));
  return promise;
}

// Pure: was this order paid? Before the first reported status there is nothing to check against: keep it.
export function isPaid(order, statuses) {
  if (!statuses?.since) return true;
  const s = statuses.byOrder.get(String(order._id));
  if (s?.status) return s.paid;
  const at = ms(order.at);
  if (at != null && at < statuses.since) return true;
  // The thank-you page itself said paid, and it is not an old order that was opened again.
  const created = ms(order.confirmed_created);
  return !!order.confirmed_paid && created != null && Math.abs(at - created) < 2 * DAY_MS;
}

/**
 * Paid orders of the window, one per order id: { _id, at, total, items, sessions, source, utm, device, city, searched }.
 * `fields` adds accumulators to the $group. Throws when the statuses cannot be read: a wrong revenue is worse than none.
 */
export async function paidOrders(db, from, to, { fields = {} } = {}) {
  const pipe = paidOrdersPipeline(from, to);
  const last = pipe.length - 1;
  pipe[last] = { $group: {
    ...pipe[last].$group,
    confirmed_paid: { $max: { $eq: ['$is_paid', true] } },
    confirmed_created: { $max: '$order_created' },
    ...fields,
  } };
  const [rows, statuses] = await Promise.all([
    db.collection('checkout_events').aggregate(pipe, { allowDiskUse: true }).toArray().catch(() => []),
    orderStatuses(db),
  ]);
  const vat = ITEM_VAT[db.databaseName];
  const kept = statuses ? rows.filter((o) => isPaid(o, statuses)) : rows;
  for (const o of kept) {
    delete o.confirmed_paid; delete o.confirmed_created;
    const s = statuses?.byOrder.get(String(o._id));
    if (s) for (const k of ['source', 'utm', 'device', 'city']) o[k] = o[k] || s[k];
    if (vat && Array.isArray(o.items)) o.items = o.items.map((i) => (Number(i?.price) > 0 ? { ...i, price: Math.round(Number(i.price) * vat) } : i));
  }
  return kept;
}

// What was left out and how complete the paid orders are, for the data-health screen.
export async function orderAudit(db, from, to) {
  const statuses = await orderStatuses(db);
  if (!statuses?.since) return null;
  const rows = await db.collection('checkout_events').aggregate([
    { $match: { event_type: 'checkout_completed', ...inWindow('checkout_events', from, to) } },
    { $group: { _id: '$order_id', at: { $min: '$created_at' }, s: { $addToSet: SESSION } } },
  ], { allowDiskUse: true }).toArray();
  const seen = new Set(rows.map((r) => String(r._id)));
  const out = { reported: rows.length, paid: 0, unpaid: 0, reopened: 0, missing: 0 };
  for (const r of rows) {
    const s = statuses.byOrder.get(String(r._id));
    if (!s?.status) out.reopened++; else if (s.paid) out.paid++; else out.unpaid++;
  }
  // Paid in the window according to the store, but its checkout event never arrived.
  // order_created is Israel time written as UTC: keep 3 hours off both edges.
  const pad = 3 * 3600000;
  for (const [id, s] of statuses.byOrder) if (s.paid && s.order_created > from.getTime() + pad && s.order_created < to.getTime() - pad && !seen.has(id)) out.missing++;
  return out;
}
