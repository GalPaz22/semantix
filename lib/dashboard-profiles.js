// Customer profiles: the store's own customers (email, first name, phone) tied to the browser sessions the search
// plugin tracks. The details come from session_identities, which the search server fills from completed orders and
// signed-in accounts (dashboard-server session-identity.mjs). One profile per customer, merged by email, or by phone
// when there is no email; each profile lists what its sessions did: searches, clicks, cart, orders and concierge chats.
// A profile also carries the sold-out products it searched for that are on sale again (back_in_stock on its sessions,
// written by dashboard-server restock-watch.mjs; the flag leaves once a message about them is marked as sent).
// It also carries the sold-out products it is still waiting for (restock_watches with status 'waiting').
// Only the stores in RESTOCK_STORES show these two.

import { orderState } from './dashboard-profile-journey.js';
import { cartKey, clickKey, linkedSessions, mergeLinkedRows } from './session-links.js';

const PAGE_SIZE = 25;
const MAX_IDENTITIES = 20000;
const MAX_WATCHES = 20000;
const RECENT = 8;

// Stores whose dashboard shows profiles (Beautics: page views from plugin 1.20.0).
export const PROFILE_STORES = new Set(['garmin', 'manoVino', 'woo-beautics-shop-co-il', 'yashas-wood', 'shipi']);
export const profilesEnabled = (dbName) => PROFILE_STORES.has(dbName);
// Stores whose profiles also show the sold-out products customers wait for, and those that came back.
const RESTOCK_STORES = new Set(['manoVino']);
// Stores whose customers were imported from their mailing tool (dashboard-server messaging/import-flashy-customers.mjs →
// crm_contacts): RFM segment, purchases in branches and online, favourites, consent. Matched by e-mail, then phone.
const CRM_STORES = new Set(['manoVino', 'yashas-wood']);
const CRM_PRODUCTS = 6;
// Stores whose orders carry a payment status (thank-you is_paid, order_payment): revenue counts paid orders only.
const PAID_ONLY_STORES = new Set(['garmin']);
export const paymentReported = (dbName) => PAID_ONLY_STORES.has(dbName);

