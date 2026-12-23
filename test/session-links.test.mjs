import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedSessions, mergeLinkedRows, cartKey, clickKey } from '../lib/session-links.js';

const OLD = 'sess_390b3d6502aaa283cf6852acdbf650e6', OLD2 = 'sess_f5ab6cafac94099bf177fbf7f75ce368';
const at = (seconds) => new Date(Date.parse('2026-12-07T10:00:00Z') + seconds * 1000).toISOString();
const dbWith = (rows, seen = []) => ({ collection: () => ({ find: (filter) => { seen.push(filter); return { toArray: async () => rows }; } }) });

test('links are read for Garmin only, and an old id shared by two customers belongs to neither', async () => {
  const rows = [
    { session_id: 'sess-a', linked_session_id: OLD }, { session_id: 'sess-a', linked_session_id: OLD },
    { session_id: 'sess-a', linked_session_id: OLD2 }, { session_id: 'sess-b', linked_session_id: OLD2 },
    { session_id: 'sess-a', linked_session_id: 'user_7' },
  ];
  const owner = (s) => ({ 'sess-a': 'dana', 'sess-b': 'avi' }[s]);
  assert.deepEqual([...await linkedSessions(dbWith(rows), 'garmin', ['sess-a', 'sess-b'], owner)], [['sess-a', [OLD]]]);
  const seen = [];
  assert.equal((await linkedSessions(dbWith(rows, seen), 'manoVino', ['sess-a'], owner)).size, 0);
  assert.equal(seen.length, 0);
});

test('two browsers of one customer may share an old id; it is read once', async () => {
  const rows = [{ session_id: 'sess-a', linked_session_id: OLD }, { session_id: 'sess-b', linked_session_id: OLD }];
  assert.deepEqual([...await linkedSessions(dbWith(rows), 'garmin', ['sess-a', 'sess-b'], () => 'dana')], [['sess-a', [OLD]]]);
});

test('an action both plugins reported counts once; what only the old one saw is added', () => {
  const links = new Map([['sess-a', [OLD]]]);
  const cart = mergeLinkedRows([
    { session_id: 'sess-a', product_id: '42', created_at: at(0), user_agent: 'iPhone' },
    { session_id: OLD, product_id: '42', created_at: at(1), user_agent: 'WordPress/7' },
    { session_id: OLD, product_id: '43', created_at: at(2), user_agent: 'WordPress/7' },
    { session_id: OLD, product_id: '42', created_at: at(600) },
  ], links, cartKey);
  assert.deepEqual(cart.map((r) => [r.session_id, r.product_id]), [['sess-a', '42'], ['sess-a', '43'], ['sess-a', '42']]);
  assert.ok(!('user_agent' in cart[1]));
  const clicks = mergeLinkedRows([
    { session_id: 'sess-a', product_id: '1050', product_name: 'Edge 1050', received_at: new Date(at(0)) },
    { session_id: OLD, product_id: 'edge-1050', product_name: 'Edge 1050', received_at: new Date(at(1)) },
  ], links, clickKey);
  assert.equal(clicks.length, 1);
});

test('store brain: a session link joins the old id to the browser id, on Garmin only', async () => {
  const { identityFor } = await import('../lib/store-brain/identity.js');
  const old = 'sess_7e444fc304fbf5dd5546b77a1ea9cb22', browser = 'sess-1778052841487-x0ec3rqe';
  const now = Date.now();
  const dbOf = (databaseName, fail) => ({ databaseName, collection: (name) => ({
    aggregate: () => ({ toArray: async () => [] }),
    find: () => ({ toArray: async () => {
      if (name !== 'tracking_events') return [];
      if (fail) throw new Error('down');
      return [{ session_id: browser, linked_session_id: old }, { session_id: browser, linked_session_id: 'not-an-old-id' }];
    } }),
  }) });
  const garmin = await identityFor(dbOf('garmin'), now);
  assert.equal(garmin.canon(old), browser);
  assert.deepEqual(garmin.members(browser).sort(), [browser, old].sort());
  assert.equal(garmin.canon('not-an-old-id'), 'not-an-old-id');
  assert.equal((await identityFor(dbOf('shipi'), now)).canon(old), old);
  // Links unavailable: the brain keeps working without them (another 5-minute slot, past the cache).
  assert.equal((await identityFor(dbOf('garmin', true), now + 600000)).canon(old), old);
});

test('store brain: an add both plugins reported counts once; real repeats and lone old adds stay', async () => {
  const { withoutTwins } = await import('../lib/session-links.js');
  const old = 'sess_7e444fc304fbf5dd5546b77a1ea9cb22', browser = 'sess-1778052841487-x0ec3rqe';
  const at = (s) => new Date(1790000000000 + s * 1000);
  const canon = (id) => (id === old ? browser : id);
  const rows = [
    { n: 1, session_id: browser, pid: 1, created_at: at(0) }, { n: 2, session_id: old, pid: 1, created_at: at(2) },
    { n: 3, session_id: browser, pid: 1, created_at: at(4) }, // the shopper's second add
    { n: 4, session_id: old, pid: 1, created_at: at(60) }, { n: 5, session_id: old, pid: 2, created_at: at(1) },
    { n: 6, session_id: 'sess_00000000000000000000000000000000', pid: 1, created_at: at(1) }, // another shopper
  ];
  assert.deepEqual(withoutTwins(rows, 'garmin', canon, (r) => r.pid).map((r) => r.n), [1, 3, 4, 5, 6]);
  assert.equal(withoutTwins(rows, 'shipi', canon, (r) => r.pid), rows);
});

test('store brain: the kept add takes the price WooCommerce gave the old plugin', async () => {
  const { withoutTwins, cartPrice } = await import('../lib/session-links.js');
  const old = 'sess_7e444fc304fbf5dd5546b77a1ea9cb22', browser = 'sess-1778052841487-x0ec3rqe', created_at = new Date();
  const run = (price) => withoutTwins([{ session_id: browser, product_id: 1, price: 1699, created_at }, { session_id: old, product_id: 1, price, created_at }],
    'garmin', () => browser, (r) => r.product_id, cartPrice);
  assert.deepEqual(run(899).map((r) => [r.session_id, r.price]), [[browser, 899]]);
  assert.equal(run(0)[0].price, 1699);
});
