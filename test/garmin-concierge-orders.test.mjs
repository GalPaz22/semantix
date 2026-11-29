import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGarminOrder, readGarminOrderVerification } from '../lib/garmin-concierge-orders.js';
const paid = { status: 'completed', total: '1234.56', currency: 'ILS', date_paid: '2026-11-01T12:00:00', refunds: [] };
test('payment requires a paid date and an accepted status; refunds reduce the amount using exact cents', () => {
  assert.equal(normalizeGarminOrder(paid).paid, true);
  assert.equal(normalizeGarminOrder({ ...paid, refunds: [{ total: '-34.56' }] }).cents, 120000);
  for (const status of ['failed', 'cancelled', 'pending', 'on-hold', 'refunded']) assert.equal(normalizeGarminOrder({ ...paid, status }).paid, false);
  assert.equal(normalizeGarminOrder({ ...paid, date_paid: null }).paid, false);
  assert.equal(normalizeGarminOrder({ ...paid, date_paid: 'invalid' }).paid, false);
  assert.equal(normalizeGarminOrder({ ...paid, refunds: [{ total: 'bad' }] }).cents, null);
});
const client = credentials => ({ db(name) {
  assert.equal(name, 'users');
  return { collection(name) {
    assert.equal(name, 'users');
    return { find(filter, options) {
      assert.deepEqual(filter, { dbName: 'garmin' });
      assert.equal(options.projection['credentials.wooKey'], 1);
      assert.equal(options.projection.email, undefined);
      return { toArray: async () => [{ credentials }] };
    } };
  } };
} });
const config = { wooUrl: 'https://www.garmin.co.il', wooKey: 'test-key', wooSecret: 'test-secret' };
test('read connection sends credentials only to Garmin and retrieves only order financial fields', async () => {
  const result = await readGarminOrderVerification(client(config), ['100001'], { fetchSource: async (url, options) => {
    assert.equal(url.origin, 'https://www.garmin.co.il'); assert.equal(url.searchParams.get('include'), '100001');
    assert.equal(url.searchParams.get('_fields'), 'id,status,currency,total,date_paid,refunds');
    assert.equal(options.redirect, 'error'); assert.ok(options.headers.Authorization.startsWith('Basic '));
    return { ok: true, json: async () => [{ id: 100001, ...paid }] };
  } });
  assert.equal(result.status, 'ok'); assert.equal(result.orders.get('100001').cents, 123456);
  assert.ok(!JSON.stringify(result).includes('test-secret'));
});
test('unexpected origins and incomplete responses fail closed without claiming payment', async () => {
  let calls = 0;
  const wrong = await readGarminOrderVerification(client({ ...config, wooUrl: 'https://other.example' }), ['100002'], { fetchSource: async () => { calls++; } });
  assert.equal(wrong.status, 'unavailable'); assert.equal(calls, 0);
  const missing = await readGarminOrderVerification(client(config), ['100003'], { fetchSource: async () => ({ ok: true, json: async () => [] }) });
  assert.equal(missing.status, 'unavailable');
  assert.equal((await readGarminOrderVerification(client(config), ['unsafe-id'])).status, 'unavailable');
});
