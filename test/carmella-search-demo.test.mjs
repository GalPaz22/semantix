import test from 'node:test';
import assert from 'node:assert/strict';
import { searchCarmella } from '../lib/carmella-search-demo.mjs';

const rows = [
  { _id: 'a1', id: 1, image: 'https://x.test/1.jpg', price: '10', regularPrice: '12.5', url: 'https://x.test/p/1', catalog_visibility: 'visible' },
  { id: 2, price: 5, catalog_visibility: 'hidden' }, { id: 3, price: 5, hidden: true }, { id: 4, price: 5, notInStore: true },
  { id: 5, price: 8, regularPrice: 8, url: 'javascript:alert(1)' },
];
let rule = null;
const client = { db: name => ({ collection: () => name === 'control_plane' ? { findOne: async () => rule } : name === 'users'
  ? { findOne: async () => ({ apiKey: 'secret-key' }) }
  : { find: () => ({ toArray: async () => rows }) } }) };
const answer = body => async () => new Response(JSON.stringify(body));

test('shows what the store page would show, in the engine order', async () => {
  let sent;
  const request = async (url, init) => { sent = init; return new Response(JSON.stringify({ products: [5, 1, 1, 2, 3, 4, 99].map(id => ({ id: `woo:${id}`, title: `מוצר&quot; <b>${id}</b>`, ...(id === 1 && { matchQuality: 'alternative' }) })) })); };
  const out = await searchCarmella(client, '  שמן   זית ', { request });
  assert.equal(sent.headers['x-semantix-preview'], 'dashboard');
  assert.equal(JSON.parse(sent.body).query, 'שמן זית');
  assert.deepEqual(out.products, [
    { id: '5', name: 'מוצר" 5', price: 8, regularPrice: null, image: '', url: '', alternative: false },
    { id: '1', name: 'מוצר" 1', price: 10, regularPrice: 12.5, image: 'https://x.test/1.jpg', url: 'https://x.test/p/1', alternative: true },
  ]);
  assert.ok(!JSON.stringify(out).includes('secret-key'));
});

test('refuses an empty or long query and reports an engine failure', async () => {
  for (const q of ['', '  ', null, { a: 1 }, 'א'.repeat(201)]) await assert.rejects(searchCarmella(client, q, { request: answer([]) }), { status: 400 });
  await assert.rejects(searchCarmella(client, 'חלב', { request: async () => new Response('no', { status: 502 }) }), { status: 502 });
  await assert.rejects(searchCarmella(client, 'חלב', { request: async () => { throw new Error('network'); } }), { status: 502 });
});

test('a product placed by hand is a result, not a similar product', async () => {
  rule = { patch: { pinnedResults: [{ productIds: ['a1'] }] } };
  const out = await searchCarmella(client, 'חלב', { request: answer({ products: [{ id: '1', title: 'x', matchQuality: 'alternative' }] }) });
  rule = null;
  assert.equal(out.products[0].alternative, false);
});