const literal = (text) => new RegExp(String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const str = (value) => (typeof value === 'string' ? value.trim() : '');
const iso = (value) => {
  const time = value instanceof Date ? +value : Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

export function profileFilter(query) {
  const q = str(query);
  if (!q) return {};
  if (q.length > 120) throw Object.assign(new Error('החיפוש ארוך מדי'), { status: 400 });
  const rx = literal(q);
  const digits = q.replace(/\D/g, '');
  return { $or: [{ email: rx }, { first_name: rx }, { phone: rx }, ...(digits.length >= 4 ? [{ phone: literal(digits) }] : [])] };
}

// Browsing (visitor_profiles, written by dashboard-server visitor-profiles.mjs from the Garmin plugin 1.4.6 beacon):
// one document per session with counters and short recent lists. A customer's sessions are merged here.
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const BROWSING_TOP = 5, BROWSING_TRAIL = 20, BROWSING_VISITS = 6, BROWSING_CLICKS = 10;
const LABELED_CLICKS = new Set(['variation', 'stock_check', 'contact', 'filter', 'info', 'compare', 'wishlist', 'coupon']);

// Taste (dashboard-server visitor-profiles.mjs): weights per dimension, stored already grown by 2^(t/21 days) from
// TASTE_EPOCH so sessions add up directly; divided by today's growth they are today's strength.
const TASTE_EPOCH = Date.UTC(2026, 11, 1), TASTE_HALF_LIFE_MS = 21 * 24 * 60 * 60 * 1000;
export const TASTE_DIMENSIONS = ['sport', 'series', 'type', 'feature', 'colour', 'material', 'size', 'audience'];
const TASTE_TOP = 4;
// Below this a value is noise (one glance): about a quarter of one short product view.
const TASTE_MIN = 0.25;

/** The strongest values per dimension, with their share of the dimension's top (0–1) and today's weight. */
export function tasteSummary(docs, now = Date.now()) {
  const g = 2 ** ((now - TASTE_EPOCH) / TASTE_HALF_LIFE_MS);
  const sums = {};
  for (const d of docs) for (const [dim, values] of Object.entries(d?.taste || {})) {
    if (!TASTE_DIMENSIONS.includes(dim)) continue;
    for (const [value, w] of Object.entries(values || {})) { sums[dim] ||= {}; sums[dim][value] = (sums[dim][value] || 0) + num(w) / g; }
  }
  const out = [];
  for (const dim of TASTE_DIMENSIONS) {
    const list = Object.entries(sums[dim] || {}).filter(([, w]) => w >= TASTE_MIN).sort((a, b) => b[1] - a[1]);
    if (!list.length) continue;
    const top = list[0][1];
    out.push({ dim, values: list.slice(0, TASTE_TOP).map(([value, w]) => ({ value, weight: Math.round(w * 10) / 10, share: Math.round((w / top) * 100) / 100 })) });
  }
  return out;
}

/** One browsing summary from a customer's visitor_profiles documents, or null when there are none. */
export function browsingSummary(docs) {
  const rows = (docs || []).filter(Boolean);
  if (!rows.length) return null;
  const products = new Map(), categories = new Map(), clicks = {}, pageTypes = {};
  let activeMs = 0, pages = 0, visits = 0, priceSum = 0, priceN = 0, priceMin = null, priceMax = null, device = '', last = 0;
  for (const d of rows) {
    activeMs += num(d.active_ms); pages += num(d.pages); visits += num(d.visits);
    const seen = Date.parse(d.last_seen) || 0;
    if (seen >= last) { last = seen; device = str(d.device) || device; }
    for (const [id, p] of Object.entries(d.products || {})) {
      const had = products.get(id) || { id, name: '', price: null, views: 0, ms: 0 };
      products.set(id, { id, name: str(p?.name) || had.name, price: p?.price != null ? num(p.price) : had.price, views: had.views + num(p?.views), ms: had.ms + num(p?.ms) });
    }
    for (const [slug, c] of Object.entries(d.categories || {})) {
      const had = categories.get(slug) || { slug, name: '', views: 0, ms: 0 };
      categories.set(slug, { slug, name: str(c?.name) || had.name, views: had.views + num(c?.views), ms: had.ms + num(c?.ms) });
    }
    for (const [k, n] of Object.entries(d.clicks || {})) clicks[k] = (clicks[k] || 0) + num(n);
    for (const [k, n] of Object.entries(d.page_types || {})) pageTypes[k] = (pageTypes[k] || 0) + num(n);
    const pv = d.price_viewed || {};
    priceSum += num(pv.sum); priceN += num(pv.n);
    if (pv.min != null) priceMin = priceMin == null ? num(pv.min) : Math.min(priceMin, num(pv.min));
    if (pv.max != null) priceMax = priceMax == null ? num(pv.max) : Math.max(priceMax, num(pv.max));
  }
  const byTime = (a, b) => b.ms - a.ms || b.views - a.views;
  const newest = (a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0);
  return {
    activeMs, pages, visits, device,
    pageTypes,
    clicks: Object.fromEntries(Object.entries(clicks).filter(([, n]) => n > 0)),
    priceRange: priceN ? { min: priceMin, max: priceMax, avg: Math.round(priceSum / priceN) } : null,
    products: [...products.values()].filter((p) => p.name).sort(byTime).slice(0, BROWSING_TOP),
    categories: [...categories.values()].filter((c) => c.name).sort((a, b) => b.views - a.views || b.ms - a.ms).slice(0, 4),
    trail: rows.flatMap((d) => d.trail || []).map((t) => ({ at: iso(t.at), type: str(t.t), path: str(t.p), name: str(t.n), ms: num(t.ms), scroll: num(t.s) }))
      .sort(newest).slice(0, BROWSING_TRAIL),
    visitsLog: rows.flatMap((d) => d.visits_log || []).map((v) => ({ at: iso(v.at), source: str(v.src) || str(v.ref) || 'direct', campaign: str(v.campaign), landing: str(v.landing), device: str(v.device) }))
      .sort(newest).slice(0, BROWSING_VISITS),
    taste: tasteSummary(rows),
    keyClicks: rows.flatMap((d) => d.recent_clicks || []).filter((c) => LABELED_CLICKS.has(c?.k) && str(c.t))
      .map((c) => ({ at: iso(c.at), kind: c.k, label: str(c.t) })).sort(newest).slice(0, BROWSING_CLICKS),
  };
}

const webLink = (value) => (/^https?:\/\//i.test(str(value)) ? str(value) : null);

/** The flagged sessions' products, one entry per product, newest restock first. */
function restockedProducts(rows) {
  const byId = new Map();
  for (const row of rows) {
    for (const item of row.back_in_stock && Array.isArray(row.back_in_stock_products) ? row.back_in_stock_products : []) {
      const id = str(String(item?.product_id ?? ''));
      const name = str(item?.name);
      if (!id || !name) continue;
      const entry = { id, name, url: webLink(item.url), query: str(item.query), searchedAt: iso(item.searched_at), restockedAt: iso(item.restocked_at) };
      const seen = byId.get(id);
      if (!seen || String(entry.searchedAt) > String(seen.searchedAt)) byId.set(id, entry);
    }
  }
  return [...byId.values()].sort((a, b) => String(b.restockedAt).localeCompare(String(a.restockedAt)));
}

/** Session → its watches that still wait for stock. */
async function waitingWatches(db) {
  const rows = await db.collection('restock_watches').find({ status: 'waiting' },
    { projection: { _id: 0, session_id: 1, product_id: 1, product_name: 1, product_url: 1, query: 1, last_searched_at: 1 }, maxTimeMS: 20000 },
  ).sort({ last_searched_at: -1 }).limit(MAX_WATCHES).toArray();
  const bySession = new Map();
  for (const row of rows) bySession.set(row.session_id, [...(bySession.get(row.session_id) || []), row]);
  return bySession;
}

/** One entry per product with its latest search, newest search first. A product flagged as back is not also waiting. */
function waitingProducts(watches, back) {
  const returned = new Set(back.map((item) => item.id));
  const byId = new Map();
  for (const watch of watches) {
    const id = str(String(watch.product_id ?? ''));
    const name = str(watch.product_name);
    if (!id || !name || returned.has(id)) continue;
    const entry = { id, name, url: webLink(watch.product_url), query: str(watch.query), searchedAt: iso(watch.last_searched_at) };
    const seen = byId.get(id);
    if (!seen || String(entry.searchedAt) > String(seen.searchedAt)) byId.set(id, entry);
  }
  return [...byId.values()].sort((a, b) => String(b.searchedAt).localeCompare(String(a.searchedAt)));
}

/** Identity rows → one profile per customer, newest activity first. */
export function mergeIdentities(rows) {
  const byKey = new Map();
  for (const row of rows) {
    const email = str(row.email).toLowerCase();
    const phone = str(row.phone);
    const key = email || phone;
    if (!key || !str(row.session_id)) continue;
    let profile = byKey.get(key);
    if (!profile) {
      profile = { key, email: email || null, firstName: null, phone: null, sources: new Set(), sessions: new Set(), orderIds: new Set(), crmIds: new Set(), firstSeen: null, lastSeen: null, rows: [] };
      byKey.set(key, profile);
    }
    profile.sessions.add(row.session_id);
    profile.rows.push(row);
    // crm_order_match: an older order given its customer from the CRM's purchase times (dashboard-server import-flashy-customers).
    if (row.source) profile.sources.add(['order', 'crm_order_match'].includes(row.source) ? 'order' : 'account');
    for (const id of row.order_ids || []) profile.orderIds.add(String(id));
    if (row.crm_contact_id) profile.crmIds.add(String(row.crm_contact_id));
    // An order's details win over an account's; otherwise the first seen value stays.
    const better = row.source === 'order';
    if (str(row.first_name) && (!profile.firstName || better)) profile.firstName = str(row.first_name);
    if (phone && (!profile.phone || better)) profile.phone = phone;
    const created = iso(row.created_at), updated = iso(row.updated_at) || created;
    if (created && (!profile.firstSeen || created < profile.firstSeen)) profile.firstSeen = created;
    if (updated && (!profile.lastSeen || updated > profile.lastSeen)) profile.lastSeen = updated;
  }
  return [...byKey.values()]
    .map(({ rows, ...p }) => ({ ...p, sources: [...p.sources], sessions: [...p.sessions], orderIds: [...p.orderIds], crmIds: [...p.crmIds], backInStock: restockedProducts(rows) }))
    .sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
}

const countBy = async (collection, sessions, extra = {}) => {
  const rows = await collection.aggregate([
    { $match: { session_id: { $in: sessions }, ...extra } },
    { $group: { _id: '$session_id', n: { $sum: 1 } } },
  ], { maxTimeMS: 20000 }).toArray();
  return new Map(rows.map((r) => [r._id, r.n]));
};
// Clicks or cart adds per browser session, with what the old plugin saw under the linked ids and the browser missed.
async function countWithLinks(collection, sessions, links, keyOf) {
  const own = links.size ? sessions.filter((s) => links.has(s)) : [];
  if (!own.length) return countBy(collection, sessions);
  const [plain, rows] = await Promise.all([
    countBy(collection, sessions.filter((s) => !links.has(s))),
    collection.find({ session_id: { $in: own.flatMap((s) => [s, ...links.get(s)]) } },
      { projection: { _id: 0, session_id: 1, product_id: 1, product_name: 1, timestamp: 1, created_at: 1, received_at: 1 }, maxTimeMS: 20000 }).toArray(),
  ]);
  for (const row of mergeLinkedRows(rows, links, keyOf)) plain.set(row.session_id, (plain.get(row.session_id) || 0) + 1);
  return plain;
}
const sum = (map, sessions) => sessions.reduce((total, s) => total + (map.get(s) || 0), 0);

const shekelText = (n) => `₪${Number(n).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`;

// One line per product: name, quantity when more than one, unit price. Stores report lines as cart_items (Garmin) or
// products (Mano Vino) or line_items (Shipi, WooCommerce paid order); a line with no name takes it from the catalog by id, and the id is shown only as a last resort.
export function orderItems(order, names = new Map()) {
  const lines = [order.cart_items, order.products, order.line_items].find((list) => Array.isArray(list) && list.length) || [];
  return lines.map((line) => {
    const id = str(String(line.product_id ?? line.id ?? ''));
    const known = names.get(id) || {};
    const name = str(line.product_name || line.name) || known.name || (id ? `מוצר ${id}` : '');
    if (!name) return '';
    const quantity = Number(line.quantity) || 1;
    const price = Number(line.price) || Number(known.price) || 0;
    return name + (quantity > 1 ? ` ×${quantity}` : '') + (price > 0 ? ` · ${shekelText(price)}` : '');
  }).filter(Boolean);
}

/** id → {name, price} for order lines that carry no name (one query per page). */
async function catalogNames(db, orders) {
  const missing = new Set();
  for (const o of orders) for (const line of (o.products || o.line_items || [])) if (!str(line.product_name || line.name) && line.product_id != null) missing.add(String(line.product_id));
  if (!missing.size) return new Map();
  const ids = [...missing].flatMap((id) => (/^\d+$/.test(id) ? [id, Number(id)] : [id]));
  const rows = await db.collection('products').find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, name: 1, price: 1 }, maxTimeMS: 20000 }).toArray().catch(() => []);
  return new Map(rows.map((r) => [String(r.id), { name: str(r.name), price: Number(r.price) || 0 }]));
}

