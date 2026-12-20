import test from 'node:test';
import assert from 'node:assert/strict';
import { ghostCartsFor } from '../lib/store-brain/ghosts.js';
import { beaconCartPairs, identityFor } from '../lib/store-brain/identity.js';

test('beacon: a server-side add is joined to the one browser that clicked add-to-cart on that product at that moment', () => {
  const t = Date.parse('2026-12-18T10:00:00Z');
  const at = (s) => new Date(t + s * 1000);
  const profiles = [
    { _id: 'sess-alice', session_id: 'sess-alice', recent_clicks: [{ k: 'product', id: '7', at: at(-30) }, { k: 'add_to_cart', id: '7', at: at(-1) }] },
    { _id: 'sess-bob', session_id: 'sess-bob', recent_clicks: [{ k: 'add_to_cart', id: '8', at: at(5) }] },
    { _id: 'sess-carol', session_id: 'sess-carol', recent_clicks: [{ k: 'add_to_cart', id: '8', at: at(20) }] },
    { _id: 'vis_123', recent_clicks: [{ k: 'add_to_cart', id: 9, at: at(0) }] },
    { _id: 'sess_srv', session_id: 'sess_srv', recent_clicks: [{ k: 'add_to_cart', id: '10', at: at(0) }] },
  ];
  const carts = [
    { session_id: 'sess_a', product_id: '7', created_at: at(0) }, // alice, 1 s apart
    { session_id: 'sess_b', product_id: '8', created_at: at(10) }, // bob and carol both near: not joined
    { session_id: 'sess_c', product_id: '7', created_at: at(600) }, // ten minutes later: not joined
    { session_id: 'sess_d', product_id: '9', created_at: at(30) }, // numeric product id, non-sess browser id
    { session_id: 'sess-alice', product_id: '7', created_at: at(0) }, // browser event: nothing to join
    { session_id: 'sess_e', product_id: '10', created_at: at(0) }, // only a server-side "profile" clicked
    { sessionId: 'sess_f', product_id: '11', created_at: at(0) }, // nobody clicked
  ];
  assert.deepEqual(beaconCartPairs(carts, profiles), [['sess-alice', 'sess_a'], ['vis_123', 'sess_d']]);
  assert.deepEqual(beaconCartPairs(carts, []), []);
});

test('beacon pairs flow into the identity, so a stitched server add is no longer a ghost', async () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const at = new Date(now - 3600000);
  const rows = {
    checkout_events: [], session_aliases: [],
    visitor_profiles: [{ _id: 'sess-real', session_id: 'sess-real', recent_clicks: [{ k: 'add_to_cart', id: '5', at }] }],
    cart: [
      { session_id: 'sess_real', product_id: '5', price: 100, created_at: at },
      { session_id: 'sess_bot', product_id: '6', price: 100, created_at: at },
    ],
    queries: [], product_clicks: [],
  };
  const db = { databaseName: `beacon${Math.random()}`, collection: (name) => ({
    aggregate: () => ({ toArray: async () => [] }),
    find: () => ({ toArray: async () => rows[name] || [] }),
    distinct: async (f) => [...new Set((rows[name] || []).map((r) => r[f]))],
  }) };
  const id = await identityFor(db, now);
  assert.equal(id.canon('sess_real'), 'sess-real');
  assert.equal(id.beaconJoined, 1);
  const { ghosts, cartSessions } = await ghostCartsFor(db, new Date(now - 86400000), new Date(now), id);
  assert.equal(cartSessions, 2);
  assert.deepEqual([...ghosts], ['sess_bot']);
});
