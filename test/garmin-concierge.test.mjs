import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeGarminConcierge, GARMIN_DB } from '../lib/garmin-concierge.js';
import { getDashboardConcierge } from '../lib/dashboard-concierge.js';
const start = Date.parse('2026-11-20T00:00:00Z');
const window = { from: new Date(start).toISOString(), to: new Date(start + 86400000).toISOString() };
const at = minute => new Date(start + minute * 60000);
const event = (minute, extra = {}) => ({ session_id: 'sess-browser', timestamp: at(minute), ...extra });
const conversation = (minute, extra = {}) => event(minute, { recommendations: [{ at: at(minute + 1), products: ['42'] }], ...extra });
const paid = (minute, extra = {}) => event(minute, { event_type: 'checkout_completed', source: 'woocommerce_thankyou', order_id: 'order', cart_items: [{ product_id: 42 }], ...extra });
const fixture = () => ({ concierge_conversations: [], queries: [], product_clicks: [], cart: [], checkout_events: [] });

test('Garmin visits show clicks, carts and recorded purchases, with recommendation matches separately', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation(1, { hasMessage: true }), conversation(2), conversation(80, { session_id: 'sess_other' })];
  rows.product_clicks = [event(3, { product_id: 42 }), event(4, { product_id: 42 }), event(82, { session_id: 'sess_other', product_id: 'other' })];
  rows.cart = [event(5, { event_type: 'add_to_cart', product_id: 42 }), event(83, { session_id: 'sess_other', product_id: 'other' })];
  rows.checkout_events = [paid(6), paid(7), paid(84, { session_id: 'sess_other', order_id: 'other-order', cart_items: [{ product_id: 'other' }] })];
  const r = summarizeGarminConcierge(rows, window);
  assert.equal(r.visits, 2); assert.equal(r.engagedVisits, 1);
  assert.equal(r.recommendationVisits, 2);
  for (const kind of ['click', 'cart', 'purchase']) {
    assert.equal(r[`${kind}Visits`], 2); assert.equal(r[`${kind}Rate`], 1);
    assert.equal(r.recommended[`${kind}Visits`], 1); assert.equal(r.recommended[`${kind}Rate`], 0.5);
  }
  assert.equal(r.coverage.orders, 2);
  assert.ok(!JSON.stringify(r).includes('sess-browser'));
  assert.ok(!JSON.stringify(r).includes('other-order'));
});

test('only recommendations shown before the action count, even if the same product appears in a later turn', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation(5, { recommendations: [{ at: at(15), products: ['42'] }, { at: at(20), products: ['43'] }] })];
  rows.product_clicks = [event(1, { product_id: 42 }), event(10, { product_id: 42 })];
  rows.cart = [event(16, { product_id: '43' })];
  rows.checkout_events = [paid(17, { cart_items: [{ product_id: 43 }] })];
  const r = summarizeGarminConcierge(rows, window);
  assert.equal(r.clickVisits, 1); assert.equal(r.cartVisits, 1); assert.equal(r.purchaseVisits, 1);
  for (const kind of ['click', 'cart', 'purchase']) assert.equal(r.recommended[`${kind}Visits`], 0);
});

test('persistent browser IDs do not credit actions from a later visit; turns bridge measured inactivity', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation(1)];
  rows.product_clicks = [event(40, { product_id: 42 })];
  rows.checkout_events = [paid(41)];
  assert.equal(summarizeGarminConcierge(rows, window).purchaseVisits, 0);
  rows.concierge_conversations[0].recommendations.push({ at: at(25), products: ['42'] });
  assert.equal(summarizeGarminConcierge(rows, window).recommended.purchaseVisits, 1);
});

