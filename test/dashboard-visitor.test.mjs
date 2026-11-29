import test from 'node:test';
import assert from 'node:assert/strict';
import { describeDevice, summarizeVisitor, getConversationVisitor, withVisitor } from '../lib/dashboard-visitor.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158.0.8127.86 Mobile/15E148 Safari/604.1';
const at = (minutes) => new Date(Date.parse('2026-11-29T09:00:00Z') + minutes * 60000);
const conversation = { session_id: 'sess-1', created_at: at(0), transcript: [{ stopped: 'STOP', products: [{ product_id: '47329' }] }, { stopped: 'aborted', products: [] }] };

test('the device is read from the browser agent and never from the store server', () => {
  assert.deepEqual(describeDevice(IPHONE), { type: 'מובייל', system: 'iPhone', browser: 'Chrome' });
  assert.equal(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36').type, 'מחשב');
  assert.equal(describeDevice('WordPress/7.1.5; https://www.garmin.co.il'), null);
});

test('the journey keeps the shopper\'s own steps, once each, and marks products the conversation showed', () => {
  const visitor = summarizeVisitor({
    conversation,
    queries: [
      { query: 'Vinyl 4', timestamp: at(-1), zero_results: true },
      { query: 'שעון ספורט', timestamp: new Date(+at(-1) + 700) },
      { query: 'ישן', timestamp: at(-600) },
    ],
    clicks: [{ product_id: '47329', product_name: 'Venu 4', timestamp: at(2), user_agent: IPHONE }, { product_id: '47329', product_name: 'Venu 4', timestamp: new Date(+at(2) + 2000) }],
    cart: [{ event_type: 'add_to_cart', product_id: '47329', product_name: 'Venu 4', timestamp: at(3).toISOString() }, { event_type: 'add_to_cart', product_id: '47329', timestamp: at(3).toISOString() }],
    checkout: [
      { event_type: 'checkout_initiated', timestamp: at(4).toISOString() },
      { event_type: 'checkout_completed', order_id: '5001', order_total: 1140, timestamp: at(6).toISOString(), cart_items: [{ product_id: '47329', product_name: 'Venu 4', quantity: 1 }] },
      { event_type: 'checkout_completed', order_id: '5001', order_total: 1140, timestamp: at(8).toISOString() },
    ],
  });
  assert.deepEqual(visitor.steps.map((s) => s.kind), ['search', 'click', 'cart', 'checkout', 'order']);
  assert.equal(visitor.steps[0].beforeConversation, true);
  assert.equal(visitor.device.type, 'מובייל');
  assert.deepEqual(visitor.outcome, { clicked: true, clickedShown: true, addedToCart: true, checkout: true, orders: [{ orderId: '5001', total: 1140, fromConversation: true, inCartBefore: false }] });
});

test('only a turn the shopper cut off is marked interrupted, and reads stay on the conversation\'s session', async () => {
  const asked = [];
  const client = { db: (name) => ({ collection: (collection) => ({
    findOne: async () => conversation,
    find: (filter) => { asked.push([name, collection, filter.session_id]); const cursor = { sort: () => cursor, limit: () => cursor, toArray: async () => [] }; return cursor; },
  }) }) };
  const found = await getConversationVisitor(client, 'garmin', 'cnv_1');
  assert.deepEqual(found.interrupted, [false, true]);
  assert.deepEqual(asked.map((a) => a[2]), ['sess-1', 'sess-1', 'sess-1', 'sess-1']);
  const detail = withVisitor({ transcript: [{ stopped: true }, { stopped: true }] }, found);
  assert.deepEqual(detail.transcript.map((t) => t.interrupted), [false, true]);
});
