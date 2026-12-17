// Search changes the agents make themselves: rules in control_plane.rules, the same
// collection the merchant's arrangement screen and the search optimizer write.
// Every engine (search-mongo and the tenant modules through merchandiseV2) reads
// active rules from Mongo every 15 s, so a rule is live within 15 s and gone within
// 15 s of being disabled. Agent rules carry source 'store_brain' and no
// merchantQuery, so the merchant's screen neither shows nor deletes them, and an
// agent never touches a merchant rule.
import { ObjectId } from 'mongodb';

const RULES = ['control_plane', 'rules'];
export const SOURCE = 'store_brain';
export const DEFAULT_KEEP_DAYS = 30;
const DEMOTE_BOOST = -1000;

export const term = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const rulesOf = (db) => db.client.db(RULES[0]).collection(RULES[1]);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function cleanQueries(input) {
  const list = (Array.isArray(input) ? input : String(input ?? '').split(',')).map(term).filter(Boolean);
  const out = [...new Set(list)];
  if (out.length > 20 || out.some((q) => q.length > 200)) throw new Error('Up to 20 queries, 200 characters each');
  return out;
}

// Store ids, SKUs or Mongo ids → products of this store. Unknown ids are an error:
// an agent must not pin what it did not find with product_lookup.
export async function resolveProducts(db, ids, { visibleOnly = false } = {}) {
  const raw = [...new Set((Array.isArray(ids) ? ids : String(ids ?? '').split(',')).map((v) => String(v).trim()).filter(Boolean))];
  if (!raw.length) throw new Error('product_ids is empty');
  if (raw.length > 30) throw new Error('At most 30 products per action');
  const oids = raw.filter((v) => /^[a-f\d]{24}$/i.test(v)).map((v) => new ObjectId(v));
  const nums = raw.map(Number).filter(Number.isFinite);
  const rows = await db.collection('products').find(
    { $or: [{ _id: { $in: oids } }, { id: { $in: [...raw, ...nums] } }, { sku: { $in: raw } }] },
    { projection: { _id: 1, id: 1, sku: 1, name: 1, hidden: 1, stockStatus: 1, stock_status: 1 } },
  ).toArray();
  const found = raw.map((v) => rows.find((r) => String(r._id) === v.toLowerCase() || String(r.id) === v || r.sku === v));
  const missing = raw.filter((_, i) => !found[i]);
  if (missing.length) throw new Error(`Not in this store's catalog: ${missing.join(', ')}. Find them with product_lookup first.`);
  const products = [...new Map(found.map((r) => [String(r._id), r])).values()];
  if (visibleOnly) {
    const hidden = products.filter((p) => p.hidden === true);
    if (hidden.length) throw new Error(`Hidden in the store, cannot be pinned: ${hidden.map((p) => p.name).join(', ')}`);
  }
  return products.map((p) => ({ _id: String(p._id), id: p.id ?? null, name: p.name || '', stock: p.stockStatus || p.stock_status || null }));
}

// A query the merchant arranged by hand belongs to the merchant.
async function merchantOwns(db, dbName, queries) {
  const [rules, account] = await Promise.all([
    rulesOf(db).find({ dbName, merchantQuery: { $type: 'string' }, status: 'active' }, { projection: { condition: 1, merchantQuery: 1 } }).toArray(),
    db.client.db('users').collection('users').findOne({ dbName, 'credentials.pinnedResults.0': { $exists: true } }, { projection: { 'credentials.pinnedResults': 1 } }),
  ]);
  const exact = new Set(rules.flatMap((r) => (r.condition?.patterns?.length ? r.condition.patterns : [r.merchantQuery]).map(term)));
  const contains = (account?.credentials?.pinnedResults || []).filter((r) => r.enabled !== false).flatMap((r) => String(r.query || '').split(',').map(term)).filter(Boolean);
  return queries.filter((q) => exact.has(q) || contains.some((c) => q.includes(c)));
}

function ruleFor(kind, p, products) {
  const ids = products.map((x) => x._id);
  const condition = p.queries?.length ? { mode: 'queryMatch', patterns: p.queries, matchType: 'exact' } : null;
  switch (kind) {
    case 'search_pin': return { condition, patch: { pinnedResults: p.queries.map((query) => ({ query, productIds: ids, enabled: true, matchType: 'exact' })) } };
    case 'search_hide': return { condition, patch: { excludedProductIds: ids } };
    case 'search_demote': return { condition, patch: { productBoosts: Object.fromEntries(ids.map((id) => [id, DEMOTE_BOOST])) } };
    case 'search_category': return { condition, patch: { categoryAssociation: { categories: p.categories, limit: Math.max(1, Math.min(12, Number(p.limit) || 5)) } } };
    default: throw new Error(`Not a search kind: ${kind}`);
  }
}

