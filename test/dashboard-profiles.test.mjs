import test from 'node:test';
import assert from 'node:assert/strict';
import { browsingSummary, tasteSummary, getDashboardProfiles, mergeIdentities, profileFilter, orderItems } from '../lib/dashboard-profiles.js';

const at = (h) => new Date(Date.UTC(2026, 10, 16, h));

test('identities merge into one profile per customer; an order wins over an account', () => {
  const profiles = mergeIdentities([
    { session_id: 's1', email: 'Dana@Example.com', first_name: 'דנה', source: 'account', created_at: at(8), updated_at: at(9) },
    { session_id: 's2', email: 'dana@example.com', first_name: 'דנה כהן', phone: '0501234567', source: 'order', order_ids: ['77'], created_at: at(10), updated_at: at(11) },
    { session_id: 's3', phone: '0529999999', source: 'account', created_at: at(7), updated_at: at(7) },
    { session_id: '', email: 'ghost@example.com' },
  ]);
  assert.equal(profiles.length, 2);
  const [dana, phoneOnly] = profiles;
  assert.equal(dana.email, 'dana@example.com');
  assert.deepEqual(dana.sessions, ['s1', 's2']);
  assert.equal(dana.firstName, 'דנה כהן');
  assert.equal(dana.phone, '0501234567');
  assert.deepEqual(dana.orderIds, ['77']);
  assert.equal(dana.firstSeen, at(8).toISOString());
  assert.equal(dana.lastSeen, at(11).toISOString());
  assert.equal(phoneOnly.key, '0529999999');
});

test('search is literal and finds a phone however it is typed', () => {
  assert.deepEqual(profileFilter(''), {});
  const or = profileFilter('050-123').$or;
  assert.ok(or.some((c) => c.phone?.test('0501234567')));
  assert.ok(!or.some((c) => c.email?.test('anything')), 'not a regex');
  assert.throws(() => profileFilter('x'.repeat(121)));
});

function fakeClient(data, dbName = 'garmin') {
  const pick = (rows, filter) => rows.filter((r) => {
    const s = filter?.session_id?.$in;
    if (s && !s.includes(r.session_id)) return false;
    if (filter?.event_type && r.event_type !== filter.event_type) return false;
    if (filter?.status && r.status !== filter.status) return false;
    return true;
  });
  const cursor = (rows) => ({ sort: () => cursor(rows), limit: (n) => cursor(rows.slice(0, n)), toArray: async () => rows });
  const collection = (name) => ({
    find: (filter) => cursor(pick(data[name] || [], filter)),
    aggregate: (stages) => ({ toArray: async () => {
      const counts = new Map();
      for (const r of pick(data[name] || [], stages[0].$match)) counts.set(r.session_id, (counts.get(r.session_id) || 0) + 1);
      return [...counts].map(([_id, n]) => ({ _id, n }));
    } }),
  });
  return { db: (name) => { assert.equal(name, dbName); return { collection }; } };
}