/** A crm_contacts document → what the profile shows (no e-mail/phone: the profile has its own). */
export function crmSummary(doc, names = new Map()) {
  if (!doc) return null;
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const p = doc.purchases || {};
  const total = n(p.total), offline = n(p.offline);
  const productName = (id) => names.get(String(id))?.name || null;
  return {
    source: str(doc.source) || 'flashy',
    name: [str(doc.first_name), str(doc.last_name)].filter(Boolean).join(' ') || null,
    city: str(doc.city) || null,
    birthday: iso(doc.birthday),
    segment: str(doc.rfm?.segment) || null,
    previousSegment: str(doc.rfm?.previous_segment) || null,
    purchases: total, offline, online: total != null && offline != null ? Math.max(0, total - offline) : null,
    spent: n(p.spent), aov: n(p.aov), firstPurchase: iso(p.first_at), lastPurchase: iso(p.last_at), nextPurchase: iso(p.next_at), cycleDays: n(p.cycle_days),
    bought: (p.products || []).slice(-CRM_PRODUCTS * 2).reverse().map(productName).filter(Boolean).slice(0, CRM_PRODUCTS),
    favorite: { branch: str(doc.favorite?.branch) || null, category: str(doc.favorite?.category) || null, brand: str(doc.favorite?.brand) || null },
    cart: doc.cart?.count ? { count: n(doc.cart.count), value: n(doc.cart.value), at: iso(doc.cart.at) } : null,
    consent: { email: str(doc.consent?.email) || null, sms: str(doc.consent?.sms) || null },
    emails: { opens: n(doc.email_engagement?.opens), clicks: n(doc.email_engagement?.clicks), lastOpen: iso(doc.email_engagement?.last_open_at) },
    loyalty: doc.loyalty?.member ? { since: iso(doc.loyalty.since) } : null,
    signup: { at: iso(doc.signup?.created_at), popup: str(doc.signup?.popup) || null, list: str(doc.signup?.lists) || null, source: str(doc.signup?.source) || null },
  };
}

