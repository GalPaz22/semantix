// Arranging search results for Carmella. The engine returns products her site hides (WooCommerce catalog visibility),
// and those cannot be placed, so the editor and the product picker leave them out.
import { ObjectId } from 'mongodb';
const hex = id => /^[a-f\d]{24}$/i.test(id);
const imageOf = p => { const i = p.image || p.images?.[0]; return typeof i === 'string' ? i : i?.src || i?.url || ''; };
const SHOWN = { hidden: { $ne: true }, notInStore: { $ne: true }, catalog_visibility: { $ne: 'hidden' } };
const catalog = client => client.db('carmella').collection('products');

export async function editableCarmellaLayout(client, data) {
  const products = (data.products || []).filter(p => p._id && hex(String(p._id)) && p.editable !== false);
  const rows = products.length ? await catalog(client).find({ _id: { $in: products.map(p => new ObjectId(String(p._id))) }, ...SHOWN }, { projection: { _id: 1 } }).toArray() : [];
  const shown = new Set(rows.map(r => String(r._id)));
  return { ...data, products: products.filter(p => shown.has(String(p._id))) };
}

export async function carmellaCatalog(client, value) {
  const words = String(value || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
  if (String(value || '').length > 200) throw Object.assign(new Error('חיפוש המוצר ארוך מדי'), { status: 400 });
  const like = word => new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const rows = await catalog(client).find({ ...SHOWN, ...(words.length && { $and: words.map(w => ({ $or: [{ name: like(w) }, { sku: like(w) }] })) }) },
    { projection: { id: 1, name: 1, price: 1, image: 1, images: { $slice: 1 }, stockStatus: 1, stock_status: 1, total_sales: 1 }, maxTimeMS: 10000 }).sort({ total_sales: -1, _id: 1 }).limit(50).toArray();
  return { products: rows.map(p => ({ _id: String(p._id), id: p.id, name: p.name || 'מוצר ללא שם', price: p.price ?? null, image: imageOf(p), stockStatus: p.stockStatus || p.stock_status || 'unknown' })) };
}