test('a profile carries its sessions\' searches, orders and concierge chats, and only Garmin has profiles', async () => {
  const client = fakeClient({
    session_identities: [{ session_id: 'sess-a', email: 'dana@example.com', first_name: 'דנה', source: 'order', order_ids: ['500'], created_at: at(9), updated_at: at(10) }],
    queries: [{ session_id: 'sess-a', query: 'forerunner 265' }, { session_id: 'sess-a', query: 'forerunner 265' }, { session_id: 'sess-x', query: 'other' }],
    product_clicks: [{ session_id: 'sess-a' }],
    cart: [{ session_id: 'sess-a' }],
    checkout_events: [
      { session_id: 'sess-a', event_type: 'checkout_completed', source: 'woocommerce_thankyou', is_paid: true, order_id: '500', order_total: 1699, cart_items: [{ product_name: 'Forerunner 265' }], created_at: at(10) },
      { session_id: 'sess-a', event_type: 'checkout_completed', source: 'woocommerce_thankyou', is_paid: false, order_status: 'failed', order_id: '501', order_total: 900, created_at: at(10) },
      { session_id: 'sess-a', event_type: 'checkout_completed', source: 'woocommerce_thankyou', order_id: '502', order_total: 300, created_at: at(8) },
    ],
    concierge_conversations: [{ session_id: 'sess-a', conversation_id: 'cnv1', turns: 2, transcript: [{ message: 'מה ההבדל בין 265 ל-965?' }], updated_at: at(9) }],
  });
  const result = await getDashboardProfiles(client, 'garmin', {});
  assert.equal(result.total, 1);
  const [p] = result.profiles;
  assert.deepEqual(p.activity, { searches: 2, clicks: 1, cart: 1, orders: 3, conversations: 1 });
  assert.deepEqual(p.lastSearches, ['forerunner 265']);
  // Only the paid order counts; the failed one never, the one without a payment report apart.
  assert.equal(p.revenue, 1699);
  assert.equal(p.unverifiedRevenue, 300);
  assert.deepEqual(p.orders.map((o) => o.status), ['paid', 'failed', 'thank-you']);
  assert.equal(p.orders[0].items[0], 'Forerunner 265');
  assert.equal(p.conversations[0].preview, 'מה ההבדל בין 265 ל-965?');
  assert.ok(!JSON.stringify(result).includes('sess-a'), 'session ids stay internal');
  await assert.rejects(getDashboardProfiles(client, 'steimatzky', {}), /אינם זמינים/);
  await assert.rejects(getDashboardProfiles(client, 'garmin', { page: '0' }));
});

test('orders are deduplicated across sessions, then filtered and sorted before pagination', async () => {
  const identities = Array.from({ length: 30 }, (_, i) => ({ session_id: String(i), email: i + '@example.com', order_ids: [String(i)] }));
  identities.push({ session_id: 'more', email: '29@example.com' }, { session_id: 'empty', phone: '0500000000' });
  const client = fakeClient({
    session_identities: identities,
    checkout_events: ['29', '30', '30'].map((order_id) => ({ session_id: 'more', event_type: 'checkout_completed', order_id })),
    cart: [{ session_id: '29' }],
  });
  const list = (filters) => getDashboardProfiles(client, 'garmin', filters);
  const result = await list({ orders: 'repeat', activity: 'cart', contact: 'email' });
  assert.equal(result.total, 1);
  assert.equal(result.profiles[0].activity.orders, 2);
  assert.equal((await list({ sort: 'orders' })).profiles[0].email, '29@example.com');
  assert.equal((await list({ orders: 'none' })).total, 1);
  const single = await list({ orders: 'one', page: 2 });
  assert.equal(single.total, 29);
  assert.equal(single.profiles.length, 4);
  assert.equal(single.totalPages, 2);
});

test('activity, identification, recency and contact filters operate on the merged customer', async () => {
  const client = fakeClient({
    session_identities: [
      { session_id: 'a', email: 'a@example.com', source: 'account', updated_at: new Date() },
      { session_id: 'b', email: 'a@example.com', phone: '0501234567', source: 'order', updated_at: new Date(0) },
      { session_id: 'c', email: 'c@example.com', source: 'account', updated_at: new Date(0) },
    ],
    concierge_conversations: [{ session_id: 'b', conversation_id: 'chat' }],
    queries: [{ session_id: 'c', query: 'abc' }],
  });
  const list = (filters) => getDashboardProfiles(client, 'garmin', filters);
  const { profiles, hasCrm } = await list({ source: 'account', recent: '7', contact: 'both', activity: 'chat' });
  assert.equal(hasCrm, false);
  assert.deepEqual(profiles.map((p) => p.sessions), [2]);
  assert.equal((await list({ activity: 'search', recent: 'inactive' })).total, 1);
  assert.equal((await list({ activity: 'search', recent: '7' })).total, 0);
  assert.equal((await list({ activity: 'click' })).total, 0);
  assert.equal((await list({ segment: 'champions' })).total, 2);
});