/** key → crm document for a page of profiles: linked id first, then e-mail, then phone (sessions newer than the last link). */
export function crmPhone(value) {
  let d = String(value ?? '').replace(/\D/g, '');
  if (d.startsWith('972') && d.length >= 11) d = '0' + d.slice(3);
  if (/^5\d{8}$/.test(d)) d = '0' + d;
  return /^0\d{8,9}$/.test(d) ? d : null;
}

async function crmFor(db, rows, segmentsOnly = false) {
  const ids = [...new Set(rows.flatMap((p) => p.crmIds || []))];
  const emails = rows.map((p) => p.email).filter(Boolean), phones = rows.map((p) => crmPhone(p.phone)).filter(Boolean);
  if (!ids.length && !emails.length && !phones.length) return new Map();
  const projection = segmentsOnly ? { email: 1, phone: 1, 'rfm.segment': 1 }
    : { session_ids: 0, order_ids: 0, viewed_products: 0, site: 0 };
  const cursor = db.collection('crm_contacts').find({ $or: [{ _id: { $in: ids } }, { email: { $in: emails } }, { phone: { $in: phones } }] },
    { projection, maxTimeMS: 20000 });
  // The segment filter runs before pagination. A failed lookup must not classify everyone as unassigned.
  const docs = segmentsOnly ? await cursor.toArray() : await cursor.limit(500).toArray().catch(() => []);
  const byId = new Map(docs.map((d) => [d._id, d])), byEmail = new Map(), byPhone = new Map();
  for (const d of docs) { if (d.email) byEmail.set(d.email, d); if (d.phone && (!byPhone.has(d.phone) || !d.email)) byPhone.set(d.phone, d); }
  const out = new Map();
  for (const p of rows) {
    const d = (p.crmIds || []).map((id) => byId.get(id)).find(Boolean) || (p.email && byEmail.get(p.email)) || (crmPhone(p.phone) && byPhone.get(crmPhone(p.phone)));
    if (d) out.set(p.key, d);
  }
  return out;
}

