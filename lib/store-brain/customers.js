// New vs returning customers. Every paid order is marked by who placed it:
//   returning = the customer had bought before this order, in any channel:
//     an earlier paid online order with the same e-mail or phone, or, where the store
//     loaded its CRM (crm_contacts, e.g. Mano Vino's Flashy history with branch
//     purchases), a first purchase on an earlier day;
//   new       = we know who ordered and found no earlier purchase;
//   unknown   = the order carries no e-mail or phone and no identified session.
// E-mails and phones are only join keys inside this module: nothing personal leaves it.
import { identityFor } from './identity.js';
import { windowFor, inWindow, hasCollection, round, rate, productIndex, categoryOf } from './layers.js';
import { paidOrders, orderStatuses, isPaid } from './order-truth.js';
import { orderAttribution } from './desks-data.js';
import { channelLabel } from './garmin-models.js';

const DAY_MS = 86400000;
// A CRM first purchase must be at least this long before the order, so the order
// itself (which the CRM may already hold) never makes its own buyer "returning".
const CRM_MARGIN_MS = 20 * 3600000;
// Two order ids this close together are one checkout reported twice, not a repeat purchase.
const SAME_ORDER_MS = 10 * 60000;
const HISTORY_DAYS = 730;
const CHANNEL = { typein: 'ישיר', organic: 'אורגני', referral: 'הפניה', utm: 'קמפיין', admin: 'מנהל', mobile_app: 'אפליקציה' };
export const CUSTOMER_TYPE_LABEL = { new: 'לקוח חדש', returning: 'לקוח חוזר', unknown: 'לא מזוהה' };

export const normEmail = (e) => {
  const s = typeof e === 'string' ? e.trim().toLowerCase() : '';
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s : null;
};
export const normPhone = (p) => {
  let d = String(p ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('972')) d = `0${d.slice(3)}`;
  if (d.length === 9 && d[0] !== '0') d = `0${d}`;
  return d.length >= 9 && d.length <= 11 && !/^0+$/.test(d) ? d : null;
};
const keysOf = (email, phone) => [normEmail(email) && `e:${normEmail(email)}`, normPhone(phone) && `p:${normPhone(phone)}`].filter(Boolean);

const CUSTOMER_FIELDS = {
  email: { $max: { $ifNull: ['$customer.email', { $ifNull: ['$billing.email', '$customer_email'] }] } },
  phone: { $max: { $ifNull: ['$customer.phone', { $ifNull: ['$billing.phone', '$customer_phone'] }] } },
};

// Paid orders of the window with their customer's join keys.
export async function paidOrdersWithCustomer(db, from, to) {
  return paidOrders(db, from, to, { fields: CUSTOMER_FIELDS });
}

// Pure: decide each order's type from its keys, earlier online orders and CRM first purchases.
//   orders: [{ _id, at, keys: [] }]
//   online: Map key → [{ order_id, at(ms) }]   (all paid online orders of those keys)
//   crm:    Map key → { first_at(ms)|null, total, offline }
export function classify(orders, online, crm) {
  for (const o of orders) {
    const t = new Date(o.at).getTime();
    o.customer_type = o.keys.length ? 'new' : 'unknown';
    o.returning_by = null;
    o.previous_online = 0;
    o.days_since_previous = null;
    if (!o.keys.length) continue;
    let last = null; const seen = new Set();
    for (const k of o.keys) {
      for (const p of online.get(k) || []) {
        if (String(p.order_id) === String(o._id) || seen.has(String(p.order_id))) continue;
        if (p.at < t - SAME_ORDER_MS) { seen.add(String(p.order_id)); if (last == null || p.at > last) last = p.at; }
      }
    }
    o.previous_online = seen.size;
    const c = o.keys.map((k) => crm.get(k)).find((x) => x && x.first_at != null);
    const crmBefore = c && c.first_at < t - CRM_MARGIN_MS;
    if (seen.size) { o.customer_type = 'returning'; o.returning_by = 'online'; }
    else if (crmBefore) { o.customer_type = 'returning'; o.returning_by = c.offline > 0 ? 'branch' : 'crm'; }
    if (crmBefore && c.last_at != null && c.last_at < t - CRM_MARGIN_MS && (last == null || c.last_at > last)) last = c.last_at;
    if (o.customer_type === 'returning' && last != null) o.days_since_previous = Math.max(1, Math.round((t - last) / DAY_MS));
    o.crm_purchases = c ? c.total || 0 : null;
  }
  return orders;
}

