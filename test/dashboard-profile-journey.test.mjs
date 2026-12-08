import test from 'node:test';
import assert from 'node:assert/strict';
import { orderState, buildProfileJourney, profileInterests } from '../lib/dashboard-profile-journey.js';

const at = (minutes) => new Date(Date.parse('2026-12-07T10:00:00Z') + minutes * 60000).toISOString();
const PHONE = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';

test('payment events beat the thank-you page, and a refund after payment is final', () => {
  const thankYou = { event_type: 'checkout_completed', source: 'woocommerce_thankyou', order_id: '1', is_paid: true, order_status: 'processing', order_total: 900, timestamp: at(0) };
  assert.equal(orderState([thankYou]).status, 'paid');
  assert.equal(orderState([thankYou, { event_type: 'order_payment', order_id: '1', payment_state: 'paid', timestamp: at(1) }, { event_type: 'order_payment', order_id: '1', payment_state: 'refunded', timestamp: at(60) }]).status, 'refunded');
  assert.equal(orderState([{ ...thankYou, is_paid: false, order_status: 'failed' }]).status, 'failed');
  assert.equal(orderState([{ ...thankYou, is_paid: undefined, order_status: undefined }]).status, 'thank-you');
  // The other sender fires before payment, failed orders included.
  assert.equal(orderState([{ event_type: 'checkout_completed', order_id: '1', session_id: 'sess_wp', order_total: 900, timestamp: at(0) }]).status, 'unconfirmed');
  assert.equal(orderState([thankYou, { event_type: 'order_erp_confirmed', order_id: '1', erp_number: 'SO-123', timestamp: at(90) }]).erp, 'SO-123');
});

test('a profile journey splits sessions into visits, newest first, and marks what the concierge showed', () => {
  const journey = buildProfileJourney({
    sessions: ['sess-a', 'sess-b'],
    queries: [{ session_id: 'sess-a', query: 'forerunner', timestamp: at(0), deliveredIds: ['1', '2'] }, { session_id: 'sess-a', query: 'שעון ספורט', timestamp: at(0.05) }, { session_id: 'sess-x', query: 'not mine', timestamp: at(1) }],
    clicks: [{ session_id: 'sess-a', product_id: '42', product_name: 'Forerunner 970', timestamp: at(3), user_agent: PHONE }],
    cart: [{ session_id: 'sess-a', event_type: 'add_to_cart', product_id: '42', product_name: 'Forerunner 970', price: 2499, timestamp: at(4) }],
    conversations: [{ session_id: 'sess-a', conversation_id: 'cnv_1', query: 'forerunner', created_at: at(1), transcript: [{ at: at(1), finished_at: at(2), products: [{ product_id: '42' }] }] }],
    checkout: [
      { session_id: 'sess-wp', event_type: 'checkout_completed', order_id: '7', timestamp: at(5) },
      { session_id: 'sess-a', event_type: 'checkout_completed', source: 'woocommerce_thankyou', order_id: '7', is_paid: true, order_total: 2499, cart_items: [{ product_id: '42', product_name: 'Forerunner 970', quantity: 1 }], timestamp: at(7) },
      { session_id: 'sess-x', event_type: 'checkout_completed', source: 'woocommerce_thankyou', order_id: '8', is_paid: true, timestamp: at(7) },
    ],
    browsing: [{ _id: 'sess-b', trail: [{ at: at(2000), t: 'product', n: 'Venu 4', ms: 40000 }], visits_log: [{ at: at(2000), src: 'google' }] }],
  });
  assert.equal(journey.visits.length, 2);
  const [later, first] = journey.visits;
  assert.deepEqual(later.steps.map((s) => s.kind), ['page']);
  assert.equal(later.source.name, 'google');
  assert.deepEqual(first.steps.map((s) => s.kind), ['search', 'concierge', 'click', 'cart', 'order']);
  assert.equal(first.steps[0].results, 2);
  assert.equal(first.device.type, 'מובייל');
  assert.ok(first.steps[2].fromConcierge && first.steps[3].fromConcierge && first.steps[4].items[0].fromConcierge);
  // Reported first by the other sender: dated then, paid by the thank-you event, counted once.
  assert.equal(first.steps[4].status, 'paid');
  assert.equal(first.steps[4].at, at(5));
  assert.equal(first.ordered, true);
  assert.deepEqual(journey.orders.map((o) => o.orderId), ['7']);
  assert.equal(journey.totals.searches, 1);
});

test('interests rank categories, sub-categories, features and the price range by what the customer did, recent first', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  const products = new Map([
    ['1', { name: 'Forerunner 970', price: 2999, category: ['שעוני דופק וספורט'], categories: [{ name: 'GARMIN Forerunner' }, { name: 'שעוני דופק וספורט' }], softCategory: ['שעון ריצה'] }],
    ['2', { name: 'Edge 1050', price: 2299, category: ['מחשבי רכיבה'], categories: [{ name: 'GARMIN Edge' }], softCategory: ['רכיבה'] }],
  ]);
  const signals = [
    { productId: '1', weight: 6, time: now - 86400000 },
    { productId: '1', weight: 1.5, time: now - 86400000, price: 2799 },
    { productId: '2', weight: 4.5, time: now - 90 * 86400000 },
  ];
  const interests = profileInterests(signals, products, now);
  assert.deepEqual(interests.categories.map((c) => c.name), ['שעוני דופק וספורט']);
  // The main category is not repeated as a sub-category.
  assert.deepEqual(interests.subcategories.map((c) => c.name), ['GARMIN Forerunner']);
  assert.deepEqual(interests.priceRange, { min: 2299, max: 2999, typical: 2999 });
  assert.equal(interests.products[0].name, 'Forerunner 970');
});

test('the summary counts paid orders apart, and a store without payment reports has plain orders', () => {
  const rows = {
    sessions: ['sess-a'],
    queries: [{ session_id: 'sess-a', query: 'fenix', timestamp: at(0) }, { session_id: 'sess-a', query: 'fenix', timestamp: at(5) }, { session_id: 'sess-a', query: 'zzz', zero_results: true, timestamp: at(6) }],
    cart: [{ session_id: 'sess-a', event_type: 'add_to_cart', product_id: '9', product_name: 'Instinct 3', price: 1500, timestamp: at(7) }],
    checkout: [
      { session_id: 'sess-a', event_type: 'checkout_completed', source: 'woocommerce_thankyou', is_paid: true, order_id: '1', order_total: 900, timestamp: at(10) },
      { session_id: 'sess-a', event_type: 'checkout_completed', source: 'woocommerce_thankyou', is_paid: false, order_status: 'failed', order_id: '2', order_total: 400, timestamp: at(12) },
    ],
  };
  const { summary } = buildProfileJourney(rows);
  assert.deepEqual(summary.paid, { orders: 1, total: 900 });
  assert.equal(summary.failedOrders, 1);
  assert.deepEqual(summary.topSearches, [{ query: 'fenix', n: 2 }, { query: 'zzz', n: 1 }]);
  assert.equal(summary.zeroResultSearches, 1);
  assert.deepEqual(summary.leftInCart.map((c) => c.name), ['Instinct 3']);
  const plain = buildProfileJourney({ ...rows, checkout: [{ session_id: 'sess-a', event_type: 'checkout_completed', order_id: '3', order_total: 250, timestamp: at(10) }] }, { payments: false });
  assert.deepEqual(plain.summary.paid, { orders: 1, total: 250 });
  assert.equal(plain.orders[0].status, 'placed');
});
