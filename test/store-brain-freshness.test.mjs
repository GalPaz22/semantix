import test from 'node:test';
import assert from 'node:assert/strict';
import { lastEventAt } from '../lib/store-brain/layers.js';

// Mimics Mongo's find with a $type filter, sort on one field and limit.
function dbWith(rows) {
  const typeOf = (v) => (v instanceof Date ? 'date' : typeof v === 'string' ? 'string' : 'other');
  return {
    collection: () => ({
      find: (q, opts) => ({
        toArray: async () => {
          const [field, cond] = Object.entries(q)[0];
          const [key, dir] = Object.entries(opts.sort)[0];
          return rows
            .filter((r) => typeOf(r[field]) === cond.$type)
            .sort((a, b) => (a[key] < b[key] ? -dir : a[key] > b[key] ? dir : 0))
            .slice(0, opts.limit);
        },
      }),
    }),
  };
}

test('lastEventAt uses the time field, not hashed _id order', async () => {
  // _id order puts the oldest row last, as the plugin's sx-<hash> ids do.
  const db = dbWith([
    { _id: 'sx-aaa', created_at: new Date('2026-12-18T12:30:00Z') },
    { _id: 'sx-fff', created_at: new Date('2026-11-17T12:23:03Z') },
  ]);
  const at = await lastEventAt(db, 'cart');
  assert.equal(at.toISOString(), '2026-12-18T12:30:00.000Z');
});

test('lastEventAt compares Date and string rows by real time', async () => {
  const db = dbWith([
    { _id: 1, created_at: new Date('2026-12-01T00:00:00Z') },
    { _id: 2, created_at: '2026-12-10T08:00:00.000Z' },
  ]);
  const at = await lastEventAt(db, 'checkout_events');
  assert.equal(at.toISOString(), '2026-12-10T08:00:00.000Z');
});

test('lastEventAt returns null for an empty or unknown collection', async () => {
  assert.equal(await lastEventAt(dbWith([]), 'cart'), null);
  assert.equal(await lastEventAt(dbWith([{ created_at: new Date() }]), 'nope'), null);
});

test('catalog does not count missing embeddings for a store searched by a module', async () => {
  const { catalogLayer } = await import('../lib/store-brain/layers.js');
  const products = [{ id: 1, stockStatus: 'instock' }, { id: 2, stockStatus: 'instock' }];
  const make = (head) => ({
    collection: (name) => ({
      estimatedDocumentCount: async () => products.length,
      countDocuments: async (q) => (JSON.stringify(q).includes('embedding') ? products.length : 0),
      findOne: async () => (name === 'semantix_module' ? head : null),
    }),
  });
  const withModule = await catalogLayer(make({ slug: 'yashas-wood', revision: 15, products: 1816, publishedAt: '2026-12-17T06:37:55.106Z' }));
  assert.equal(withModule.missing_embedding, null);
  assert.equal(withModule.legacy_missing_embedding, 2);
  assert.equal(withModule.search_module.revision, 15);
  const legacy = await catalogLayer(make(null));
  assert.equal(legacy.missing_embedding, 2);
  assert.equal(legacy.search_module, undefined);
});