// Marks every order in place (customer_type, returning_by, previous_online, days_since_previous).
export async function markCustomerType(db, orders, { now = Date.now() } = {}) {
  // Orders without contact details: take them from the identified session (session_identities).
  const missing = orders.filter((o) => !normEmail(o.email) && !normPhone(o.phone));
  if (missing.length && (await hasCollection(db, 'session_identities'))) {
    const sessions = [...new Set(missing.flatMap((o) => (o.sessions || []).filter(Boolean)))];
    const ids = await db.collection('session_identities').find(
      { $or: [{ session_id: { $in: sessions } }, { order_ids: { $in: missing.map((o) => String(o._id)) } }] },
      { projection: { _id: 0, session_id: 1, order_ids: 1, email: 1, phone: 1 } },
    ).toArray().catch(() => []);
    const bySession = new Map(); const byOrder = new Map();
    for (const r of ids) { bySession.set(r.session_id, r); for (const oid of r.order_ids || []) byOrder.set(String(oid), r); }
    for (const o of missing) {
      const r = byOrder.get(String(o._id)) || (o.sessions || []).map((s) => bySession.get(s)).find(Boolean);
      if (r) { o.email = r.email; o.phone = r.phone; o.identified_by = 'session'; }
    }
  }
  for (const o of orders) o.keys = keysOf(o.email, o.phone);
  const emails = [...new Set(orders.map((o) => normEmail(o.email)).filter(Boolean))];
  const phones = [...new Set(orders.map((o) => normPhone(o.phone)).filter(Boolean))];

  // Every paid online order of these customers (history the store has tracked).
  const online = new Map();
  let historyFrom = null;
  if (emails.length || phones.length) {
    const since = new Date(now - HISTORY_DAYS * DAY_MS);
    const rows = await db.collection('checkout_events').aggregate([
      { $match: { event_type: 'checkout_completed', created_at: { $gte: since }, $or: [
        { 'customer.email': { $exists: true, $nin: [null, ''] } }, { 'customer.phone': { $exists: true, $nin: [null, ''] } },
        { 'billing.email': { $exists: true, $nin: [null, ''] } }, { 'billing.phone': { $exists: true, $nin: [null, ''] } },
      ] } },
      { $match: { is_paid: { $ne: false }, order_status: { $nin: ['failed', 'cancelled', 'canceled', 'refunded', 'pending', 'on-hold', 'checkout-draft'] } } },
      { $group: { _id: { $ifNull: ['$order_id', { $toString: '$_id' }] }, at: { $min: '$created_at' }, confirmed_paid: { $max: { $eq: ['$is_paid', true] } }, confirmed_created: { $max: '$order_created' }, ...CUSTOMER_FIELDS } },
    ], { allowDiskUse: true }).toArray().catch(() => []);
    const wanted = new Set([...emails.map((e) => `e:${e}`), ...phones.map((p) => `p:${p}`)]);
    const statuses = await orderStatuses(db);
    for (const r of rows) {
      if (statuses && !isPaid(r, statuses)) continue;
      const at = new Date(r.at).getTime();
      if (historyFrom == null || at < historyFrom) historyFrom = at;
      for (const k of keysOf(r.email, r.phone)) {
        if (!wanted.has(k)) continue;
        if (!online.has(k)) online.set(k, []);
        online.get(k).push({ order_id: r._id, at });
      }
    }
  }

  // CRM history (all channels, branches included) where the store loaded one.
  const crm = new Map();
  let crmContacts = 0;
  const hasCrm = await hasCollection(db, 'crm_contacts');
  if (hasCrm && (emails.length || phones.length)) {
    const rows = await db.collection('crm_contacts').find(
      { $or: [{ email: { $in: emails } }, { phone: { $in: phones } }] },
      { projection: { _id: 0, email: 1, phone: 1, 'purchases.first_at': 1, 'purchases.last_at': 1, 'purchases.total': 1, 'purchases.offline': 1 } },
    ).toArray().catch(() => []);
    crmContacts = await db.collection('crm_contacts').estimatedDocumentCount().catch(() => 0);
    for (const r of rows) {
      const v = {
        first_at: r.purchases?.first_at ? new Date(r.purchases.first_at).getTime() : null,
        last_at: r.purchases?.last_at ? new Date(r.purchases.last_at).getTime() : null,
        total: Number(r.purchases?.total) || 0, offline: Number(r.purchases?.offline) || 0,
      };
      for (const k of keysOf(r.email, r.phone)) {
        const prev = crm.get(k);
        // Shared phones: keep the earliest history.
        if (!prev || (v.first_at != null && (prev.first_at == null || v.first_at < prev.first_at))) crm.set(k, v);
      }
    }
  }
  classify(orders, online, crm);
  for (const o of orders) { delete o.email; delete o.phone; delete o.keys; }
  return { history_from: historyFrom ? new Date(historyFrom).toISOString().slice(0, 10) : null, crm: hasCrm, crm_contacts: crmContacts };
}

