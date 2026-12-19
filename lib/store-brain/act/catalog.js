// Catalog data quality the agents fix themselves: a few fields of the store's own
// products (products collection). Each change keeps every product's old value, and
// undo puts a value back only where nobody changed it since.
//
// Stores searched through a published Semantix module read their own product cards;
// a field change reaches that search on the module's next live-fields refresh
// (up to 12 h) or the next publish. The result says so.
import { ObjectId } from 'mongodb';
import { resolveProducts } from './search.js';

export const CATALOG_FIELDS = {
  hidden: { type: 'bool', title: 'מוסתר באתר' },
  category: { type: 'list', title: 'קטגוריות' },
  softCategory: { type: 'list', title: 'קטגוריות רכות' },
  type: { type: 'list', title: 'סוג מוצר' },
};

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function cleanCatalogValue(field, value) {
  const spec = CATALOG_FIELDS[field];
  if (!spec) throw new Error(`field must be one of ${Object.keys(CATALOG_FIELDS).join(', ')}`);
  if (spec.type === 'bool') {
    if (typeof value !== 'boolean') throw new Error(`${field} takes true or false`);
    return value;
  }
  const list = (Array.isArray(value) ? value : [value]).map((v) => String(v ?? '').trim()).filter(Boolean);
  if (!list.length || list.length > 10 || list.some((v) => v.length > 80 || /[<>{}$]/.test(v))) throw new Error(`${field} takes 1-10 short texts`);
  return [...new Set(list)];
}

// mode 'add' adds the texts to a list field, 'set' replaces it (bool fields: set).
export async function planCatalog(db, p) {
  const value = cleanCatalogValue(p.field, p.value);
  const mode = CATALOG_FIELDS[p.field].type === 'list' && p.mode === 'add' ? 'add' : 'set';
  const products = await resolveProducts(db, p.product_ids);
  const rows = await db.collection('products').find({ _id: { $in: products.map((x) => new ObjectId(x._id)) } }, { projection: { _id: 1, name: 1, [p.field]: 1 } }).toArray();
  const changes = rows.map((r) => {
    const before = r[p.field] ?? null;
    const after = mode === 'add' ? [...new Set([...(Array.isArray(before) ? before : before ? [before] : []), ...value])] : value;
    return { _id: String(r._id), name: r.name || '', before, after };
  }).filter((c) => !same(c.before, c.after));
  if (!changes.length) throw new Error(`Every product already has ${p.field} = ${JSON.stringify(value)}`);
  return { field: p.field, mode, value, changes };
}

export async function applyCatalog(db, p) {
  const plan = await planCatalog(db, p);
  const col = db.collection('products');
  for (const c of plan.changes) await col.updateOne({ _id: new ObjectId(c._id) }, { $set: { [plan.field]: c.after, updatedAt: new Date() } });
  const module = await db.collection('semantix_module').findOne({ kind: 'head' }, { projection: { slug: 1 } }).catch(() => null);
  return {
    field: plan.field, products: plan.changes.length,
    before: plan.changes.map((c) => ({ _id: c._id, name: c.name, value: c.before, set: c.after })),
    live: module ? 'in the store catalog now; the Semantix search module picks it up on its next live-fields refresh (up to 12 h)' : 'live in search now',
  };
}

export async function undoCatalog(db, result) {
  const col = db.collection('products');
  let restored = 0; const skipped = [];
  for (const b of result.before || []) {
    const _id = new ObjectId(b._id);
    const row = await col.findOne({ _id }, { projection: { [result.field]: 1, name: 1 } });
    if (!row || !same(row[result.field], b.set)) { skipped.push(b.name || b._id); continue; }
    await col.updateOne({ _id }, b.value === null ? { $unset: { [result.field]: '' } } : { $set: { [result.field]: b.value, updatedAt: new Date() } });
    restored += 1;
  }
  if (!restored) throw new Error('Nothing restored: every product was changed since the agent set it.');
  return { field: result.field, restored, skipped };
}

// What a data-quality desk looks at: products with no category, hidden products
// that are in stock and active, products missing an image or a price.
export async function catalogIssues(db, { limit = 20 } = {}) {
  const col = db.collection('products');
  const n = Math.min(50, Number(limit) || 20);
  const noCat = { $and: [{ $or: [{ category: { $size: 0 } }, { category: { $exists: false } }, { category: null }] }, { $or: [{ categories: { $size: 0 } }, { categories: { $exists: false } }] }] };
  const inStock = { $or: [{ stockStatus: 'instock' }, { stock_status: 'instock' }] };
  const proj = { projection: { _id: 1, id: 1, name: 1, category: 1, type: 1, hidden: 1, stockStatus: 1, price: 1 }, limit: n };
  const [noCategory, hiddenInStock, noImage, noPrice, counts] = await Promise.all([
    col.find({ ...noCat, ...inStock }, proj).toArray(),
    col.find({ hidden: true, ...inStock }, proj).toArray(),
    col.find({ ...inStock, $or: [{ image: { $in: [null, ''] } }, { image: { $exists: false } }] }, proj).toArray(),
    col.find({ ...inStock, $or: [{ price: { $in: [null, 0, '', '0'] } }, { price: { $exists: false } }] }, proj).toArray(),
    Promise.all([col.countDocuments({ ...noCat, ...inStock }), col.countDocuments({ hidden: true, ...inStock })]),
  ]);
  const v = (r) => ({ product_id: String(r._id), id: r.id ?? null, name: r.name, category: r.category ?? null, type: r.type ?? null, hidden: r.hidden === true });
  return {
    in_stock_without_category: { count: counts[0], sample: noCategory.map(v) },
    hidden_but_in_stock: { count: counts[1], sample: hiddenInStock.map(v), note: 'Hidden on purpose is common (gifts, parts). Unhide only with a reason: it is searched for, or the store shows it.' },
    in_stock_without_image: noImage.map(v),
    in_stock_without_price: noPrice.map(v),
    fields_you_can_fix: Object.fromEntries(Object.entries(CATALOG_FIELDS).map(([k, s]) => [k, s.title])),
  };
}
