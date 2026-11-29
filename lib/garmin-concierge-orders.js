// Verify candidate orders through the store's existing read connection. Credentials
// and order identifiers stay server-side; only financial aggregates reach clients.
const cache = new Map();
const unavailable = () => ({ status: 'unavailable' });
const cents = value => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const amount = Number(value), result = Math.round(amount * 100);
  return Number.isFinite(amount) && Number.isSafeInteger(result) ? result : null;
};
export function normalizeGarminOrder(row) {
  const total = cents(row.total), refunds = (Array.isArray(row.refunds) ? row.refunds : []).map(r => cents(r.total));
  const currency = typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency) ? row.currency : null;
  const refunded = refunds.every(n => n != null) ? refunds.reduce((sum, n) => sum + Math.abs(n), 0) : null;
  return {
    status: row.status,
    paid: ['completed', 'processing'].includes(row.status) && typeof row.date_paid === 'string' && Number.isFinite(Date.parse(row.date_paid)),
    currency,
    cents: total != null && total >= 0 && refunded != null ? Math.max(0, total - refunded) : null,
    refundedCents: refunded,
  };
}
export async function readGarminOrderVerification(client, ids, { fetchSource = fetch } = {}) {
  const unique = [...new Set(ids)].sort();
  if (!unique.length) return { status: 'ok', checkedAt: new Date().toISOString(), orders: new Map() };
  if (unique.length > 500 || unique.some(id => !/^\d+$/.test(id))) return unavailable();
  const key = unique.join(',');
  for (const [key, entry] of cache) if (entry.expires <= Date.now()) cache.delete(key);
  if (cache.has(key)) return cache.get(key).result;
  const entry = { expires: Date.now() + 60000 };
  entry.result = (async () => {
    const accounts = await client.db('users').collection('users').find({ dbName: 'garmin' }, { projection: {
      _id: 0, 'credentials.wooUrl': 1, 'credentials.wooKey': 1, 'credentials.wooSecret': 1,
    }, maxTimeMS: 5000 }).toArray();
    const config = accounts.map(row => row.credentials).find(row => row?.wooUrl && row?.wooKey && row?.wooSecret);
    if (!config) return unavailable();
    const store = new URL(config.wooUrl);
    if (store.protocol !== 'https:' || !['garmin.co.il', 'www.garmin.co.il'].includes(store.hostname) || store.username || store.password) return unavailable();
    const batches = [];
    for (let i = 0; i < unique.length; i += 100) batches.push(unique.slice(i, i + 100));
    const pages = await Promise.all(batches.map(async batch => {
      const url = new URL('/wp-json/wc/v3/orders', store.origin);
      url.search = new URLSearchParams({ include: batch.join(','), per_page: '100', status: 'any', _fields: 'id,status,currency,total,date_paid,refunds' }).toString();
      const response = await fetchSource(url, { headers: { Authorization: `Basic ${Buffer.from(`${config.wooKey}:${config.wooSecret}`).toString('base64')}` }, redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw Error('Order verification unavailable');
      const rows = await response.json();
      if (!Array.isArray(rows)) throw Error('Invalid order verification');
      return rows;
    }));
    const orders = new Map(pages.flat().filter(row => unique.includes(String(row.id))).map(row => [String(row.id), normalizeGarminOrder(row)]));
    if (orders.size !== unique.length) return unavailable();
    return { status: 'ok', checkedAt: new Date().toISOString(), orders };
  })().catch(() => unavailable());
  if (cache.size >= 6) cache.delete(cache.keys().next().value);
  cache.set(key, entry);
  return entry.result;
}