test('CRM segments use the same match priority as profile cards and combine with stock filters', async () => {
  const client = fakeClient({
    session_identities: [
      { session_id: 'a', email: 'a@example.com', crm_contact_id: 'linked' },
      { session_id: 'b', email: 'b@example.com' },
      { session_id: 'c', phone: '0501234567' },
    ],
    crm_contacts: [
      { _id: 'linked', rfm: { segment: 'champions' } },
      { _id: 'email', email: 'a@example.com', rfm: { segment: 'at_risk' } },
      { _id: 'phone', phone: '0501234567', rfm: { segment: 'at_risk' } },
    ],
    restock_watches: [{ session_id: 'a', status: 'waiting', product_id: '22', product_name: 'item' }],
  }, 'manoVino');
  const list = (filters) => getDashboardProfiles(client, 'manoVino', filters);
  const page = await list({ segment: 'champions', restock: 'waiting' });
  assert.equal(page.hasCrm, true);
  assert.equal(page.restockCounts.waiting, 1);
  assert.equal(page.profiles[0].crm.segment, 'champions');
  assert.equal((await list({ segment: 'at_risk' })).total, 1);
  assert.equal((await list({ segment: 'none' })).profiles[0].email, 'b@example.com');
});

test('arrived from matches any recorded visit across merged sessions before paging, independently of identification', async () => {
  const client = fakeClient({
    session_identities: [
      ...Array.from({ length: 26 }, (_, i) => ({ session_id: 'n' + i, email: i + '@example.com' })),
      { session_id: 'one', email: 'shopper@example.com', source: 'account' },
      { session_id: 'two', email: 'shopper@example.com', source: 'order', order_ids: ['1'] },
    ],
    visitor_profiles: [
      { _id: 'one', visits_log: [{ at: at(1), ref: 'www.google.co.il' }, { at: at(2), src: 'GOOGLE' }] },
      { _id: 'two', visits_log: [{ at: at(3), src: 'IG', ref: 'facebook.com' }, { at: at(4), ref: 'l.instagram.com' }] },
      { _id: 'n0', visits_log: [{ at: at(5), ref: '', src: '' }] },
    ],
  });
  const list = (filters) => getDashboardProfiles(client, 'garmin', filters);
  const result = await list({ arrival: 'google', source: 'account', orders: 'one' });
  assert.equal(result.total, 1);
  assert.equal(result.arrivalOptions.google, 'Google');
  assert.deepEqual(result.profiles[0].arrivals, ['google', 'instagram']);
  assert.deepEqual((await list({ page: 2 })).profiles.at(-1).arrivals, result.profiles[0].arrivals);
  assert.equal((await list({ arrival: 'instagram' })).total, 1);
  assert.equal((await list({ arrival: 'facebook' })).total, 0);
  assert.equal((await list({ arrival: 'direct' })).total, 1);
  assert.equal((await list({ arrival: 'unknown' })).total, 25);
});

test('arrival combines order attribution and backfilled order IDs, never the checkout event sender', async () => {
  const client = fakeClient({
    session_identities: [
      { session_id: 'a', email: 'a@example.com', order_ids: ['42'] },
      { session_id: 'b', email: 'b@example.com' },
    ],
    checkout_events: [
      { session_id: 'a', event_type: 'checkout_completed', order_id: '43', attribution: { utm_source: 'FB', source_type: 'utm' } },
      { session_id: 'b', event_type: 'checkout_completed', order_id: '44', source: 'woocommerce_thankyou' },
    ],
    tracking_events: [{ event_type: 'order_attribution', order_id: '42', attribution: { utm_source: 'newsletter' } }],
  });
  const list = (filters) => getDashboardProfiles(client, 'garmin', filters);
  assert.deepEqual((await list({ arrival: 'email' })).profiles[0].arrivals, ['facebook', 'email']);
  assert.equal((await list({ arrival: 'facebook', orders: 'repeat' })).total, 1);
  assert.equal((await list({ arrival: 'unknown' })).profiles[0].email, 'b@example.com');
});

