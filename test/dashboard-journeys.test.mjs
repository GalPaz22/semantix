import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConciergeImpact, selectJourneys, getDashboardJourneys } from '../lib/dashboard-journeys.js';
import { optimizerRouteAllowed } from '../lib/optimizer-access.js';

const start = Date.parse('2026-11-20T10:00:00Z');
const at = minute => new Date(start + minute * 60000);
const window = { from: start - 60000, to: start + 5 * 86400000 };
const row = (minute, more = {}) => ({ timestamp: at(minute), session_id: 'sess-browser', ...more });
const conversation = (more = {}) => ({ conversation_id: 'cnv_a', session_id: 'sess-browser', created_at: at(0), query: 'שעון לריצה', transcript: [{ at: at(-0.1), finished_at: at(0), message: 'עד 2000', products: [{ product_id: 42 }] }], ...more });
const order = (minute, more = {}) => row(minute, { event_type: 'checkout_completed', order_id: '1001', cart_items: [{ product_id: 42, product_name: 'שעון', quantity: 1 }], ...more });
const verified = entries => ({ status: 'ok', orders: new Map(entries) });
const paid = (cents = 123400) => ({ paid: true, status: 'completed', cents, currency: 'ILS' });
const build = (rows, verification = verified([['1001', paid()]])) => buildConciergeImpact({ conversations: [conversation()], ...rows }, { ...window, verification });

test('clicks, cart and paid purchase up to 24 hours after the concierge form one journey, marking shown products', () => {
  const result = build({
    clicks: [row(-1, { product_id: 42 }), row(1, { product_id: 42, product_name: 'שעון' }), row(2, { product_id: 7, product_name: 'רצועה' }), row(1441, { product_id: 8 })],
    cart: [row(600, { product_id: 42, product_name: 'שעון' })], checkout: [order(700)],
  });
  assert.equal(result.shoppers, 1);
  assert.deepEqual(result.clicked, { all: 1, shown: 1 });
  assert.deepEqual(result.carted, { all: 1, shown: 1 });
  assert.deepEqual(result.purchased, { all: 1, shown: 1 });
  assert.deepEqual(result.revenue.shown, { orders: 1, missingOrders: 0, totals: [{ currency: 'ILS', amount: 1234 }] });
  const [journey] = result.journeys;
  assert.deepEqual(journey.clicked.map(p => [p.name, p.shown]), [['שעון', true], ['רצועה', false]]);
  assert.deepEqual(journey.questions, ['שעון לריצה', 'עד 2000']);
  assert.deepEqual(journey.steps.map(s => s.kind), ['concierge', 'click', 'click', 'cart', 'order']);
  assert.deepEqual(result.products.find(p => p.name === 'שעון'), { name: 'שעון', url: null, clicked: 1, carted: 1, purchased: 1, shownClicked: 1, shownCarted: 1, shownPurchased: 1 });
  assert.ok(!JSON.stringify(result).includes('sess-browser'));
});

test('each conversation of a journey says what later happened to the products it presented', () => {
  const second = conversation({ conversation_id: 'cnv_b', created_at: at(10), query: 'רצועה', transcript: [{ at: at(10), finished_at: at(10), products: [{ product_id: 7 }] }] });
  const unrelated = conversation({ conversation_id: 'cnv_c', created_at: at(20), query: 'מטען', transcript: [{ at: at(20), finished_at: at(20), products: [{ product_id: 99 }] }] });
  const result = buildConciergeImpact({ conversations: [unrelated, second, conversation()], clicks: [row(30, { product_id: 7 })], cart: [row(31, { product_id: 42 })], checkout: [] }, window);
  assert.deepEqual(result.journeys[0].conversations.map(c => [c.id, c.highlight]), [['cnv_a', 'cart'], ['cnv_b', 'click'], ['cnv_c', null]]);
  assert.deepEqual(result.journeys[0].clicked.map(p => p.productId), ['7']);
});

test('a purchase of a product that was not shown counts in the total only', () => {
  const result = build({ checkout: [order(5, { cart_items: [{ product_id: 9, product_name: 'תוכנית', quantity: 1 }] })] });
  assert.equal(result.revenue.all.orders, 1);
  assert.deepEqual(result.revenue.shown, { orders: 0, missingOrders: 0, totals: [] });
  assert.deepEqual(selectJourneys(result.journeys, 'purchase', true), []);
  assert.equal(selectJourneys(result.journeys, 'purchase', false).length, 1);
});