// Check everything and return what will be written, without writing. Used both
// when an agent acts and when a person approves later (the catalog may change).
export async function planSearchRule(db, dbName, kind, p) {
  const queries = p.queries ? cleanQueries(p.queries) : [];
  if (kind !== 'search_hide' && !queries.length) throw new Error(`${kind} needs queries`);
  if (kind === 'search_category') {
    const categories = [...new Set((p.categories || []).map((c) => String(c).trim()).filter(Boolean))].slice(0, 5);
    if (!categories.length) throw new Error('search_category needs categories');
    const n = await db.collection('products').countDocuments({ category: { $in: categories }, hidden: { $ne: true } });
    if (!n) throw new Error(`No visible products in ${categories.join(', ')} (Semantix category names, as product_lookup shows them).`);
    p = { ...p, categories };
  }
  if (kind !== 'search_hide') {
    const owned = await merchantOwns(db, dbName, queries);
    if (owned.length) throw new Error(`The merchant arranged these searches by hand; leave them: ${owned.join(', ')}`);
  }
  const products = kind === 'search_category' ? [] : await resolveProducts(db, p.product_ids, { visibleOnly: kind === 'search_pin' });
  return { queries, products, ...ruleFor(kind, { ...p, queries }, products) };
}

export async function applySearchRule(db, dbName, kind, p, { actionId, keepDays } = {}) {
  const plan = await planSearchRule(db, dbName, kind, p);
  const days = Math.max(1, Math.min(90, Number(keepDays) || DEFAULT_KEEP_DAYS));
  const now = new Date();
  const label = plan.queries.length ? plan.queries.slice(0, 3).join(', ') : 'כל החיפושים';
  const doc = {
    dbName, source: SOURCE, kind, action_id: actionId || null, name: `סוכן: ${kind.replace('search_', '')} · ${label}`,
    condition: plan.condition, patch: plan.patch, status: 'active', createdAt: now, updatedAt: now, expiresAt: new Date(+now + days * 86400000),
  };
  const { insertedId } = await rulesOf(db).insertOne(doc);
  return {
    rule_id: String(insertedId), queries: plan.queries, products: plan.products.map(({ _id, name, stock }) => ({ _id, name, stock })),
    expires_at: doc.expiresAt, live_within_seconds: 15,
  };
}

export async function disableSearchRule(db, dbName, ruleId, why = 'undo') {
  const res = await rulesOf(db).updateOne(
    { _id: new ObjectId(ruleId), dbName, source: SOURCE, status: 'active' },
    { $set: { status: 'disabled', disabledAt: new Date(), disabledWhy: why, updatedAt: new Date() } },
  );
  return { rule_id: ruleId, disabled: res.modifiedCount === 1 };
}

// Rules shaping search right now: the merchant's and the agents'.
export async function listSearchRules(db, dbName) {
  const rows = await rulesOf(db).find({ dbName, status: 'active' }, { projection: { name: 1, source: 1, kind: 1, condition: 1, patch: 1, merchantQuery: 1, expiresAt: 1, action_id: 1 } }).limit(200).toArray();
  return rows.map((r) => ({
    rule_id: String(r._id), owner: r.source === SOURCE ? 'agent' : r.merchantQuery ? 'merchant' : 'optimizer', name: r.name, kind: r.kind || null,
    queries: r.condition?.patterns || null, pins: r.patch?.pinnedResults?.[0]?.productIds?.length || 0, hidden: r.patch?.excludedProductIds?.length || 0,
    demoted: Object.keys(r.patch?.productBoosts || {}).length, category: r.patch?.categoryAssociation?.categories || null,
    expires_at: r.expiresAt || null, action_id: r.action_id || null,
  }));
}

export async function expireSearchRules(db, dbName, now = new Date()) {
  const res = await rulesOf(db).updateMany({ dbName, source: SOURCE, status: 'active', expiresAt: { $lte: now } }, { $set: { status: 'disabled', disabledAt: now, disabledWhy: 'expired', updatedAt: now } });
  return res.modifiedCount || 0;
}

// What shoppers did with these searches between from and to: searches, clicks and
// adds to cart that the store tagged with the search. Used before and after a rule.
export async function queryOutcome(db, queries, from, to) {
  if (!queries?.length) return null;
  const rx = queries.map((q) => new RegExp(`^\\s*${esc(q).replace(/ /g, '\\s+')}\\s*$`, 'i'));
  const win = (field) => ({ [field]: { $gte: from, $lt: to } });
  const [searches, clicks, adds] = await Promise.all([
    db.collection('queries').countDocuments({ ...win('timestamp'), query: { $in: rx } }).catch(() => 0),
    db.collection('product_clicks').countDocuments({ ...win('timestamp'), search_query: { $in: rx } }).catch(() => 0),
    db.collection('cart').countDocuments({ ...win('created_at'), search_query: { $in: rx } }).catch(() => 0),
  ]);
  const days = Math.max(1, (to - from) / 86400000);
  const pct = (a) => (searches ? Math.round((1000 * a) / searches) / 10 : 0);
  return { days: Math.round(days * 10) / 10, searches, clicks, adds, searches_per_day: Math.round((10 * searches) / days) / 10, click_pct: pct(clicks), add_pct: pct(adds) };
}
