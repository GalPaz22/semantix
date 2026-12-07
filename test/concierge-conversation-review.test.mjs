import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationOutcomes, enrichConversationReviews, saveConversationCorrection } from '../lib/concierge-conversation-review.js';

const start = Date.parse('2026-12-01T10:00:00Z');
const time = minute => new Date(start + minute * 60000);
const event = (minute, extra = {}) => ({ session_id: 'vis-a', timestamp: time(minute), ...extra });
const conversation = (id, minute, extra = {}) => ({ conversation_id: id, session_id: 'vis-a', created_at: time(minute), ...extra });
const fixture = () => ({ concierge_conversations: [], queries: [], product_clicks: [], cart: [], checkout_events: [] });
const paid = (minute, extra = {}) => event(minute, { event_type: 'checkout_completed', source: 'woocommerce_order_completed', order_id: 'order-a', ...extra });

test('a conversation records each stage independently, excluding previous actions, other visitors, and later visits', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation('a', 5), conversation('unknown', 5, { session_id: null })];
  rows.product_clicks = [event(1), event(6, { product_name: 'שעון' }), event(7, { session_id: 'vis-other' }), event(80)];
  rows.cart = [event(8, { source: 'woocommerce_add_to_cart', event_type: 'remove_from_cart' }), event(9, { source: 'browser' }), event(10, { source: 'woocommerce_add_to_cart' })];
  rows.checkout_events = [paid(11), paid(12), paid(13, { source: 'browser', order_id: 'browser' }), paid(14, { event_type: 'checkout_initiated', order_id: 'unpaid' }), paid(81, { order_id: 'later-visit' })];
  const result = conversationOutcomes(rows, ['a', 'unknown'], { woo: true });
  assert.deepEqual(result.get('a').counts, { click: 1, cart: 1, purchase: 1 });
  assert.deepEqual(result.get('a').events.map(e => e.kind), ['click', 'cart', 'purchase']);
  assert.equal(result.get('a').events[0].product, 'שעון');
  assert.equal(result.get('unknown').status, 'unavailable');
  assert.ok(!JSON.stringify([...result]).includes('vis-a'));
});

test('searches and chat turns bridge visit gaps; an action goes to only the most recently active conversation', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation('a', 1, { transcript: [{ at: time(25), finished_at: time(26) }] }), conversation('b', 65)];
  rows.queries = [event(50)];
  rows.product_clicks = [event(55), event(65), event(120)];
  rows.checkout_events = [paid(90)];
  const results = conversationOutcomes(rows, ['a', 'b']);
  assert.deepEqual(results.get('a').counts, { click: 1, cart: 0, purchase: 0 });
  assert.deepEqual(results.get('b').counts, { click: 2, cart: 0, purchase: 1 });
});

test('recorded Shopify orders are deduplicated and incomplete tracking stays unavailable instead of zero', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation('a', 1)];
  rows.product_clicks = [event(2, { click_id: 'click-a' }), event(2, { click_id: 'click-a' })];
  rows.checkout_events = [paid(3), paid(4), paid(10, { order_id: 'future' })];
  const result = conversationOutcomes(rows, ['a'], { now: +time(5), available: ['concierge_conversations', 'queries', 'product_clicks', 'checkout_events'] }).get('a');
  assert.deepEqual(result.counts, { click: 1, cart: null, purchase: 1 });
});

test('timeline is bounded while counts include every event', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation('a', 1)];
  rows.product_clicks = Array.from({ length: 105 }, (_, i) => event(2, { click_id: String(i) }));
  const result = conversationOutcomes(rows, ['a']).get('a');
  assert.equal(result.counts.click, 105);
  assert.equal(result.events.length, 100);
});

test('the screenshot case: a Cirqa click and cart do not count toward the Venu and fenix recommendations', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation('a', 1, { transcript: [{ at: time(1), products: [{ product_id: 'venu' }, { product_id: 'fenix' }] }] })];
  rows.product_clicks = [event(2, { product_id: 'cirqa-small', product_name: 'Cirqa S-M' })];
  rows.cart = [event(3, { product_id: 'cirqa-large', product_name: 'Cirqa L-XL' })];
  const result = conversationOutcomes(rows, ['a']).get('a');
  assert.deepEqual(result.counts, { click: 1, cart: 1, purchase: 0 });
  assert.deepEqual(result.recommendedCounts, { click: 0, cart: 0, purchase: 0 });
  assert.deepEqual(result.events.map(e => e.relation), ['other_product', 'other_product']);
  assert.equal(result.directClicks, null);
});