test('one order reported twice under two ids is counted once, with items from whichever report has them', () => {
  const result = build({ checkout: [order(5, { cart_items: [] }), order(6, { session_id: 'sess_native' })] });
  assert.equal(result.revenue.all.orders, 1);
  assert.equal(result.revenue.shown.orders, 1);
});

test('late orders, unpaid orders and unavailable verification never become money', () => {
  assert.equal(build({ checkout: [order(1441)] }).revenue.all.orders, 0);
  const failed = build({ checkout: [order(5)] }, verified([['1001', { paid: false, status: 'failed' }]]));
  assert.equal(failed.revenue.all.orders, 0);
  assert.equal(failed.purchased.all, 0);
  assert.deepEqual(failed.paymentVerification.excluded, { failed: 1 });
  assert.deepEqual(selectJourneys(failed.journeys, 'purchase', false), []);
  const unknown = build({ checkout: [order(5)] }, { status: 'unavailable' });
  assert.equal(unknown.revenue, null);
  assert.equal(unknown.purchased, null);
});

test('simultaneous reports from two trackers are one action and test sessions are ignored', () => {
  const result = buildConciergeImpact({ conversations: [conversation(), conversation({ session_id: 'qa-garmin', conversation_id: 'cnv_qa' })], cart: [row(1, { product_id: 42 }), row(1.005, { product_id: 42 })] }, window);
  assert.equal(result.shoppers, 1);
  assert.equal(result.journeys[0].steps.filter(s => s.kind === 'cart').length, 1);
});

test('product links drop add-to-cart and tracking parameters', () => {
  const result = build({ cart: [row(1, { product_id: 42, product_url: 'https://www.garmin.co.il/product/watch/?add-to-cart=42#x' })], clicks: [row(2, { product_id: 42, product_url: 'javascript:alert(1)' })] });
  assert.equal(result.journeys[0].carted[0].url, 'https://www.garmin.co.il/product/watch/');
  assert.equal(result.journeys[0].clicked[0].url, null);
});

test('the endpoint is read-only, Garmin-only and validates its filters', async () => {
  assert.equal(optimizerRouteAllowed('GET', 'dashboard/journeys'), true);
  for (const method of ['PUT', 'POST', 'DELETE']) assert.equal(optimizerRouteAllowed(method, 'dashboard/journeys'), false);
  assert.equal(optimizerRouteAllowed('GET', 'dashboard/journeys/cnv_a'), false);
  await assert.rejects(getDashboardJourneys({}, 'other'), { status: 404 });
  for (const options of [{ range: '1' }, { view: 'x' }, { shown: 'yes' }, { page: '0' }, { conversation: '$bad' }]) await assert.rejects(getDashboardJourneys({}, 'garmin', options), { status: 400 });
});

test('the reader limits events to concierge sessions, verifies only their orders and never reads customer details', async () => {
  const client = { db(name) { assert.equal(name, 'garmin'); return { collection(collection) { return { find(filter, options) {
    assert.equal(options.projection.customer, undefined);
    if (['product_clicks', 'cart'].includes(collection)) assert.deepEqual(filter.$or[0], { session_id: { $in: ['sess-browser'] } });
    const data = collection === 'concierge_conversations' ? [conversation()] : collection === 'checkout_events' ? [order(3)] : [];
    return { limit() { return this; }, toArray: async () => data };
  } }; } }; } };
  const result = await getDashboardJourneys(client, 'garmin', { conversation: 'cnv_a' }, { now: window.to, useCache: false, verifyOrders: async (_client, ids) => { assert.deepEqual(ids, ['1001']); return verified([['1001', paid()]]); } });
  assert.equal(result.counts.purchase, 1);
  assert.equal(result.journeys.length, 1);
  assert.equal(result.focused.orders[0].amount, 1234);
  assert.deepEqual(result.journeys[0].conversations, [{ id: 'cnv_a', at: at(0).toISOString(), query: 'שעון לריצה', highlight: 'purchase' }]);
});
