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
