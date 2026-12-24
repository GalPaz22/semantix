import test from 'node:test';
import assert from 'node:assert/strict';
import { getSearchRecoverySnapshot } from '../lib/dashboard-search-recovery.js';
import { readSearchRecovery, RECOVERY_ID } from '../lib/read-search-recovery.js';

function fixture(dbName) {
  const report = getSearchRecoverySnapshot(dbName);
  report.window.observedUntil = '2026-12-24T00:00:00Z';
  report.attributed = { amount: 10000, orders: 100, matchedOrderLines: 150, queryCount: 50 };
  return report;
}
function clientFor(name, report) {
  return { db(db) {
    assert.equal(db, name);
    return { collection(collection) {
      assert.equal(collection, 'dashboard_snapshots');
      return { async findOne(filter) {
        assert.deepEqual(filter, { _id: RECOVERY_ID, 'report.dbName': name });
        return report ? { report } : null;
      } };
    } };
  } };
}

test('read only the authenticated store’s fixed purchase report', async () => {
  for (const name of ['shipi', 'yashas-wood']) {
    const report = fixture(name);
    assert.deepEqual(await readSearchRecovery(clientFor(name, report), name), report);
  }
  let reads = 0;
  assert.equal(await readSearchRecovery({ db() { reads++; } }, 'other'), null);
  assert.equal(reads, 0);
});

test('missing, mismatched and inconsistent reports retain the prior dated card', async () => {
  const wrongTotal = fixture('shipi');
  wrongTotal.attributed.amount = 0;
  for (const report of [null, fixture('yashas-wood'), wrongTotal]) {
    assert.deepEqual(await readSearchRecovery(clientFor('shipi', report), 'shipi'), getSearchRecoverySnapshot('shipi'));
  }
  const incomplete = fixture('yashas-wood');
  delete incomplete.evidence;
  assert.deepEqual(await readSearchRecovery(clientFor('yashas-wood', incomplete), 'yashas-wood'), getSearchRecoverySnapshot('yashas-wood'));
});