test('order lines show name, quantity and price, whatever the store calls the lines', () => {
  assert.deepEqual(orderItems({ products: [{ product_id: '1', product_name: 'קורבלי רוזה', quantity: 2, price: 42 }, { product_id: '2', product_name: 'נו רסין', quantity: 1, price: 49 }] }),
    ['קורבלי רוזה ×2 · ₪42', 'נו רסין · ₪49']);
  assert.deepEqual(orderItems({ cart_items: [{ product_name: 'Forerunner 265' }] }), ['Forerunner 265']);
  // No name on the line: the catalog fills it in; the id only when the catalog does not know it either.
  assert.deepEqual(orderItems({ products: [{ product_id: '7', quantity: 1 }, { product_id: '8' }] }, new Map([['7', { name: 'יין', price: 60 }]])), ['יין · ₪60', 'מוצר 8']);
});

test('a profile shows the searched products that came back, and the list can be limited to those', async () => {
  const item = (id, name, extra) => ({ product_id: id, name, url: `https://shop.example/${id}`, query: name, searched_at: at(1), restocked_at: at(5), ...extra });
  const client = fakeClient({ session_identities: [
    { session_id: 'a1', email: 'a@example.com', updated_at: at(9), back_in_stock: true, back_in_stock_products: [item('1', 'פלאם'), item('2', 'סנגריה', { url: 'javascript:alert(1)', restocked_at: at(7) })] },
    { session_id: 'a2', email: 'a@example.com', updated_at: at(8), back_in_stock: true, back_in_stock_products: [item('1', 'פלאם', { searched_at: at(3), query: 'פלם' })] },
    { session_id: 'b1', email: 'b@example.com', updated_at: at(10), back_in_stock: false, back_in_stock_products: [item('9', 'ישן')] },
    { session_id: 'c1', email: 'c@example.com', updated_at: at(6) },
  ], queries: [{ session_id: 'a1', query: 'x' }, { session_id: 'a2', query: 'y' }] }, 'manoVino');
  const every = await getDashboardProfiles(client, 'manoVino', {});
  assert.equal(every.total, 3);
  assert.deepEqual(every.restockCounts, { back: 1, waiting: 0 });
  assert.deepEqual(every.profiles.map((p) => p.backInStock.length), [0, 2, 0]);
  const only = await getDashboardProfiles(client, 'manoVino', { restock: 'back' });
  assert.equal(only.total, 1);
  const [a] = only.profiles;
  assert.deepEqual(a.backInStock.map((i) => i.id), ['2', '1'], 'newest restock first, one entry per product');
  assert.equal(a.backInStock[0].url, null, 'only web links');
  assert.equal(a.backInStock[1].query, 'פלם', 'the latest search of the product');
  assert.equal(a.activity.searches, 2);
  assert.ok(!JSON.stringify(only).includes('"rows"') && !JSON.stringify(only).includes('a1'), 'session ids stay internal');
});

test('a profile shows the sold-out products it still waits for, and the list can be limited to those', async () => {
  const watch = (session_id, id, extra) => ({ session_id, product_id: id, product_name: `יין ${id}`, product_url: `https://shop.example/${id}`, query: `q${id}`, last_searched_at: at(2), status: 'waiting', ...extra });
  const client = fakeClient({ session_identities: [
    { session_id: 'a1', email: 'a@example.com', updated_at: at(9) },
    { session_id: 'a2', email: 'a@example.com', updated_at: at(8), back_in_stock: true, back_in_stock_products: [{ product_id: '3', name: 'חזר' }] },
    { session_id: 'b1', email: 'b@example.com', updated_at: at(7) },
  ], restock_watches: [
    watch('a1', '1'), watch('a2', '1', { query: 'חדש', last_searched_at: at(4) }), watch('a1', '2', { last_searched_at: at(6), product_url: 'javascript:alert(1)' }),
    watch('a1', '3'), watch('b1', '4', { status: 'expired' }), watch('nobody', '5'),
  ] }, 'manoVino');
  const every = await getDashboardProfiles(client, 'manoVino', {});
  assert.deepEqual(every.restockCounts, { back: 1, waiting: 1 });
  assert.deepEqual(every.profiles.map((p) => p.waiting.length), [2, 0]);
  const only = await getDashboardProfiles(client, 'manoVino', { restock: 'waiting' });
  assert.equal(only.total, 1);
  const { waiting } = only.profiles[0];
  assert.deepEqual(waiting.map((i) => i.id), ['2', '1'], 'newest search first, one entry per product, a returned product is not waiting');
  assert.equal(waiting[0].url, null, 'only web links');
  assert.equal(waiting[1].query, 'חדש', 'the latest search of the product');
  assert.ok(!JSON.stringify(only).includes('a1'), 'session ids stay internal');
});