test('matching products need to have been shown before the action; product matches do not prove chat clicks', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation('a', 1, { transcript: [{ at: time(1), finished_at: time(5), products: [{ product_id: 123 }] }] })];
  rows.product_clicks = [event(2, { product_id: '123' }), event(6, { product_id: '123' })];
  rows.cart = [event(7, { product_id: '123' })];
  rows.checkout_events = [paid(8, { cart_items: [{ product_id: 'other' }] }), paid(9, { order_id: 'mixed', cart_items: [{ product_id: 'other' }, { product_id: 123 }] })];
  const result = conversationOutcomes(rows, ['a']).get('a');
  assert.deepEqual(result.recommendedCounts, { click: 1, cart: 1, purchase: 1 });
  assert.deepEqual(result.events.map(e => e.relation), ['other_product', 'shown_product', 'shown_product', 'other_product', 'shown_product']);
  assert.equal(result.directClicks, null);
});

test('another conversation cannot inherit product recommendations from an older conversation in the visit', () => {
  const rows = fixture();
  rows.concierge_conversations = [
    conversation('a', 1, { transcript: [{ at: time(1), products: [{ product_id: 'venu' }] }] }),
    conversation('b', 3, { transcript: [{ at: time(3), products: [{ product_id: 'fenix' }] }] }),
  ];
  rows.product_clicks = [event(4, { product_id: 'venu' })];
  const result = conversationOutcomes(rows, ['a', 'b']);
  assert.equal(result.get('a').recommendedCounts.click, 0);
  assert.equal(result.get('b').recommendedCounts.click, 0);
  assert.equal(result.get('b').events[0].relation, 'other_product');
});

test('missing product IDs or transcript evidence cannot become a measured zero for recommended conversions', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation('a', 1, { transcript: [{ at: time(1), products: [{ product_id: 'venu' }] }] })];
  rows.product_clicks = [event(2, { product_name: 'venu' })];
  rows.checkout_events = [paid(3)];
  let result = conversationOutcomes(rows, ['a']).get('a');
  assert.equal(result.recommendedCounts.click, null);
  assert.equal(result.recommendedCounts.purchase, null);
  assert.ok(result.events.every(e => e.relation === 'unknown_product'));
  rows.checkout_events = [paid(4, { cart_items: [{ product_id: 'other' }, { product_name: 'unidentified' }] })];
  result = conversationOutcomes(rows, ['a']).get('a');
  assert.equal(result.recommendedCounts.purchase, null);
  assert.equal(result.events.at(-1).relation, 'unknown_product');
  rows.concierge_conversations = [conversation('a', 1)];
  result = conversationOutcomes(rows, ['a']).get('a');
  assert.deepEqual(result.recommendedCounts, { click: null, cart: null, purchase: null });
});

test('only explicit conversation feedback proves a direct chat click, independently of store product clicks', () => {
  const rows = fixture();
  rows.concierge_conversations = [conversation('a', 1, { transcript: [], feedback: [
    { event: 'opened', at: time(1) },
    { event: 'product_click', product_id: 'venu', at: time(3) },
    { event: 'product_click', product_id: 'venu', at: time(3) },
    { event: 'product_click', product_id: 'venu', at: time(0) },
    { event: 'product_click', product_id: 'venu', at: time(10) },
  ] })];
  const result = conversationOutcomes(rows, ['a'], { now: +time(5) }).get('a');
  assert.equal(result.directClicks, 1);
  assert.equal(result.counts.click, 0);
});

function fakeClient(row) {
  const calls = [], writes = [];
  const rows = { ...fixture(), concierge_conversations: row ? [row] : [] };
  const client = { db(dbName) {
    calls.push({ dbName });
    return {
      listCollections: () => ({ toArray: async () => Object.keys(rows).map(name => ({ name })) }),
      collection(name) { return {
        find(filter, options) { calls.push({ name, filter, options }); return { limit() { return this; }, toArray: async () => rows[name] || [] }; },
        findOne: async filter => { calls.push({ name, filter }); return row?.conversation_id === filter.conversation_id ? row : null; },
        updateOne: async (filter, update) => { writes.push({ filter, update }); return { matchedCount: 1 }; },
      }; },
    };
  } };
  return { client, calls, writes, rows };
}
const detail = { id: 'a', transcript: [], legacy: [] };