// Traffic sources are independent of how the profile was identified (order/account).
// Return stable categories only, never a raw referral URL or campaign parameter.
const ARRIVALS = {
  google: 'Google', facebook: 'Facebook', instagram: 'Instagram', meta: 'Meta', tiktok: 'TikTok',
  whatsapp: 'WhatsApp', youtube: 'YouTube', chatgpt: 'ChatGPT', bing: 'Bing', zap: 'Zap',
  email: 'אימייל / ניוזלטר', sms: 'SMS', direct: 'כניסה ישירה', organic: 'חיפוש אורגני',
  referral: 'הפניה מאתר אחר', campaign: 'קמפיין', app: 'אפליקציה', other: 'מקור אחר', unknown: 'לא ידוע',
};

function arrivalChannel(value) {
  const name = str(value).toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0].trim();
  if (!name || ['unknown', '(not set)', '(none)', 'none', 'admin'].includes(name)) return null;
  if (['newsletter', 'e-mail', 'mail', 'mail.google.com'].includes(name)) return 'email';
  if (['direct', '(direct)', 'typein'].includes(name)) return 'direct';
  if (/^(google[ _-]?ads|adwords|google[ _-]?shopping)$|(^|\.)google\.(com|co\.il|[a-z]{2})$|^com\.google\.android\.googlequicksearchbox$/.test(name)) return 'google';
  if (/^(fb|facebook_ads)$|(^|\.)(facebook\.com|fb\.com|fb\.me)$/.test(name)) return 'facebook';
  if (/^ig$|(^|\.)instagram\.com$/.test(name)) return 'instagram';
  if (/^(wa|wa\.me)$|(^|\.)whatsapp\.com$/.test(name)) return 'whatsapp';
  if (/^tt$|(^|\.)tiktok\.com$/.test(name)) return 'tiktok';
  if (/^youtu\.be$|(^|\.)youtube\.com$/.test(name)) return 'youtube';
  if (/(^|\.)(chatgpt\.com|chat\.openai\.com)$/.test(name)) return 'chatgpt';
  if (/(^|\.)bing\.com$/.test(name)) return 'bing';
  if (/(^|\.)zap\.co\.il$/.test(name)) return 'zap';
  if (name === 'utm') return 'campaign';
  if (name === 'mobile_app') return 'app';
  return Object.hasOwn(ARRIVALS, name) ? name : 'other';
}

