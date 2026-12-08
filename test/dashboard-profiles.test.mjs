import test from 'node:test';
import assert from 'node:assert/strict';
import { getDashboardProfiles, mergeIdentities, profileFilter, purchasedProductFilter } from '../lib/dashboard-profiles.js';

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

function fakeClient(data) {
  const values = (row, path) => {
    if (Array.isArray(row)) return row.flatMap((item) => values(item, path));
    if (!path.length) return [row];
    return values(row?.[path[0]], path.slice(1));
  };
  const matches = (row, filter) => Object.entries(filter || {}).every(([field, condition]) => {
    if (field === '$and') return condition.every((part) => matches(row, part));
    if (field === '$or') return condition.some((part) => matches(row, part));
    return values(row, field.split('.')).some((value) => {
      if (condition instanceof RegExp) return typeof value === 'string' && condition.test(value);
      if (condition?.$in) return condition.$in.includes(value);
      if (condition?.$type) return typeof value === condition.$type;
      return value === condition;
    });
  });
  const pick = (rows, filter) => rows.filter((row) => matches(row, filter));
  const cursor = (rows) => ({ sort: () => cursor(rows), limit: (n) => cursor(rows.slice(0, n)), toArray: async () => rows });
  const collection = (name) => ({
    find: (filter) => cursor(pick(data[name] || [], filter)),
    aggregate: (stages) => ({ toArray: async () => {
      const counts = new Map();
      for (const r of pick(data[name] || [], stages[0].$match)) counts.set(r.session_id, (counts.get(r.session_id) || 0) + 1);
      return [...counts].map(([_id, n]) => ({ _id, n }));
    } }),
  });
  return { db: (name) => { assert.equal(name, 'garmin'); return { collection }; } };
}

test('a profile carries its sessions\' searches, orders and concierge chats, and only Garmin has profiles', async () => {
  const client = fakeClient({
    session_identities: [{ session_id: 'sess-a', email: 'dana@example.com', first_name: 'דנה', source: 'order', order_ids: ['500'], created_at: at(9), updated_at: at(10) }],
    queries: [{ session_id: 'sess-a', query: 'forerunner 265' }, { session_id: 'sess-a', query: 'forerunner 265' }, { session_id: 'sess-x', query: 'other' }],
    product_clicks: [{ session_id: 'sess-a' }],
    cart: [{ session_id: 'sess-a' }],
    checkout_events: [{ session_id: 'sess-a', event_type: 'checkout_completed', order_id: '500', order_total: 1699, cart_items: [{ product_name: 'Forerunner 265' }], created_at: at(10) }],
    concierge_conversations: [{ session_id: 'sess-a', conversation_id: 'cnv1', turns: 2, transcript: [{ message: 'מה ההבדל בין 265 ל-965?' }], updated_at: at(9) }],
  });
  const result = await getDashboardProfiles(client, 'garmin', {});
  assert.equal(result.total, 1);
  const [p] = result.profiles;
  assert.deepEqual(p.activity, { searches: 2, clicks: 1, cart: 1, orders: 1, conversations: 1 });
  assert.deepEqual(p.lastSearches, ['forerunner 265']);
  assert.equal(p.revenue, 1699);
  assert.equal(p.orders[0].items[0], 'Forerunner 265');
  assert.equal(p.conversations[0].preview, 'מה ההבדל בין 265 ל-965?');
  assert.ok(!JSON.stringify(result).includes('sess-a'), 'session ids stay internal');
  await assert.rejects(getDashboardProfiles(client, 'steimatzky', {}), /אינם זמינים/);
  await assert.rejects(getDashboardProfiles(client, 'garmin', { page: '0' }));
});

