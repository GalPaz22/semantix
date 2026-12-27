import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeFailed, compareFailedSearch, storeResults } from '../lib/carmella-failed-searches.mjs';

test('groups the same words, counts shoppers once and drops link leftovers', () => {
  const at = (query, session_id, hits, last_seen) => ({ query, session_id, hits, last_seen: new Date(last_seen) });
  const out = summarizeFailed([at('דפי  פילו ', 'a', 1, 1000), at('דפי פילו?imp=true', 'b', 2, 3000), at('Alpro', 'a', undefined, 2000), at('  ', 'c', 9, 1)], 100);
  assert.deepEqual([out.total, out.unique, out.visitors, out.searches, out.last], [4, 2, 2, 100, 3000]);
  assert.deepEqual(out.rows, [{ query: 'דפי פילו', count: 3, last: 3000, visitors: 2 }, { query: 'alpro', count: 1, last: 2000, visitors: 1 }]);
  assert.deepEqual(summarizeFailed([], 5), { total: 0, unique: 0, visitors: 0, searches: 5, last: null, rows: [], examples: [] });
  // An example appears only when shoppers searched it in the period, also when it is outside the listed rows.
  const many = [...Array.from({ length: 150 }, (_, i) => [0, 1].map(v => at('מוצר ' + i, 'v' + v, 1, 5000))).flat(), at('צוקיני', 'z', 1, 1)];
  const long = summarizeFailed(many, 500);
  assert.deepEqual([long.rows.length, long.rows.some(r => r.query === 'צוקיני'), long.examples.map(r => r.query)], [120, false, ['צוקיני']]);
});

const rows = [1, 2, 3, 4, 5, 6].map(id => ({ id, price: id, catalog_visibility: 'visible' }));
const client = { db: name => ({ collection: () => name === 'control_plane' ? { findOne: async () => null } : name === 'users'
  ? { findOne: async () => ({ apiKey: 'secret-key' }) } : { find: () => ({ toArray: async () => rows }) } }) };
const both = (products, suggestions) => async url => new Response(JSON.stringify(String(url).includes('ajax.php') ? { suggestions } : { products }));

test('puts the store answer beside ours, and shows alternatives only when nothing matches', async () => {
  const mixed = [{ id: 1, title: 'x', matchQuality: 'alternative' }, { id: 2, title: 'y' }];
  const found = await compareFailedSearch(client, 'דפי פילו', { request: both(mixed, []) });
  assert.deepEqual([found.current, found.direct, found.similar, found.products.map(p => p.id)], [0, 1, 1, ['2']]);
  const only = await compareFailedSearch(client, 'alpro', { request: both(rows.map(r => ({ ...r, title: 'z', matchQuality: 'alternative' })), [{}, {}]) });
  assert.deepEqual([only.current, only.direct, only.similar, only.products.length], [2, 0, 6, 4]);
  assert.ok(!JSON.stringify(found).includes('secret-key'));
});

test('a store that does not answer is unknown, never zero', async () => {
  assert.equal(await storeResults('חלב', { request: async () => { throw new Error('network'); } }), null);
  assert.equal(await storeResults('חלב', { request: async () => new Response('blocked', { status: 403 }) }), null);
  assert.equal(await storeResults('חלב', { request: async () => new Response('{}') }), null);
});

test('an invalid query is refused without asking the store', async () => {
  let calls = 0;
  await assert.rejects(compareFailedSearch(client, ' ', { request: async () => { calls++; return new Response('{}'); } }), { status: 400 });
  assert.equal(calls, 0);
});