test('review reads and correction writes stay in the authenticated store, preserve server context and omit raw payloads', async () => {
  const row = conversation('a', 1, { _id: 'doc-a', query: 'שעון לריצה', updated_at: time(2), transcript: [{ message: 'רוצה שעון', reply: 'הנה המלצה', products: [{ product_id: 7, name: 'שעון' }], raw_model: 'secret' }], messages: [{ role: 'tool', content: 'secret' }] });
  const { client, calls, writes } = fakeClient(row);
  const read = await enrichConversationReviews(client, 'store-a', { ...detail, query: row.query, transcript: row.transcript }, ['a']);
  const saved = await saveConversationCorrection(client, 'store-a', 'a', { note: '  יש לשאול מה התקציב  ', turnIndex: 0, revision: null, contextRevision: read.contextRevision }, 'editor');
  assert.equal(saved.saved, true);
  assert.equal(saved.correction.note, 'יש לשאול מה התקציב');
  assert.equal(saved.correction.turnIndex, 0);
  assert.equal(writes.length, 1);
  const { filter, update } = writes[0];
  assert.equal(filter._id, 'doc-a');
  assert.deepEqual(filter['dashboard_correction.revision'], { $exists: false });
  assert.equal(update.$set.dashboard_correction.context.transcript[0].message, 'רוצה שעון');
  assert.equal(update.$set.dashboard_correction.by, 'editor');
  assert.ok(!JSON.stringify(update).includes('secret'));
  assert.ok(!JSON.stringify(saved).includes('context'));
  assert.deepEqual([...new Set(calls.filter(c => c.dbName).map(c => c.dbName))], ['store-a']);
  assert.ok(calls.filter(c => c.options && c.name !== 'concierge_conversations').every(c => c.filter.$or.some(clause => clause.session_id?.$in?.includes('vis-a'))));
  const activityProjection = calls.find(c => c.name === 'concierge_conversations' && c.filter.$or)?.options.projection;
  assert.equal(activityProjection['transcript.products.product_id'], 1);
  assert.equal(activityProjection['feedback.event'], 1);
  assert.equal(activityProjection['transcript.reply'], undefined);
  assert.equal(calls.find(c => c.name === 'checkout_events')?.options.projection['cart_items.product_id'], 1);
});

test('unknown conversations, forged context, stale revisions, invalid targets and injected fields never write', async () => {
  const row = conversation('a', 1, { _id: 'doc-a', transcript: [{ reply: 'תשובה' }] });
  const { client, writes } = fakeClient(row);
  const read = await enrichConversationReviews(client, 'store-a', { ...detail, transcript: row.transcript }, ['a']);
  const body = { note: 'תיקון', turnIndex: 0, revision: null, contextRevision: read.contextRevision };
  await assert.rejects(saveConversationCorrection(client, 'store-a', 'foreign', body), { status: 404 });
  await assert.rejects(saveConversationCorrection(client, 'store-a', 'a', { ...body, context: { transcript: [] } }), { status: 400 });
  await assert.rejects(saveConversationCorrection(client, 'store-a', 'a', { ...body, note: ' ' }), { status: 400 });
  await assert.rejects(saveConversationCorrection(client, 'store-a', 'a', { ...body, turnIndex: 8 }), { status: 400 });
  await assert.rejects(saveConversationCorrection(client, 'store-a', 'a', { ...body, revision: 'stale' }), { status: 409 });
  row.transcript[0].reply = 'התשובה עודכנה';
  await assert.rejects(saveConversationCorrection(client, 'store-a', 'a', body), { status: 409 });
  assert.equal(writes.length, 0);
});

test('missing or truncated activity keeps the transcript available and never reports a measured zero', async () => {
  const { client, rows } = fakeClient(conversation('a', 1));
  delete rows.queries;
  const read = await enrichConversationReviews(client, 'store-a', detail, ['a']);
  assert.equal(read.id, 'a');
  assert.equal(read.outcome.status, 'unavailable');
  assert.equal(read.outcome.counts.purchase, null);
  assert.ok(read.contextRevision);
});

test('the saved context must match what the editor saw, even if the DB already has a newer answer', async () => {
  const row = conversation('a', 1, { _id: 'doc-a', transcript: [{ reply: 'תשובה חדשה' }] });
  const { client, writes } = fakeClient(row);
  const displayed = await enrichConversationReviews(client, 'store-a', { ...detail, transcript: [{ reply: 'תשובה ישנה', products: [] }] }, ['a']);
  await assert.rejects(saveConversationCorrection(client, 'store-a', 'a', { note: 'תיקון', turnIndex: 0, revision: null, contextRevision: displayed.contextRevision }), { status: 409 });
  assert.equal(writes.length, 0);
});

test('a concurrent correction update is rejected by the atomic write rather than reporting success', async () => {
  const row = conversation('a', 1, { _id: 'doc-a' });
  const { client } = fakeClient(row);
  const displayed = await enrichConversationReviews(client, 'store-a', detail, ['a']);
  const originalDb = client.db;
  client.db = name => {
    const db = originalDb(name), originalCollection = db.collection;
    db.collection = collection => ({ ...originalCollection(collection), updateOne: async () => ({ matchedCount: 0 }) });
    return db;
  };
  await assert.rejects(saveConversationCorrection(client, 'store-a', 'a', { note: 'תיקון', turnIndex: null, revision: null, contextRevision: displayed.contextRevision }), { status: 409 });
});