test('only Mano Vino shows the stock products and filters', async () => {
  const client = fakeClient({ session_identities: [
    { session_id: 'a1', email: 'a@example.com', updated_at: at(9), back_in_stock: true, back_in_stock_products: [{ product_id: '1', name: 'שעון' }] },
    { session_id: 'b1', email: 'b@example.com', updated_at: at(8) },
  ], restock_watches: [{ session_id: 'b1', product_id: '2', product_name: 'רצועה', status: 'waiting' }] });
  for (const restock of ['', 'back', 'waiting']) {
    const page = await getDashboardProfiles(client, 'garmin', { restock });
    assert.equal(page.restockCounts, null);
    assert.equal(page.total, 2, 'the filter is ignored');
    assert.deepEqual(page.profiles.map((p) => [p.backInStock, p.waiting]), [[[], []], [[], []]]);
  }
});

const browsingDoc = (id, extra = {}) => ({
  _id: id, session_id: id, last_seen: at(12), device: 'mobile', active_ms: 60000, pages: 3, visits: 1,
  page_types: { product: 2, category: 1 },
  products: { 80949: { name: 'Forerunner 170', price: 1499, views: 2, ms: 50000 }, 7: { name: 'רצועה 22 מ״מ', price: 249, views: 1, ms: 5000 } },
  categories: { 'running-watches': { name: 'שעוני ריצה', views: 2, ms: 50000 } },
  clicks: { add_to_cart: 1, nav: 2, gallery: 0 },
  price_viewed: { sum: 1748, n: 2, min: 249, max: 1499 },
  trail: [{ pv: 'a', at: at(11), t: 'category', p: '/c/', n: 'שעוני ריצה', ms: 8000, s: 40 }, { pv: 'b', at: at(12), t: 'product', p: '/product/fr170/', n: 'Forerunner 170', id: '80949', ms: 50000, s: 90 }],
  visits_log: [{ at: at(11), ref: 'google.com', src: '', campaign: '', landing: '/c/', device: 'mobile' }],
  recent_clicks: [{ k: 'variation', t: 'colour: black', at: at(12) }, { k: 'nav', t: 'שעונים', at: at(11) }],
  ...extra,
});

test('browsing from several sessions merges into one summary: time, top products, prices, clicks, trail', () => {
  const b = browsingSummary([browsingDoc('s1'), browsingDoc('s2', { last_seen: at(13), device: 'desktop', products: { 80949: { name: 'Forerunner 170', views: 1, ms: 10000 } }, price_viewed: { sum: 1499, n: 1, min: 1499, max: 1499 }, trail: [{ pv: 'c', at: at(13), t: 'home', p: '/', n: 'Garmin', ms: 3000, s: 10 }], visits_log: [{ at: at(13), src: 'newsletter', campaign: 'dec' }], recent_clicks: [] })]);
  assert.equal(b.activeMs, 120000);
  assert.equal(b.pages, 6);
  assert.equal(b.visits, 2);
  assert.equal(b.device, 'desktop');
  assert.deepEqual(b.products.map((p) => [p.name, p.views, p.ms]), [['Forerunner 170', 3, 60000], ['רצועה 22 מ״מ', 1, 5000]]);
  assert.deepEqual(b.priceRange, { min: 249, max: 1499, avg: 1082 });
  assert.deepEqual(b.clicks, { add_to_cart: 2, nav: 4 });
  assert.equal(b.trail[0].type, 'home');
  assert.equal(b.visitsLog[0].source, 'newsletter');
  assert.deepEqual(b.keyClicks.map((c) => c.label), ['colour: black']);
  assert.equal(browsingSummary([]), null);
});

