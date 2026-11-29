import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeCustomerJourney, getDashboardJourney, listDashboardJourneys } from '../lib/dashboard-journeys.js';
import { optimizerRouteAllowed } from '../lib/optimizer-access.js';
const start = Date.parse('2026-11-20T10:00:00Z');
const at = minute => new Date(start + minute * 60000);
const row = (minute, more = {}) => ({ timestamp: at(minute), ...more });
const conversation = { conversation_id: 'cnv_a', session_id: 'sess-browser', created_at: at(0), query: 'שעון לריצה', transcript: [{ at: at(-0.1), finished_at: at(0), products: [{ product_id: 42, name: 'שעון' }] }] };
const order = (minute, extra = {}) => row(minute, { event_type: 'checkout_completed', order_id: '1001', cart_items: [{ product_id: 42, product_name: 'שעון', quantity: 1 }], ...extra });
const verified = entries => ({ status: 'ok', orders: new Map(entries) });
const paid = { paid: true, status: 'completed', cents: 123400, currency: 'ILS' };
test('one exact visit contains the ordered click/cart/paid purchase journey, with before/after counts and timely recommendations', () => {
  const result = summarizeCustomerJourney({ conversation, queries: [row(-1, { query: 'שעון' })], clicks: [row(-0.5, { product_id: 42 }), row(1, { product_id: 42 })], cart: [row(2, { product_id: 42 })], checkout: [order(3), order(4)], paymentVerification: verified([['1001', paid]]) });
  assert.deepEqual(result.counts, { clicks: 2, carts: 1, purchases: 1 });
  assert.deepEqual(result.afterConversation, { clicks: 1, carts: 1, purchases: 1 });
  assert.deepEqual(result.steps.filter(s => s.kind === 'click').map(s => s.fromConversation), [false, true]);
  assert.equal(result.steps.at(-1).kind, 'purchase'); assert.equal(result.steps.at(-1).total, 1234);
  assert.equal(result.revenue.totals[0].amount, 1234);
  assert.ok(!JSON.stringify(result).includes('sess-browser'));
});
test('persistent browser identifiers do not merge a different visit into this journey', () => {
  const result = summarizeCustomerJourney({ conversation, clicks: [row(1, { product_id: 42 }), row(40, { product_id: 42 })], cart: [row(41, { product_id: 42 })], checkout: [order(42)], paymentVerification: verified([['1001', paid]]) });
  assert.deepEqual(result.counts, { clicks: 1, carts: 0, purchases: 0 });
  assert.equal(result.steps.some(s => s.orderId), false);
});
test('failed/cancelled orders remain visible and are never counted as purchases or money; unknown verification stays unavailable', () => {
  const checkout = [order(3), order(4, { order_id: '1002' })];
  const result = summarizeCustomerJourney({ conversation, checkout, paymentVerification: verified([['1001', { paid: false, status: 'failed' }], ['1002', { paid: false, status: 'cancelled' }]]) });
  assert.equal(result.counts.purchases, 0); assert.equal(result.steps.filter(s => s.kind === 'order').length, 2); assert.deepEqual(result.revenue.totals, []);
  const missing = summarizeCustomerJourney({ conversation, checkout });
  assert.equal(missing.counts.purchases, null); assert.equal(missing.revenue, null);
});
test('deduplicate simultaneous reports without hiding distinct subsequent actions, and retain order IDs for verification beyond timeline display limits', () => {
  const clicks = [row(1, { product_id: 42 }), row(1.005, { product_id: 42 }), row(1.5, { product_id: 42 })];
  assert.equal(summarizeCustomerJourney({ conversation, clicks }).counts.clicks, 2);
  let ids;
  const many = Array.from({ length: 350 }, (_, n) => row(1 + n / 100, { product_id: n + 100 }));
  const result = summarizeCustomerJourney({ conversation, clicks: many, checkout: [order(0.5)], onOrderIds: value => { ids = value; } });
  assert.equal(result.truncated, true); assert.equal(result.steps.length, 300); assert.deepEqual(ids, ['1001']);
});
test('journey endpoints are scoped read-only routes and reject traversal and writes', async () => {
  for (const path of ['dashboard/journeys', 'dashboard/journeys/cnv_a']) assert.equal(optimizerRouteAllowed('GET', path), true);
  for (const method of ['PUT', 'POST', 'DELETE']) assert.equal(optimizerRouteAllowed(method, 'dashboard/journeys/cnv_a'), false);
  for (const path of ['dashboard/journeys/../settings', 'dashboard/journeys/a/extra', 'dashboard/journeys/$bad']) assert.equal(optimizerRouteAllowed('GET', path), false);
  await assert.rejects(listDashboardJourneys({}, 'other'), { status: 404 });
  await assert.rejects(getDashboardJourney({}, 'other', 'cnv_a'), { status: 404 });
  await assert.rejects(listDashboardJourneys({}, 'garmin', { days: 'all' }), { status: 400 });
});
test('the reader resolves session only from the selected store conversation and verifies only this visit’s order IDs', async () => {
  const asked = [];
  const client = { db(name) { assert.equal(name, 'garmin'); return { collection(name) { return {
    findOne: async (filter, options) => { assert.deepEqual(filter, { conversation_id: 'cnv_a' }); assert.equal(options.projection['transcript.message'], undefined); return conversation; },
    find(filter, options) {
      asked.push(filter.$and[0]); assert.equal(options.projection.customer, undefined);
      const data = name === 'checkout_events' ? [order(3), order(90, { order_id: 'outside' })] : [];
      return { limit() { return this; }, toArray: async () => data };
    },
  }; } }; } };
  const result = await getDashboardJourney(client, 'garmin', 'cnv_a', { verifyOrders: async (_client, ids) => { assert.deepEqual(ids, ['1001']); return verified([['1001', paid]]); } });
  assert.equal(result.status, 'ok'); assert.equal(result.counts.purchases, 1); assert.equal(asked.length, 5);
  for (const filter of asked) assert.deepEqual(filter, { $or: [{ session_id: 'sess-browser' }, { sessionId: 'sess-browser' }] });
  assert.ok(!JSON.stringify(result).includes('sess-browser'));
});

test('product links open the product page without replaying add-to-cart actions or tracking parameters', () => {
  const result = summarizeCustomerJourney({ conversation, cart: [row(1, { product_id: 42, product_url: 'https://www.garmin.co.il/product/watch/?add-to-cart=42&utm_source=search#details' })], clicks: [row(2, { product_id: 42, product_url: 'javascript:alert(1)' })] });
  assert.equal(result.steps.find(s => s.kind === 'cart').url, 'https://www.garmin.co.il/product/watch/');
  assert.equal(result.steps.find(s => s.kind === 'click').url, null);
});