const attributionFields = { 'attribution.utm_source': 1, 'attribution.source_type': 1 };
async function addArrivals(db, rows, visits, orders, { filtering = false } = {}) {
  const bySession = new Map();
  const record = (session, channel) => {
    if (!channel) return;
    if (!bySession.has(session)) bySession.set(session, new Set());
    bySession.get(session).add(channel);
  };
  for (const doc of visits) {
    for (const v of doc.visits_log || []) {
      if (!v) continue;
      const source = arrivalChannel(v.src) || arrivalChannel(v.ref);
      record(doc._id, source || (v.at && !str(v.src) && !str(v.ref) ? 'direct' : null));
    }
  }
  const orderChannel = (a) => arrivalChannel(a?.utm_source) || arrivalChannel(a?.source_type);
  const byOrder = new Map();
  const orderIds = new Set(rows.flatMap((p) => p.orderIds));
  for (const o of orders) {
    const channel = orderChannel(o.attribution);
    if (!o.order_id) { record(o.session_id, channel); continue; }
    orderIds.add(String(o.order_id));
    if (channel) byOrder.set(String(o.order_id), channel);
  }
  const missing = [...orderIds].filter((id) => !byOrder.has(id));
  if (missing.length) {
    // Only look up missing order sources. An optional backfill outage should not
    // hide the profiles list, but filtering must never silently omit customers.
    const backfill = await db.collection('tracking_events').find(
      { event_type: 'order_attribution', order_id: { $in: missing } },
      { projection: { _id: 0, order_id: 1, ...attributionFields }, maxTimeMS: 20000 },
    ).toArray().catch((error) => { if (filtering) throw error; return []; });
    for (const o of backfill) {
      const channel = orderChannel(o.attribution);
      if (channel) byOrder.set(String(o.order_id), channel);
    }
  }
  for (const o of orders) if (o.order_id) record(o.session_id, byOrder.get(String(o.order_id)));
  for (const p of rows) {
    const channels = new Set(p.sessions.flatMap((id) => [...(bySession.get(id) || [])]));
    for (const id of p.orderIds) if (byOrder.get(id)) channels.add(byOrder.get(id));
    p.arrivals = channels.size ? [...channels] : ['unknown'];
  }
}

// Apply filters to customers across all their sessions before counting or paging.
// Fetch only the additional fields needed by the selected filters.
async function selectProfiles(db, profiles, { source, contact, recent, activity, orders, segment, sort, arrival }, hasCrm, links) {
  let rows = profiles;
  if (['account', 'order'].includes(source)) rows = rows.filter((p) => p.sources.includes(source));
  if (['email', 'phone', 'both'].includes(contact)) {
    rows = rows.filter((p) => contact === 'both' ? p.email && p.phone : p[contact]);
  }
  if (['7', '30', '90', 'inactive'].includes(recent)) {
    const cutoff = new Date(Date.now() - (recent === 'inactive' ? 90 : Number(recent)) * 86400000).toISOString();
    rows = rows.filter((p) => p.lastSeen && (recent === 'inactive' ? p.lastSeen < cutoff : p.lastSeen >= cutoff));
  }
  if (rows.length && hasCrm && segment) {
    const contacts = await crmFor(db, rows, true);
    rows = rows.filter((p) => (str(contacts.get(p.key)?.rfm?.segment) || 'none') === segment);
  }
  const activities = { search: 'queries', click: 'product_clicks', cart: 'cart', chat: 'concierge_conversations' };
  if (rows.length && Object.hasOwn(activities, activity)) {
    // Searches and chats never ran under the old ids.
    const ids = (session) => (['click', 'cart'].includes(activity) ? [session, ...(links.get(session) || [])] : [session]);
    const counts = await countBy(db.collection(activities[activity]), rows.flatMap((p) => p.sessions.flatMap(ids)));
    rows = rows.filter((p) => p.sessions.flatMap(ids).some((id) => counts.has(id)));
  }
  const countOrders = ['none', 'one', 'repeat'].includes(orders) || sort === 'orders';
  if (rows.length && (arrival || countOrders)) {
    // Match the count shown in ProfileRow, including orders linked only to a session.
    const sessions = [...new Set(rows.flatMap((p) => p.sessions))];
    const [events, visits] = await Promise.all([
      db.collection('checkout_events').find(
        { session_id: { $in: sessions }, event_type: 'checkout_completed' },
        { projection: { _id: 0, session_id: 1, order_id: 1, ...(arrival ? attributionFields : {}) }, maxTimeMS: 20000 },
      ).toArray(),
      arrival ? db.collection('visitor_profiles').find({ _id: { $in: sessions } },
        { projection: { 'visits_log.src': 1, 'visits_log.ref': 1, 'visits_log.at': 1 }, maxTimeMS: 20000 }).toArray() : [],
    ]);
    if (arrival) {
      await addArrivals(db, rows, visits, events, { filtering: true });
      rows = rows.filter((p) => p.arrivals.includes(arrival));
    }
    if (countOrders) {
      const bySession = new Map();
      for (const { session_id, order_id } of events) {
        if (!order_id) continue;
        if (!bySession.has(session_id)) bySession.set(session_id, []);
        bySession.get(session_id).push(String(order_id));
      }
      const counts = new Map(rows.map((p) => [p.key, new Set([...p.orderIds, ...p.sessions.flatMap((id) => bySession.get(id) || [])]).size]));
      const count = (p) => counts.get(p.key);
      if (orders === 'none') rows = rows.filter((p) => count(p) === 0);
      if (orders === 'one') rows = rows.filter((p) => count(p) === 1);
      if (orders === 'repeat') rows = rows.filter((p) => count(p) > 1);
      if (sort === 'orders') rows.sort((a, b) => count(b) - count(a));
    }
  }
  if (sort === 'sessions') rows.sort((a, b) => b.sessions.length - a.sessions.length);
  if (sort === 'first') rows.sort((a, b) => (b.firstSeen || '').localeCompare(a.firstSeen || ''));
  return rows;
}