test('a profile carries its own sessions\' browsing only', async () => {
  const client = fakeClient({
    session_identities: [{ session_id: 'sess-a', email: 'dana@example.com', source: 'order', created_at: at(9), updated_at: at(10) }],
    visitor_profiles: [browsingDoc('sess-a'), browsingDoc('sess-x', { active_ms: 999999 })],
  });
  const [p] = (await getDashboardProfiles(client, 'garmin', {})).profiles;
  assert.equal(p.browsing.activeMs, 60000);
  assert.equal(p.browsing.products[0].name, 'Forerunner 170');
  assert.ok(!JSON.stringify(p).includes('sess-a'));
});

test('taste: sessions add up, today\'s strength fades with time, noise stays out', () => {
  const grown = (w, daysAfterEpoch) => w * 2 ** (daysAfterEpoch / 21);
  const docs = [
    { taste: { sport: { 'ריצה': grown(6, 0), 'גולף': grown(0.1, 0) }, colour: { 'לבן': grown(3, 0) } } },
    { taste: { sport: { 'ריצה': grown(2, 0), 'רכיבה': grown(4, 0) }, unknown: { x: 9 } } },
  ];
  const t = tasteSummary(docs, Date.UTC(2026, 11, 1));
  assert.deepEqual(t.map((d) => d.dim), ['sport', 'colour']);
  assert.deepEqual(t[0].values.map((v) => [v.value, v.weight, v.share]), [['ריצה', 8, 1], ['רכיבה', 4, 0.5]]);
  const later = tasteSummary(docs, Date.UTC(2026, 11, 22));
  assert.equal(later[0].values[0].weight, 4, 'half after 21 days');
  assert.deepEqual(tasteSummary([{}]), []);
});

test('crmSummary: Flashy fields, product names, online = total - branches', async () => {
  const { crmSummary, crmPhone } = await import('../lib/dashboard-profiles.js');
  assert.equal(crmSummary(null), null);
  const s = crmSummary({ source: 'flashy', rfm: { segment: 'champions' }, purchases: { total: 5, offline: 2, spent: 700, products: ['1', '2', '3'] },
    consent: { email: 'subscribed', sms: 'unsubscribed' }, loyalty: { member: true } }, new Map([['3', { name: 'יין ג' }], ['1', { name: 'יין א' }]]));
  assert.equal(s.segment, 'champions');
  assert.equal(s.online, 3);
  assert.deepEqual(s.bought, ['יין ג', 'יין א']);
  assert.equal(s.consent.sms, 'unsubscribed');
  assert.deepEqual(s.loyalty, { since: null });
  assert.equal(crmPhone('+972-50-123-4567'), '0501234567');
});

test('Shipi: buyers are listed with name, e-mail and the products of the paid order (line_items)', async () => {
  const client = fakeClient({
    session_identities: [{ session_id: 's1', email: 'a@example.com', first_name: 'דנה', phone: '0500000000', source: 'order', order_ids: ['77'], created_at: at(8), updated_at: at(9) }],
    checkout_events: [{ session_id: 's1', event_type: 'checkout_completed', order_id: '77', total_price: 49, line_items: [{ product_id: '1', name: 'רינג לייט', quantity: 1, price: 49 }], timestamp: at(9) }],
  }, 'shipi');
  const { profiles: [p] } = await getDashboardProfiles(client, 'shipi', {});
  assert.equal(p.firstName, 'דנה'); assert.equal(p.email, 'a@example.com'); assert.equal(p.revenue, 49);
  assert.deepEqual(p.orders[0].items, ['רינג לייט · ₪49']);
});
