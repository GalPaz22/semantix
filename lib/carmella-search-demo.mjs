// The search demo of Carmella's dashboard: what the Semantix engine returns right now, as the store's page would show it
// (products the site hides are left out). Read only: nothing is saved, and a trial search is marked as a preview, so it
// does not enter the shoppers' search data.
const SEARCH_URL = 'https://api.semantix-ai.com/search';
const fail = (message, status) => Object.assign(new Error(message), { status });
const amount = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const plain = v => String(v || '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const imageOf = p => { const i = p?.image || p?.images?.[0]; return typeof i === 'string' ? i : i?.src || i?.url || ''; };
const https = v => { try { const u = new URL(v); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };
const key = v => String(v).split(':').pop();

export async function searchCarmella(client, value, { request = fetch, url = SEARCH_URL } = {}) {
  const query = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!query || query.length > 200) throw fail('יש להזין חיפוש באורך של עד 200 תווים', 400);
  const store = await client.db('users').collection('users').findOne({ dbName: 'carmella', platform: 'woocommerce', apiKey: { $type: 'string' } }, { projection: { apiKey: 1 } });
  if (!store) throw fail('החיבור למנוע החיפוש אינו זמין', 503);
  const started = Date.now();
  let response, data;
  try {
    response = await request(url, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(50000),
      headers: { 'content-type': 'application/json', 'x-api-key': store.apiKey, 'x-semantix-preview': 'dashboard' },
      body: JSON.stringify({ query, modern: true, limit: 50 }) });
    if (response.ok) data = await response.json();
  } catch { /* reported below */ }
  if (!data) throw fail('מנוע החיפוש אינו זמין כרגע. נסו שוב בעוד רגע.', 502);
  const found = Array.isArray(data) ? data : Array.isArray(data.products) ? data.products : [];
  const ids = [...new Set(found.map(p => key(p.id)))];
  const rows = ids.length ? await client.db('carmella').collection('products')
    .find({ id: { $in: ids.flatMap(id => (Number.isFinite(Number(id)) ? [id, Number(id)] : [id])) } },
      { projection: { id: 1, image: 1, images: { $slice: 1 }, price: 1, regularPrice: 1, regular_price: 1, url: 1, permalink: 1, hidden: 1, notInStore: 1, catalog_visibility: 1 }, maxTimeMS: 10000 }).toArray() : [];
  // Products the store placed by hand for this exact search are results, never "similar products".
  const term = query.toLowerCase();
  const rule = await client.db('control_plane').collection('rules').findOne({ dbName: 'carmella', status: 'active', merchantQuery: { $type: 'string' }, 'condition.patterns': term }, { projection: { patch: 1 } });
  const placed = new Set((rule?.patch?.pinnedResults?.[0]?.productIds || []).map(String));
  const byId = new Map(rows.map(r => [String(r.id), r])), seen = new Set(), products = [];
  for (const p of found) {
    const id = key(p.id), row = byId.get(id);
    if (!row || seen.has(id) || row.hidden === true || row.notInStore === true || row.catalog_visibility === 'hidden') continue;
    seen.add(id);
    const price = amount(row.price ?? p.price), regular = amount(row.regularPrice ?? row.regular_price);
    products.push({ id, name: plain(p.title || p.name), price, regularPrice: regular !== null && price !== null && regular > price ? regular : null,
      image: https(imageOf(row) || imageOf(p)), url: https(row.url || row.permalink || p.url), alternative: p.matchQuality === 'alternative' && !placed.has(String(row._id)) });
  }
  return { query, products, tookMs: Date.now() - started };
}