test('purchased-product search is literal, bounded and restricted to completed orders', () => {
  assert.equal(purchasedProductFilter('  '), null);
  const filter = purchasedProductFilter('  Watch (Pro)+  ');
  assert.equal(filter.event_type, 'checkout_completed');
  const rx = filter.$or.find((part) => part['cart_items.product_name'])['cart_items.product_name'];
  assert.ok(rx.test('Garmin WATCH (PRO)+ black'));
  assert.ok(!rx.test('Watch Proooo'));
  assert.throws(() => purchasedProductFilter('x'.repeat(121)), { status: 400 });
});

test('product filtering spans all customers before pagination and retains every session of a matching customer', async () => {
  const identities = Array.from({ length: 30 }, (_, i) => ({ session_id: `s${i}`, email: `customer${i}@example.com`, updated_at: at(10) }));
  identities.push({ session_id: 'second-session', email: 'customer29@example.com', updated_at: at(9) });
  const client = fakeClient({
    session_identities: identities,
    queries: [{ session_id: 's29', query: 'ריצה' }],
    checkout_events: [
      { session_id: 's0', event_type: 'checkout_initiated', cart_items: [{ product_name: 'Forerunner 265' }] },
      { session_id: 's1', event_type: 'checkout_completed', cart_items: [{ product_name: 'Venu 3' }], order_id: 'other' },
      { session_id: 'second-session', event_type: 'checkout_completed', cart_items: [{ product_name: 'Forerunner 265' }], order_id: 'paid', order_total: 100 },
      { session_id: 'second-session', event_type: 'checkout_completed', cart_items: [{ product_name: 'Forerunner 265' }], order_id: 'paid', order_total: 100 },
      { session_id: 'anonymous', event_type: 'checkout_completed', cart_items: [{ product_name: 'Forerunner 265' }], order_id: 'anon' },
    ],
  });
  const result = await getDashboardProfiles(client, 'garmin', { purchasedProduct: 'forerunner' });
  assert.equal(result.total, 1);
  assert.equal(result.totalPages, 1);
  assert.equal(result.profiles[0].email, 'customer29@example.com');
  assert.equal(result.profiles[0].sessions, 2);
  assert.equal(result.profiles[0].activity.searches, 1);
  assert.equal(result.profiles[0].activity.orders, 1);
  assert.equal(result.profiles[0].revenue, 100);
  const combined = await getDashboardProfiles(client, 'garmin', { query: 'customer1@', purchasedProduct: 'Forerunner' });
  assert.equal(combined.total, 0);
  assert.deepEqual(combined.profiles, []);
  const secondPage = await getDashboardProfiles(client, 'garmin', { purchasedProduct: 'forerunner', page: 2 });
  assert.equal(secondPage.total, 1);
  assert.deepEqual(secondPage.profiles, []);
  const cleared = await getDashboardProfiles(client, 'garmin', { purchasedProduct: '' });
  assert.equal(cleared.total, 30);
  assert.equal(cleared.profiles.length, 25);
  await assert.rejects(getDashboardProfiles(client, 'garmin', { purchasedProduct: 'x'.repeat(121) }), { status: 400 });
});

test('purchased products match supported order item formats and remain visible in order details', async () => {
  const orders = [
    { cart_items: [{ name: 'שעון ריצה' }] },
    { products: [{ title: 'שעון ריצה' }] },
    { line_items: [{ product_name: 'שעון ריצה' }] },
    { product_name: 'שעון ריצה' },
    { product_title: 'שעון ריצה' },
  ];
  const client = fakeClient({
    session_identities: orders.map((_, i) => ({ session_id: `s${i}`, email: `c${i}@example.com` })),
    checkout_events: orders.map((order, i) => ({ ...order, session_id: `s${i}`, order_id: String(i + 1), event_type: 'checkout_completed' })),
  });
  const result = await getDashboardProfiles(client, 'garmin', { purchasedProduct: 'שעון ריצה' });
  assert.equal(result.total, orders.length);
  for (const profile of result.profiles) assert.deepEqual(profile.orders[0].items, ['שעון ריצה']);
  const missing = await getDashboardProfiles(client, 'garmin', { purchasedProduct: 'מוצר שלא נרכש' });
  assert.equal(missing.total, 0);
});