test('ignore invalid IDs, uncompleted checkouts, cart removal, missing order IDs and events outside the range', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation(1), conversation(2, { session_id: 'qa-test' }), conversation(3, { session_id: 'user-1' })];
  rows.cart = [event(4, { event_type: 'remove_from_cart', product_id: 42 })];
  rows.checkout_events = [paid(5, { event_type: 'checkout_initiated' }), paid(6, { order_id: null }), paid(1440)];
  const r = summarizeGarminConcierge(rows, window);
  assert.equal(r.visits, 1); assert.equal(r.cartVisits, 0); assert.equal(r.purchaseRate, null);
  assert.equal(r.coverage.conversations, 3); assert.equal(r.coverage.identifiedConversations, 1);
  assert.throws(() => summarizeGarminConcierge(rows, { from: 'bad', to: window.to }));
});

test('missing purchase tracking is distinct from measured zero, and a zero cohort has no rates', () => {
  const rows = fixture();
  assert.equal(summarizeGarminConcierge(rows, window).clickRate, null);
  rows.concierge_conversations = [conversation(1)];
  assert.equal(summarizeGarminConcierge(rows, window).purchaseRate, null);
  rows.checkout_events = [paid(90)];
  assert.equal(summarizeGarminConcierge(rows, window).purchaseRate, 0);
});

test('pre-window activations are excluded and unidentified duplicate orders cannot replace identified evidence', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation(-5), conversation(1)];
  rows.checkout_events = [paid(5)];
  assert.equal(summarizeGarminConcierge(rows, window).visits, 0);
  rows.concierge_conversations = [conversation(1)];
  rows.checkout_events = [paid(4, { session_id: null }), paid(5), paid(6, { session_id: null })];
  const r = summarizeGarminConcierge(rows, window);
  assert.equal(r.coverage.orders, 1); assert.equal(r.purchaseVisits, 1); assert.equal(r.recommended.purchaseVisits, 1);
});

test('Garmin reader scopes its database and loads only product IDs and response timing from conversations and orders', async () => {
  const rows = fixture(); rows.concierge_conversations = [conversation(1)]; rows.checkout_events = [paid(3)];
  const client = { db(name) {
    assert.equal(name, GARMIN_DB);
    return {
      listCollections: () => ({ toArray: async () => Object.keys(rows).map(name => ({ name })) }),
      collection(name) { return {
        findOne: async () => null,
        find(_filter, { projection }) {
          assert.equal(projection.transcript, undefined); assert.equal(projection.email, undefined);
          if (name === 'concierge_conversations') { assert.ok(projection.recommendations); assert.equal(projection.message, undefined); }
          if (name === 'checkout_events') { assert.equal(projection['cart_items.product_id'], 1); assert.equal(projection.cart_items, undefined); }
          return { limit() { return this; }, toArray: async () => rows[name] };
        },
      }; },
    };
  } };
  assert.equal((await getDashboardConcierge(client, GARMIN_DB, window)).recommended.purchaseVisits, 1);
  assert.equal(await getDashboardConcierge(client, 'unrelated', window), null);
});

test('first answer may precede conversation persistence by milliseconds', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation(1, { timestamp: new Date(+at(1) + 5), recommendations: [{ at: at(1), products: ['42'] }] })];
  rows.product_clicks = [event(2, { product_id: 42 })];
  const r = summarizeGarminConcierge(rows, window);
  assert.equal(r.recommendationVisits, 1); assert.equal(r.recommended.clickVisits, 1);
});

test('duplicate orders from legacy and current session IDs retain matching evidence but count only one visit', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation(1)];
  rows.checkout_events = [paid(4, { session_id: 'sess_legacy' }), paid(5)];
  let r = summarizeGarminConcierge(rows, window);
  assert.equal(r.coverage.orders, 1); assert.equal(r.purchaseVisits, 1); assert.equal(r.recommended.purchaseVisits, 1);
  rows.concierge_conversations.push(conversation(2, { session_id: 'sess_legacy' }));
  r = summarizeGarminConcierge(rows, window);
  assert.equal(r.visits, 2); assert.equal(r.purchaseVisits, 1); assert.equal(r.recommended.purchaseVisits, 1);
});
