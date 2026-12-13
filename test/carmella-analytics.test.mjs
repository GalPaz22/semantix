import test from 'node:test';
import assert from 'node:assert/strict';
import { carmellaReport, summarize } from '../lib/carmella-analytics.mjs';

test('normalizes repeated queries and excludes blanks', () => {
  const report = summarize([
    { query: 'Milk  3% ', count: 3, complex: 1 },
    { query: ' milk 3%', count: 2, complex: 0 },
    { query: ' ', count: 7, complex: 1 }
  ]);
  assert.deepEqual(report.top, [{ query: 'milk 3%', count: 5, complex: 1 }]);
  assert.equal(report.total, 5);
});

test('only direct arm tags enter their respective group', async () => {
  const rows = ['native','semantix',undefined,'other'].map((arm,i) =>
    ({ query: 'חלב', count: i+1, complex: 0, arm }));
  const client = { db(name) {
    assert.equal(name,'carmella');
    return { collection: key => key === 'queries'
      ? { aggregate: () => ({ toArray: async () => rows }) }
      : { find: () => ({ sort: () => ({ limit: () => ({ toArray: async () => [] }) }) }) } };
  } };
  const report = await carmellaReport(client, 30);
  assert.equal(report.total, 10);
  assert.deepEqual(report.arms.map(a => a.total), [1,2]);
});