// Shoppers (joined ids) who had a step in a collection during the window.
async function sessionsIn(db, col, from, to, id) {
  if (!(await hasCollection(db, col))) return new Set();
  const rows = await db.collection(col).distinct('session_id', inWindow(col, from, to)).catch(() => []);
  return new Set(rows.filter(Boolean).map(id.canon));
}

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const topOf = (values, n = 5) => {
  const m = new Map(); for (const v of values) if (v) m.set(v, (m.get(v) || 0) + 1);
  const total = values.filter(Boolean).length;
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([key, count]) => ({ key, orders: count, pct: rate(count, total) }));
};

// ── Layer: new vs returning customers ─────────────────────────────────────────
export async function customersLayer(db, { days = 30, now, limit = 5 } = {}) {
  const { from, to } = windowFor(days, now);
  const span = windowFor(days, now).days;
  const id = await identityFor(db, now);
  const orders = await paidOrdersWithCustomer(db, from, to);
  if (!orders.length) return { layer: 'customers', days: span, paid_orders: 0, groups: [], note: 'No paid orders in the period.' };
  const meta = await markCustomerType(db, orders, { now: now ? new Date(now).getTime() : Date.now() });

  const [searchers, chatters] = await Promise.all([sessionsIn(db, 'queries', from, to, id), sessionsIn(db, 'concierge_conversations', from, to, id)]);
  const has = (o, set) => (o.sessions || []).filter(Boolean).some((s) => set.has(id.canon(s)));
  const attr = await orderAttribution(db, orders.map((o) => o._id));
  const names = new Map(orders.flatMap((o) => (Array.isArray(o.items) ? o.items : []).map((i) => [String(i.product_id ?? i.id), i.product_name || i.name])));
  const index = await productIndex(db, [...names.keys()], names);
  for (const o of orders) {
    const a = attr.get(String(o._id));
    const src = o.source || a?.source;
    o.channel = db.databaseName === 'garmin' ? channelLabel(o.utm || a?.utm_source, a?.utm_medium, src) : o.utm || a?.utm_source || (src ? CHANNEL[src] || src : null);
    const items = Array.isArray(o.items) ? o.items : [];
    const main = [...items].sort((x, y) => (Number(y.price) || 0) - (Number(x.price) || 0))[0];
    const pid = main ? String(main.product_id ?? main.id) : null;
    o.product = main ? (main.product_name || main.name || index.get(pid)?.name || null) : null;
    o.category = pid && index.has(pid) ? categoryOf(index.get(pid)) : null;
  }

  const total = orders.length;
  const revenue = orders.reduce((s, o) => s + (o.total || 0), 0);
  const describe = (type) => {
    const list = orders.filter((o) => o.customer_type === type);
    const rev = list.reduce((s, o) => s + (o.total || 0), 0);
    const withChannel = list.filter((o) => o.channel).length;
    return {
      type, label: CUSTOMER_TYPE_LABEL[type],
      orders: list.length, share_pct: rate(list.length, total),
      revenue: round(rev, 0), revenue_share_pct: rate(rev, revenue),
      avg_order: list.length ? round(rev / list.length, 0) : 0,
      median_order: round(median(list.map((o) => o.total || 0)) ?? 0, 0),
      searched_pct: rate(list.filter((o) => o.searched || has(o, searchers)).length, list.length),
      concierge_pct: rate(list.filter((o) => has(o, chatters)).length, list.length),
      source_known_pct: rate(withChannel, list.length),
      channels: withChannel >= 10 ? topOf(list.map((o) => o.channel), limit) : [],
      top_categories: topOf(list.map((o) => o.category), limit),
      top_products: topOf(list.map((o) => o.product), limit),
      ...(type === 'returning' ? {
        known_from: { earlier_online_order: list.filter((o) => o.returning_by === 'online').length, branch_history: list.filter((o) => o.returning_by === 'branch').length, crm_history: list.filter((o) => o.returning_by === 'crm').length },
        median_days_since_previous: median(list.map((o) => o.days_since_previous).filter((d) => d != null)),
        first_online_order_pct: rate(list.filter((o) => !o.previous_online).length, list.length),
      } : {}),
    };
  };
  const groups = ['new', 'returning', 'unknown'].map(describe).filter((g) => g.type !== 'unknown' || g.orders);
  const known = total - (groups.find((g) => g.type === 'unknown')?.orders || 0);
  const ret = groups.find((g) => g.type === 'returning');

  // Daily split, for trends.
  const byDay = new Map();
  for (const o of orders) {
    const d = new Date(o.at).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
    const r = byDay.get(d) || { day: d, new: 0, returning: 0, unknown: 0 };
    r[o.customer_type]++; byDay.set(d, r);
  }
  return {
    layer: 'customers',
    days: span,
    paid_orders: total,
    revenue: round(revenue, 0),
    identified_orders_pct: rate(known, total),
    returning_share_of_known_pct: rate(ret?.orders || 0, known),
    groups,
    daily: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    history: { online_orders_since: meta.history_from, crm: meta.crm, crm_contacts: meta.crm_contacts },
    note: `Returning = bought before this order in any channel: an earlier paid online order with the same e-mail or phone${meta.crm ? ', or a first purchase on an earlier day in the store\'s CRM (branches included)' : ''}. New = identified, no earlier purchase found. Unknown = the order has no e-mail, phone or identified session.${meta.crm ? '' : ` Without a CRM the online history starts ${meta.history_from || 'at tracking start'}, so some "new" buyers may have bought before that.`} A visitor's type is known only once they order or sign in, so conversion rate per group cannot be measured for anonymous visitors. No personal details.`,
  };
}

// Compact split for the store snapshot and the front page.
export async function customerSplit(db, { days = 7, now } = {}) {
  const c = await customersLayer(db, { days, now, limit: 1 });
  const g = (t) => c.groups?.find((x) => x.type === t) || { orders: 0, revenue: 0, avg_order: 0 };
  return {
    identified_orders_pct: c.identified_orders_pct ?? 0,
    new: { orders: g('new').orders, revenue: g('new').revenue, avg_order: g('new').avg_order },
    returning: { orders: g('returning').orders, revenue: g('returning').revenue, avg_order: g('returning').avg_order },
    returning_share_of_known_pct: c.returning_share_of_known_pct ?? 0,
  };
}

