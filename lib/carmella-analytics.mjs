import { summarizeFailed } from './carmella-failed-searches.mjs';

export function summarize(rows) {
  const terms = new Map();
  let total = 0, complex = 0;
  for (const row of rows) {
    const query = row.query.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!query) continue;
    total += row.count;
    complex += row.complex;
    const term = terms.get(query) || { query, count: 0, complex: 0 };
    term.count += row.count;
    term.complex += row.complex;
    terms.set(query, term);
  }
  return { total, complex, unique: terms.size, top: [...terms.values()].sort((a,b) => b.count - a.count).slice(0, 25) };
}

export async function carmellaReport(client, days) {
  const db = client.db('carmella');
  const window = { $gte: new Date(Date.now() - days * 86400000), $lte: new Date() };
  const [rows, funnel, misses] = await Promise.all([
    db.collection('queries').aggregate([
      { $match: { timestamp: window, query: { $type: 'string' } } },
      { $group: {
        _id: { query: '$query', arm: '$ab_tests.semantix_takeover' },
        count: { $sum: 1 }, complex: { $sum: { $cond: [{ $in: ['$isComplex', [true, 'true']] }, 1, 0] } }
      } },
      { $project: { _id: 0, query: '$_id.query', arm: '$_id.arm', count: 1, complex: 1 } }
    ], { maxTimeMS: 15000 }).toArray(),
    readConversions(db, window),
    db.collection('zero_searches').find({ last_seen: window, source: 'shadow', query: { $type: 'string' } },
      { projection: { _id: 0, query: 1, last_seen: 1, session_id: 1, hits: 1 }, maxTimeMS: 10000 }).toArray()
  ]);
  // Each frequent search with the product its measured searches opened most, within the same group.
  const withProduct = (summary, groups) => ({ ...summary, top: summary.top.map(row => {
    const product = topProduct(groups.flatMap(g => g.clicked.get(row.query) || []));
    return product ? { ...row, product } : row;
  }) });
  const arms = ['native', 'semantix'].map((key, i) => withProduct(summarize(rows.filter(r => r.arm === key)), [funnel[i]]));
  return { ...withProduct(summarize(rows), funnel), arms, funnel: funnel.map(({ clicked, ...group }) => group),
    // Every search answered by the store itself, also when the split's answer came late (native:fallback).
    failed: summarizeFailed(misses, rows.reduce((sum, r) => /^native(:|$)/.test(r.arm || '') ? sum + r.count : sum, 0)) };
}

// The most clicked product among measured searches: a product counts once per search; on a tie the latest click wins.
export function topProduct(clicks) {
  const byId = new Map();
  for (const click of clicks) {
    const p = byId.get(click.id) || { id: click.id, clicks: 0, at: -Infinity };
    p.clicks++;
    if (click.at >= p.at) Object.assign(p, { at: click.at, name: click.name || p.name, url: click.url });
    byId.set(click.id, p);
  }
  const best = [...byId.values()].sort((a, b) => b.clicks - a.clicks || b.at - a.at)[0];
  return best ? { id: best.id, name: best.name || 'מוצר ללא שם', url: best.url, clicks: best.clicks } : null;
}
const productUrl = value => { try { const u = new URL(value); return u.protocol === 'https:' ? u.origin + u.pathname : ''; } catch { return ''; } };

const arm = row => row.ab_tests?.semantix_takeover;
const time = row => +new Date(row.timestamp || row.created_at);
const identity = row => {
  const ids = [row.session_id || row.sessionId, row.visit_id, row.search_id];
  return ids.every(v => typeof v === 'string' && v.trim()) ? JSON.stringify(ids) : null;
};

export function conversions(searches, clicks, carts, orders) {
  const index = new Map();
  for (const row of searches) {
    const key = identity(row);
    if (!key || !row.query?.trim()) continue;
    const prior = index.get(key);
    if (prior && (prior.query !== row.query || prior.arm !== arm(row))) {
      prior.conflict = true;
      continue;
    }
    if (!prior || time(row) < prior.start) {
      index.set(key, { ...prior, query: row.query, arm: arm(row), start: time(row) });
    }
  }
  function match(event) {
    const search = index.get(identity(event));
    if (search && !search.conflict && search.arm === arm(event) && time(event) >= search.start) return search;
  }
  for (const event of clicks) {
    const search = match(event);
    if (!search || event.interaction_type !== 'click' || event.search_link === 'none') continue;
    search.click = true;
    const id = event.product_id == null ? '' : String(event.product_id).split(':').pop();
    if (!id) continue;
    search.products ||= new Map();
    if (!search.products.has(id)) search.products.set(id, { id, name: event.product_name, url: productUrl(event.product_url), at: time(event) });
  }
  for (const event of carts) {
    const search = match(event);
    if (search && event.event_type === 'add_to_cart' && event.search_link !== 'none') search.cart = true;
  }
  const unique = new Map();
  for (const event of orders) {
    if (event.event_type !== 'checkout_completed' || !event.order_id) continue;
    const id = String(event.order_id);
    const search = match(event);
    unique.set(id, unique.has(id) && unique.get(id) !== search ? null : search);
  }
  for (const search of unique.values()) if (search) search.purchase = true;
  const rows = [...index.values()].filter(r => !r.conflict && ['native','semantix'].includes(r.arm));
  function counts(list, ordersAvailable) {
    return { total: list.length, click: list.filter(r => r.click).length,
      cart: list.filter(r => r.cart).length, purchase: ordersAvailable ? list.filter(r => r.purchase).length : null };
  }
  return ['native','semantix'].map(key => {
    const list = rows.filter(r => r.arm === key);
    const ordersAvailable = list.some(r => r.purchase);
    const terms = new Map();
    let first = Infinity, last = -Infinity;
    for (const row of list) {
      first = Math.min(first, row.start);
      last = Math.max(last, row.start);
      const query = row.query.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!terms.has(query)) terms.set(query, []);
      terms.get(query).push(row);
    }
    const clicked = new Map([...terms].map(([query, events]) => [query, events.flatMap(r => [...(r.products?.values() || [])])]));
    const converted = [...terms].map(([query, events]) => ({query, ...counts(events, ordersAvailable), product: topProduct(clicked.get(query))}))
      .filter(r => r.click || r.cart || r.purchase)
      .sort((a,b) => b.purchase - a.purchase || b.cart - a.cart || b.click - a.click);
    return { ...counts(list, ordersAvailable), first: list.length ? first : null, last: list.length ? last : null, converted, clicked };
  });
}

async function readConversions(db, window) {
  const iso = { $gte: window.$gte.toISOString(), $lte: window.$lte.toISOString() };
  const projection = { _id: 0, session_id: 1, sessionId: 1, visit_id: 1, search_id: 1,
    'ab_tests.semantix_takeover': 1, timestamp: 1, created_at: 1, event_type: 1,
    interaction_type: 1, search_link: 1, order_id: 1, query: 1, product_id: 1, product_name: 1, product_url: 1 };
  const read = (name, filter) => db.collection(name).find({
    $or: [{timestamp: window}, {timestamp: iso}, {created_at: window}, {created_at: iso}],
    ...filter
  }, { projection, maxTimeMS: 15000 }).toArray();
  const linked = { search_id: { $type: 'string' } };
  return conversions(...await Promise.all([
    read('queries', { ...linked, query: { $type: 'string' } }),
    read('product_clicks', linked), read('cart', linked),
    read('checkout_events', { event_type: 'checkout_completed' })
  ]));
}