/** One page of profiles with their activity. */
// `restock`: 'waiting' lists only customers waiting for a product; 'back' (or '1') only those whose product returned.
export async function getDashboardProfiles(client, dbName, { query = '', page = 1, restock = '', ...filters } = {}) {
  if (!profilesEnabled(dbName)) throw Object.assign(new Error('פרופילי לקוחות אינם זמינים לחנות הזו'), { status: 404 });
  if (filters.arrival && !Object.hasOwn(ARRIVALS, filters.arrival)) throw Object.assign(new Error('מקור הגעה לא תקין'), { status: 400 });
  const pageNumber = Number(page);
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 10000) throw Object.assign(new Error('עמוד לא תקין'), { status: 400 });
  const db = client.db(dbName);
  const showRestock = RESTOCK_STORES.has(dbName);
  const identities = await db.collection('session_identities').find(
    { $and: [profileFilter(query), { $or: [{ email: { $type: 'string' } }, { phone: { $type: 'string' } }] }] },
    { projection: { _id: 0, session_id: 1, email: 1, first_name: 1, phone: 1, source: 1, order_ids: 1, created_at: 1, updated_at: 1, crm_contact_id: 1, ...(showRestock ? { back_in_stock: 1, back_in_stock_products: 1 } : {}) }, maxTimeMS: 20000 },
  ).sort({ updated_at: -1 }).limit(MAX_IDENTITIES).toArray();
  const hasCrm = CRM_STORES.has(dbName);
  const customers = mergeIdentities(identities);
  const customerOf = new Map(customers.flatMap((p) => p.sessions.map((session) => [session, p.key])));
  const links = await linkedSessions(db, dbName, [...customerOf.keys()], (session) => customerOf.get(session));
  const [merged, watches] = await Promise.all([
    selectProfiles(db, customers, filters, hasCrm, links),
    showRestock ? waitingWatches(db) : new Map(),
  ]);
  const matching = merged.map((p) => {
    const backInStock = showRestock ? p.backInStock : [];
    return { ...p, backInStock, waiting: waitingProducts(p.sessions.flatMap((s) => watches.get(s) || []), backInStock) };
  });
  const lists = { back: matching.filter((p) => p.backInStock.length), waiting: matching.filter((p) => p.waiting.length) };
  const restockCounts = showRestock ? { back: lists.back.length, waiting: lists.waiting.length } : null;
  // Filtered after merging, so a shown profile keeps the activity of all its sessions.
  const filter = !showRestock || !restock ? null : restock === 'waiting' ? 'waiting' : 'back';
  const all = filter ? lists[filter] : matching;
  const pageRows = all.slice((pageNumber - 1) * PAGE_SIZE, pageNumber * PAGE_SIZE);
  const sessions = [...new Set(pageRows.flatMap((p) => p.sessions))];

  const empty = new Map();
  const [searches, clicks, carts, recentSearches, orders, conversations, browsing] = sessions.length ? await Promise.all([
    countBy(db.collection('queries'), sessions),
    countWithLinks(db.collection('product_clicks'), sessions, links, clickKey),
    countWithLinks(db.collection('cart'), sessions, links, cartKey),
    // Per session, so one busy session cannot crowd the others out.
    Promise.all(sessions.map((session) => db.collection('queries').find({ session_id: session }, { projection: { _id: 0, session_id: 1, query: 1 }, maxTimeMS: 20000 })
      .sort({ _id: -1 }).limit(20).toArray())).then((lists) => lists.flat()),
    db.collection('checkout_events').find({ session_id: { $in: sessions }, event_type: 'checkout_completed' },
      { projection: { _id: 0, session_id: 1, event_type: 1, source: 1, is_paid: 1, order_status: 1, order_id: 1, order_total: 1, total_price: 1, currency: 1, cart_items: 1, products: 1, line_items: 1, created_at: 1, timestamp: 1, ...attributionFields }, maxTimeMS: 20000 })
      .sort({ _id: -1 }).limit(500).toArray(),
    db.collection('concierge_conversations').find({ session_id: { $in: sessions } },
      { projection: { _id: 0, conversation_id: 1, session_id: 1, query: 1, created_at: 1, updated_at: 1, turns: 1, transcript: { $slice: 1 } }, maxTimeMS: 20000 })
      .sort({ updated_at: -1 }).limit(500).toArray(),
    db.collection('visitor_profiles').find({ _id: { $in: sessions } }, { maxTimeMS: 20000 }).toArray().catch(() => []),
  ]) : [empty, empty, empty, [], [], [], []];

  const [crmDocs] = await Promise.all([
    hasCrm ? crmFor(db, pageRows) : new Map(),
    !filters.arrival && addArrivals(db, pageRows, browsing, orders),
  ]);
  const names = await catalogNames(db, [...orders, ...[...crmDocs.values()].map((d) => ({ products: (d.purchases?.products || []).slice(-CRM_PRODUCTS * 2).map((id) => ({ product_id: id })) }))]);
  // Payment status per order (thank-you is_paid, Garmin plugin 1.4.7 order_payment): revenue counts paid orders only.
  const orderIds = [...new Set(orders.map((o) => String(o.order_id || '')).filter(Boolean))];
  const payments = orderIds.length ? await db.collection('tracking_events').find({ order_id: { $in: orderIds }, event_type: { $in: ['order_payment', 'order_attribution'] } },
    { projection: { _id: 0, order_id: 1, event_type: 1, payment_state: 1, order_status: 1, timestamp: 1, created_at: 1 }, maxTimeMS: 20000 }).toArray().catch(() => []) : [];
  const reports = new Map();
  for (const row of [...orders, ...payments]) { const id = String(row.order_id || ''); if (id) reports.set(id, [...(reports.get(id) || []), row]); }
  const statusOf = (id) => orderState(reports.get(id) || []).status;

  const profiles = pageRows.map((p) => {
    const own = new Set(p.sessions);
    const seenOrders = new Set();
    const profileOrders = orders.filter((o) => own.has(o.session_id)).filter((o) => {
      const id = String(o.order_id || '');
      if (!id || seenOrders.has(id)) return false;
      seenOrders.add(id); return true;
    }).map((o) => ({
      id: String(o.order_id),
      total: Number(o.order_total ?? o.total_price) || 0,
      currency: str(o.currency) || 'ILS',
      at: iso(o.created_at) || iso(o.timestamp),
      items: orderItems(o, names).slice(0, 12),
      status: PAID_ONLY_STORES.has(dbName) ? statusOf(String(o.order_id)) : null,
    }));
    for (const id of p.orderIds) if (!seenOrders.has(id)) profileOrders.push({ id, total: null, currency: 'ILS', at: null, items: [] });
    const seenQueries = new Set();
    const lastSearches = recentSearches.filter((r) => own.has(r.session_id)).map((r) => str(r.query)).filter((q) => {
      if (!q || seenQueries.has(q)) return false;
      seenQueries.add(q); return true;
    }).slice(0, RECENT);
    const chats = conversations.filter((c) => own.has(c.session_id)).map((c) => ({
      id: c.conversation_id,
      at: iso(c.updated_at) || iso(c.created_at),
      turns: typeof c.turns === 'number' ? c.turns : 0,
      preview: str(c.transcript?.[0]?.message) || str(c.query),
    }));
    return {
      key: p.key,
      email: p.email,
      firstName: p.firstName,
      phone: p.phone,
      sources: p.sources,
      arrivals: p.arrivals,
      firstSeen: p.firstSeen,
      lastSeen: p.lastSeen,
      sessions: p.sessions.length,
      activity: { searches: sum(searches, p.sessions), clicks: sum(clicks, p.sessions), cart: sum(carts, p.sessions), orders: profileOrders.length, conversations: chats.length },
      // Garmin reports payment status: only paid orders count. Other stores have no payment reports yet: every order.
      revenue: profileOrders.filter((o) => !PAID_ONLY_STORES.has(dbName) || o.status === 'paid').reduce((total, o) => total + (o.total || 0), 0),
      // Orders whose payment was never reported (thank-you events before the Garmin plugin 1.4.5): shown apart.
      unverifiedRevenue: PAID_ONLY_STORES.has(dbName) ? profileOrders.filter((o) => ['thank-you', 'unconfirmed', 'pending'].includes(o.status)).reduce((total, o) => total + (o.total || 0), 0) : 0,
      lastSearches,
      orders: profileOrders,
      conversations: chats,
      backInStock: p.backInStock,
      waiting: p.waiting,
      browsing: browsingSummary(browsing.filter((d) => own.has(d._id))),
      crm: crmSummary(crmDocs.get(p.key), names),
    };
  });
  return { hasCrm, arrivalOptions: ARRIVALS, restockCounts, page: pageNumber, pageSize: PAGE_SIZE, total: all.length, totalPages: Math.max(1, Math.ceil(all.length / PAGE_SIZE)), profiles };
}
