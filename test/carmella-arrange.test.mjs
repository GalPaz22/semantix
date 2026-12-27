import test from 'node:test';
import assert from 'node:assert/strict';
import { editableCarmellaLayout, carmellaCatalog } from '../lib/carmella-arrange.mjs';

const id = n => String(n).padStart(24, '0');
let filter;
const client = rows => ({ db: () => ({ collection: () => ({ find: f => { filter = f; const c = { sort: () => c, limit: () => c, toArray: async () => rows }; return c; } }) }) });

test('products the site hides, or that are not in the catalog, cannot be arranged', async () => {
  const data = { query: 'חלב', revision: 'r', products: [{ _id: id(1), editable: true }, { _id: id(2) }, { _id: null }, { _id: id(3), editable: false }] };
  const out = await editableCarmellaLayout(client([{ _id: id(1) }]), data);
  assert.deepEqual(out.products.map(p => p._id), [id(1)]);
  assert.equal(out.revision, 'r');
  assert.deepEqual(filter.catalog_visibility, { $ne: 'hidden' });
});
test('the picker takes the words literally and refuses a long text', async () => {
  const out = await carmellaCatalog(client([{ _id: id(1), id: 5, name: 'חלב', price: 0, images: [{ src: 'https://x.test/1.jpg' }] }]), 'חלב 3%.*');
  assert.equal(filter.$and.length, 2);
  assert.ok(!filter.$and[1].$or[0].name.test('3% שומן'));
  assert.deepEqual(out.products[0], { _id: id(1), id: 5, name: 'חלב', price: 0, image: 'https://x.test/1.jpg', stockStatus: 'unknown' });
  await assert.rejects(carmellaCatalog(client([]), 'א'.repeat(201)), { status: 400 });
});
